// Retraits des fonds vers Mobile Money — demande investisseur, traitement back-office.
//
// Cycle : l'investisseur demande un retrait → PENDING (le montant est débité de son
// portefeuille dès la demande : c'est une réservation, il ne peut plus être investi)
//   → le back-office marque le transfert comme effectué (COMPLETED, avec la référence
//     de l'opérateur) ou le rejette avec motif → écriture inverse, montant recrédité ;
//   → l'investisseur peut aussi annuler une demande encore en attente → écriture inverse.
// Le grand livre reste immuable : aucun rejet ne supprime d'écriture, tout passe par REVERSAL.
import type { Role } from "../domain/enums";
import { randomBytes } from "node:crypto";
import type { WithdrawalRequest } from "@prisma/client";
import { inTransaction, type Tx } from "../db";
import { DomainError } from "../errors";
import {
  accountBalance,
  getSystemAccount,
  getUserWallet,
  lockAccount,
  postTransaction,
  reverseTransaction,
  SYSTEM_ACCOUNTS,
} from "../ledger/ledger";
import { formatMoney } from "../money";
import { audit, notify } from "./audit";
import { getSetting } from "./settings";
import { requirePermission, type Actor } from "./types";

/** Moyens de réception proposés à la demande (phase courante : Mobile Money et virement). */
export const WITHDRAWAL_PROVIDERS = [
  "Flooz",
  "T-Money",
  "Orange Money",
  "MTN MoMo",
  "Wave",
  "Virement bancaire",
] as const;

const PHONE_RE = /^\+?\d[\d\s-]{5,19}$/;

function newWithdrawalReference(): string {
  const d = new Date();
  const date = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  return `WD-${date}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

/** Notifie les comptes back-office actifs qu'un retrait attend leur traitement. */
async function notifyReviewers(tx: Tx, message: string) {
  const reviewers = await tx.user.findMany({
    where: { role: { in: ["ADMIN", "FINANCE", "SUPER_ADMIN"] }, status: "ACTIVE" },
    select: { id: true },
  });
  for (const r of reviewers) await notify(tx, r.id, "Retrait à traiter", message, "/admin/retraits");
}

/**
 * Demande de retrait : débite immédiatement le portefeuille (réservation) et crée la
 * demande en attente de traitement par le back-office.
 */
export async function requestWithdrawal(
  userId: string,
  input: { amount: bigint; provider: string; beneficiaryName: string; beneficiaryPhone: string },
): Promise<WithdrawalRequest> {
  const provider = input.provider.trim();
  if (!(WITHDRAWAL_PROVIDERS as readonly string[]).includes(provider))
    throw new DomainError("INVALID", "Moyen de réception inconnu.");
  const name = input.beneficiaryName.trim();
  if (name.length < 2) throw new DomainError("INVALID", "Le nom du bénéficiaire est obligatoire.");
  const phone = input.beneficiaryPhone.replace(/\s+/g, " ").trim();
  if (!PHONE_RE.test(phone)) throw new DomainError("INVALID", "Numéro de téléphone du bénéficiaire invalide.");
  if (input.amount <= 0n) throw new DomainError("INVALID", "Montant invalide.");

  return inTransaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user) throw new DomainError("NOT_FOUND", "Utilisateur introuvable.");
    if (user.status === "SUSPENDED") throw new DomainError("SUSPENDED", "Votre compte est suspendu : retrait impossible.");
    const min = BigInt(await getSetting("MIN_WITHDRAWAL", tx));
    if (input.amount < min) throw new DomainError("BELOW_MIN", `Le retrait minimum est de ${formatMoney(min)}.`);

    const wallet = await getUserWallet(tx, userId);
    await lockAccount(tx, wallet.id); // sérialise les débits sur ce portefeuille
    const balance = await accountBalance(tx, wallet.id);
    if (balance < input.amount)
      throw new DomainError("INSUFFICIENT", `Solde insuffisant : ${formatMoney(balance)} disponibles.`);

    const external = await getSystemAccount(tx, SYSTEM_ACCOUNTS.EXTERNAL);
    const request = await tx.withdrawalRequest.create({
      data: {
        reference: newWithdrawalReference(),
        userId,
        amount: input.amount,
        provider,
        beneficiaryName: name,
        beneficiaryPhone: phone,
      },
    });
    const { transaction } = await postTransaction(tx, {
      type: "WITHDRAWAL",
      idempotencyKey: `withdrawal:${request.id}`,
      description: `Retrait ${request.reference} vers ${provider}`,
      entries: [
        { accountId: wallet.id, amount: -input.amount, memo: "Retrait demandé (réservé)" },
        { accountId: external.id, amount: input.amount, memo: `Bénéficiaire ${name} — ${phone}` },
      ],
    });
    await tx.withdrawalRequest.update({ where: { id: request.id }, data: { debitTransactionId: transaction.id } });

    await audit(tx, { id: userId, role: user.role as Role }, {
      action: "withdrawal.request",
      entityType: "WithdrawalRequest",
      entityId: request.id,
      after: { amount: input.amount, provider, reference: request.reference, transaction: transaction.reference },
    });
    await notifyReviewers(
      tx,
      `${user.firstName} ${user.lastName} : ${formatMoney(input.amount)} vers ${provider} (${request.reference}).`,
    );
    await notify(
      tx,
      userId,
      "Demande de retrait enregistrée",
      `${formatMoney(input.amount)} sont réservés sur votre portefeuille (${request.reference}). Le transfert vers ${provider} sera effectué après vérification par notre équipe.`,
      "/espace/retrait",
    );
    return request;
  });
}

/** Annulation par l'investisseur d'une demande encore en attente : écriture inverse. */
export async function cancelWithdrawal(userId: string, requestId: string): Promise<void> {
  await inTransaction(async (tx) => {
    const r = await tx.withdrawalRequest.findUnique({ where: { id: requestId }, include: { user: true } });
    if (!r || r.userId !== userId) throw new DomainError("NOT_FOUND", "Demande introuvable.");
    if (r.status !== "PENDING") throw new DomainError("ALREADY_PROCESSED", "Cette demande a déjà été traitée.");
    if (!r.debitTransactionId) throw new DomainError("INVALID", "État incohérent de la demande.");
    await reverseTransaction(tx, r.debitTransactionId, `Annulation du retrait ${r.reference} par l'investisseur`, userId);
    await tx.withdrawalRequest.update({ where: { id: r.id }, data: { status: "CANCELLED", processedAt: new Date() } });
    await audit(tx, { id: userId, role: r.user.role as Role }, {
      action: "withdrawal.cancel",
      entityType: "WithdrawalRequest",
      entityId: r.id,
      after: { status: "CANCELLED" },
    });
    await notify(
      tx,
      userId,
      "Retrait annulé",
      `${formatMoney(r.amount)} ont été recrédités sur votre portefeuille (${r.reference}).`,
      "/espace/retrait",
    );
  });
}

/** Traitement back-office : transfert effectué (COMPLETED) ou refus avec recrédit (REJECTED). */
export async function reviewWithdrawal(
  actor: Actor,
  requestId: string,
  decision: "COMPLETED" | "REJECTED",
  payoutReference: string | null,
  reason: string,
): Promise<"COMPLETED" | "REJECTED"> {
  requirePermission(actor, "withdrawals.review");
  return inTransaction(async (tx) => {
    const r = await tx.withdrawalRequest.findUnique({ where: { id: requestId }, include: { user: true } });
    if (!r) throw new DomainError("NOT_FOUND", "Demande introuvable.");
    if (r.status !== "PENDING") throw new DomainError("ALREADY_PROCESSED", "Cette demande a déjà été traitée.");

    if (decision === "COMPLETED") {
      const ref = payoutReference?.trim();
      if (!ref) throw new DomainError("REFERENCE_REQUIRED", "La référence du transfert donné par l'opérateur est obligatoire.");
      await tx.withdrawalRequest.update({
        where: { id: r.id },
        data: { status: "COMPLETED", processedById: actor.id, processedAt: new Date(), payoutReference: ref },
      });
      await audit(tx, actor, {
        action: "withdrawal.complete",
        entityType: "WithdrawalRequest",
        entityId: r.id,
        after: { status: "COMPLETED", payoutReference: ref },
      });
      await notify(
        tx,
        r.userId,
        "Retrait effectué",
        `${formatMoney(r.amount)} ont été envoyés vers ${r.provider} — réf. ${ref} (${r.reference}).`,
        "/espace/retrait",
      );
      return "COMPLETED" as const;
    }

    if (!reason.trim()) throw new DomainError("REASON_REQUIRED", "Indiquez le motif du rejet.");
    if (!r.debitTransactionId) throw new DomainError("INVALID", "État incohérent de la demande.");
    await reverseTransaction(tx, r.debitTransactionId, `Retrait ${r.reference} rejeté — ${reason.trim()}`, actor.id);
    await tx.withdrawalRequest.update({
      where: { id: r.id },
      data: { status: "REJECTED", processedById: actor.id, processedAt: new Date(), rejectReason: reason.trim() },
    });
    await audit(tx, actor, {
      action: "withdrawal.reject",
      entityType: "WithdrawalRequest",
      entityId: r.id,
      after: { status: "REJECTED" },
      reason: reason.trim(),
    });
    await notify(
      tx,
      r.userId,
      "Retrait rejeté",
      `${r.reference} : ${reason.trim()} Le montant réservé a été recrédité sur votre portefeuille.`,
      "/espace/retrait",
    );
    return "REJECTED" as const;
  });
}
