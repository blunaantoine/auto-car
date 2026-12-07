import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/session";
import { getWalletSummary } from "@/lib/services/wallet";
import { WITHDRAWAL_PROVIDERS } from "@/lib/services/withdrawals";
import { getSetting } from "@/lib/services/settings";
import { WITHDRAWAL_STATUS_LABELS, formatDateTime } from "@/lib/labels";
import { formatMoney } from "@/lib/money";
import { requestWithdrawalAction, cancelWithdrawalAction } from "@/app/actions/investor";
import { ActionForm, Field } from "@/components/action-form";
import { Badge, Empty, Notice, PageHeader, Section, Stat } from "@/components/ui";
import type { WithdrawalStatus } from "@/lib/domain/enums";

export const dynamic = "force-dynamic";
export const metadata = { title: "Retrait" };

const tone = (s: WithdrawalStatus) =>
  s === "COMPLETED" ? "success" : s === "REJECTED" || s === "FAILED" ? "danger" : s === "CANCELLED" ? "neutral" : "warning";

export default async function WithdrawalPage() {
  const user = await requireUser();
  const [summary, mine, min] = await Promise.all([
    getWalletSummary(user.id),
    prisma.withdrawalRequest.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    getSetting("MIN_WITHDRAWAL"),
  ]);

  return (
    <>
      <PageHeader title="Retirer des fonds" subtitle="Transfert Mobile Money vers le bénéficiaire de votre choix, dès vérification par notre équipe." />

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Solde disponible" value={formatMoney(summary.available)} hint="Retirable immédiatement" emphasis />
        <Stat label="Demandes en attente" value={mine.filter((w) => w.status === "PENDING").length} />
        <Stat label="Retrait minimum" value={formatMoney(BigInt(min))} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[420px_1fr]">
        <Section title="Nouvelle demande">
          <ActionForm action={requestWithdrawalAction} submitLabel="Demander le retrait" submitClass="btn-accent w-full">
            <Field
              label="Montant (FCFA)"
              name="amount"
              type="number"
              min={Number(min)}
              step="100"
              required
              hint={`Minimum ${formatMoney(BigInt(min))}. Le montant est réservé sur votre portefeuille jusqu'au transfert.`}
            />
            <div>
              <label htmlFor="provider" className="label">
                Moyen de réception
              </label>
              <select id="provider" name="provider" className="input" required defaultValue="">
                <option value="" disabled>
                  Choisir…
                </option>
                {WITHDRAWAL_PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <Field label="Nom du bénéficiaire" name="beneficiaryName" required hint="Doit correspondre au compte Mobile Money du bénéficiaire." />
            <Field label="Numéro du bénéficiaire" name="beneficiaryPhone" type="tel" required placeholder="Ex. +228 90 12 34 56" />
          </ActionForm>
        </Section>

        <Section title="Mes demandes de retrait">
          {mine.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Référence</th>
                    <th>Bénéficiaire</th>
                    <th className="text-right">Montant</th>
                    <th>Statut</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {mine.map((w) => (
                    <tr key={w.id}>
                      <td className="whitespace-nowrap text-muted">{formatDateTime(w.createdAt)}</td>
                      <td className="font-mono text-xs">{w.reference}</td>
                      <td>
                        {w.beneficiaryName}
                        <div className="text-xs text-muted">
                          {w.provider} · {w.beneficiaryPhone}
                        </div>
                      </td>
                      <td className="text-right tabular-nums whitespace-nowrap font-semibold">{formatMoney(w.amount)}</td>
                      <td>
                        <Badge tone={tone(w.status as WithdrawalStatus)}>{WITHDRAWAL_STATUS_LABELS[w.status as keyof typeof WITHDRAWAL_STATUS_LABELS]}</Badge>
                        {w.rejectReason && <div className="mt-1 text-xs text-red-700">{w.rejectReason}</div>}
                        {w.status === "APPROVED" && <div className="mt-1 text-xs text-muted">Approuvé : transfert en préparation.</div>}
                        {w.payoutReference && <div className="mt-1 text-xs text-muted">Transfert {w.payoutReference}</div>}
                      </td>
                      <td>
                        {w.status === "PENDING" && (
                          <ActionForm
                            action={cancelWithdrawalAction}
                            submitLabel="Annuler"
                            submitClass="btn-ghost px-2 py-1 text-xs"
                            confirm="Annuler cette demande ? Le montant réservé sera recrédité."
                          >
                            <input type="hidden" name="withdrawalId" value={w.id} />
                          </ActionForm>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>Aucune demande de retrait pour l&apos;instant.</Empty>
          )}
        </Section>
      </div>

      <div className="mt-6">
        <Notice>
          Le montant est réservé sur votre portefeuille dès la demande : il ne peut plus être investi, mais il reste visible dans
          l&apos;historique. En cas de refus ou d'annulation, il est recrédité automatiquement.
        </Notice>
      </div>
    </>
  );
}
