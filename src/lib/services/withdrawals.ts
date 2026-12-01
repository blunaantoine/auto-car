// Demandes de retrait des investisseurs — CDC §6.4.
// Cycle : demande (montant réservé) → paiement (sortie des fonds) ou refus (recrédit par écriture inverse).
import { inTransaction, prisma, type Tx } from "../db";
import { DomainError } from "../errors";
import {
  accountBalance,
  getSystemAccount,
  getUserWallet,
  lockAccount,
  newReference,
  postTransaction,
  reverseTransaction,
  SYSTEM_ACCOUNTS,
} from "../ledger/ledger";
import { formatMoney } from "../money";
import { audit, notify } from "./audit";
import { getSetting } from "./settings";
import { requirePermission, type Actor } from "./types";

export const WITHDRAWAL_METHODS = ["MOBILE_MONEY", "BANK_TRANSFER", "AGENT_CASH"] as const;
export type WithdrawalMethod = (typeof WITHDRAWAL_METHODS)[number];

export const WITHDRAWAL_METHOD_LABELS: Record<WithdrawalMethod, string> = {
  MOBILE_MONEY: "Mobile Money",
  BANK_TRANSFER: "Virement bancaire",
  AGENT_CASH: "Espèces via agent local",
};

export const WITHDRAWAL_STATUS_LABELS = {
  PENDING: "En cours de traitement",
  PAID: "Payé",
  REJECTED: "Refusé",
} as const;

/** L'investisseur demande un retrait : le montant quitte immédiatement son solde disponible
 *  (réservé sur un compte d'attente) jusqu'au paiement ou au refus. Une seule demande à la fois. */
export async function requestWithdrawal(userId: string, input: { amount: bigint; method: string; destination: string }) {
  const method = WITHDRAWAL_METHODS.find((m) => m === input.method);
  if (!method) throw new DomainError("INVALID", "Moyen de retrait inconnu.");
  const destination = input.destination.trim();
  if (destination.length < 4) throw new DomainError("INVALID", "Indiquez le numéro ou le compte qui recevra les fonds.");
  if (input.amount <= 0n) throw new DomainError("INVALID", "Montant invalide.");
  const min = BigInt(await getSetting("MIN_WITHDRAWAL"));
  if (input.amount < min) throw new DomainError("BELOW_MIN", `Le retrait minimum est de ${formatMoney(min)}.`);

  return inTransaction(async (tx) => {
    const pending = await tx.withdrawalRequest.count({ where: { userId, status: "PENDING" } });
    if (pending > 0) throw new DomainError("PENDING_WITHDRAWAL", "Vous avez déjà une demande de retrait en cours.");

    const wallet = await getUserWallet(tx, userId);
    await lockAccount(tx, wallet.id);
    const balance = await accountBalance(tx, wallet.id);
    if (balance < input.amount)
      throw new DomainError("INSUFFICIENT_FUNDS", "Solde insuffisant : les montants investis ou en attente ne sont pas retirables.");

    const request = await tx.withdrawalRequest.create({
      data: { reference: newReference("RET"), userId, amount: input.amount, method, destination },
    });
    const holdings = await getSystemAccount(tx, SYSTEM_ACCOUNTS.WITHDRAWALS);
    const { transaction } = await postTransaction(tx, {
      type: "WITHDRAWAL",
      idempotencyKey: `withdrawal:${request.id}:reserve`,
      description: `Demande de retrait ${request.reference}`,
      createdById: userId,
      entries: [
        { accountId: wallet.id, amount: -input.amount, memo: "Retrait demandé — en attente de paiement" },
        { accountId: holdings.id, amount: input.amount, memo: "Retrait demandé — en attente de paiement" },
      ],
    });
    const updated = await tx.withdrawalRequest.update({ where: { id: request.id }, data: { ledgerTransactionId: transaction.id } });
    await audit(tx, { id: userId, role: "INVESTOR" }, { action: "withdrawal.request", entityType: "WithdrawalRequest", entityId: request.id, after: { amount: input.amount, method, destination } });
    return updated;
  });
}

/** Paiement ou refus par un responsable financier.
 *  PAID : les fonds quittent le compte d'attente vers l'extérieur (référence du paiement obligatoire).
 *  REJECTED : le montant est recrédité sur le portefeuille par écriture inverse. */
export async function processWithdrawal(
  actor: Actor,
  input: { id: string; decision: "PAID" | "REJECTED"; paymentReference?: string; note?: string },
) {
  requirePermission(actor, "withdrawals.review");
  const paymentReference = (input.paymentReference ?? "").trim();
  const note = (input.note ?? "").trim();
  if (input.decision === "PAID" && !paymentReference) throw new DomainError("REFERENCE_REQUIRED", "La référence du paiement est obligatoire.");
  if (input.decision === "REJECTED" && !note) throw new DomainError("REASON_REQUIRED", "Un motif est obligatoire.");

  return inTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "WithdrawalRequest" WHERE id = ${input.id} FOR UPDATE`;
    const w = await tx.withdrawalRequest.findUnique({ where: { id: input.id }, include: { user: true } });
    if (!w) throw new DomainError("NOT_FOUND", "Demande de retrait introuvable.");
    if (w.status !== "PENDING") throw new DomainError("INVALID_STATE", "Cette demande a déjà été traitée.");

    const holdings = await getSystemAccount(tx, SYSTEM_ACCOUNTS.WITHDRAWALS);
    const external = await getSystemAccount(tx, SYSTEM_ACCOUNTS.EXTERNAL);

    if (input.decision === "PAID") {
      await postTransaction(tx, {
        type: "WITHDRAWAL",
        idempotencyKey: `withdrawal:${w.id}:pay`,
        description: `Retrait payé ${w.reference} — réf. ${paymentReference}`,
        createdById: actor.id,
        entries: [
          { accountId: holdings.id, amount: -w.amount, memo: `Payé — réf. ${paymentReference}` },
          { accountId: external.id, amount: w.amount, memo: `Retrait vers ${w.destination}` },
        ],
      });
      const updated = await tx.withdrawalRequest.update({
        where: { id: w.id },
        // la référence du paiement est conservée pour l'investisseur
        data: { status: "PAID", note: paymentReference, processedById: actor.id, processedAt: new Date() },
      });
      await notify(tx, w.userId, "Retrait payé", `${formatMoney(w.amount)} ont été envoyés vers ${WITHDRAWAL_METHOD_LABELS[w.method as WithdrawalMethod] ?? w.method} (${w.destination}). Référence : ${paymentReference}.`, "/espace/retrait");
      await audit(tx, actor, { action: "withdrawal.pay", entityType: "WithdrawalRequest", entityId: w.id, after: { amount: w.amount, paymentReference } });
      return updated;
    }

    // Refus : écriture inverse de la réservation → le portefeuille est recrédité.
    if (!w.ledgerTransactionId) throw new DomainError("INVALID_STATE", "Demande sans réservation comptable.");
    await reverseTransaction(tx, w.ledgerTransactionId, `Retrait refusé : ${note}`, actor.id);
    const updated = await tx.withdrawalRequest.update({
      where: { id: w.id },
      data: { status: "REJECTED", rejectReason: note, processedById: actor.id, processedAt: new Date() },
    });
    await notify(tx, w.userId, "Retrait refusé", `Votre demande de ${formatMoney(w.amount)} a été refusée (${note}). Le montant est de retour sur votre portefeuille.`, "/espace/retrait");
    await audit(tx, actor, { action: "withdrawal.reject", entityType: "WithdrawalRequest", entityId: w.id, reason: note });
    return updated;
  });
}

/** File d'attente pour le back-office. */
export async function pendingWithdrawals(db: Tx | typeof prisma = prisma) {
  return db.withdrawalRequest.findMany({
    where: { status: "PENDING" },
    include: { user: { select: { firstName: true, lastName: true, email: true, countryCode: true } } },
    orderBy: { createdAt: "asc" },
  });
}

export async function recentProcessedWithdrawals(db: Tx | typeof prisma = prisma, take = 20) {
  return db.withdrawalRequest.findMany({
    where: { status: { in: ["PAID", "REJECTED"] } },
    include: { user: { select: { firstName: true, lastName: true } } },
    orderBy: { processedAt: "desc" },
    take,
  });
}
