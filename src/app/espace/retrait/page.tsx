import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/session";
import { getWalletSummary } from "@/lib/services/wallet";
import { WITHDRAWAL_PROVIDERS } from "@/lib/services/withdrawals";
import { getSetting } from "@/lib/services/settings";
import { WITHDRAWAL_STATUS_LABELS, formatDateTime } from "@/lib/labels";
import { formatMoney } from "@/lib/money";
import { cancelWithdrawalAction } from "@/app/actions/investor";
import { WithdrawalWizard } from "@/components/withdrawal-wizard";
import { StepperTermine } from "@/components/stepper";
import { ActionForm } from "@/components/action-form";
import { Badge, Empty, Notice, PageHeader, Section, Stat } from "@/components/ui";
import type { WithdrawalStatus } from "@/lib/domain/enums";

export const dynamic = "force-dynamic";
export const metadata = { title: "Retrait" };

const tone = (s: WithdrawalStatus) =>
  s === "COMPLETED" ? "success" : s === "REJECTED" || s === "FAILED" ? "danger" : s === "CANCELLED" ? "neutral" : "warning";

export default async function WithdrawalPage({ searchParams }: { searchParams: Promise<{ confirmee?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const [summary, mine, min] = await Promise.all([
    getWalletSummary(user.id),
    prisma.withdrawalRequest.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    getSetting("MIN_WITHDRAWAL"),
  ]);
  // Montant réservé = somme des demandes en attente ou approuvées (déjà débitées du portefeuille).
  const reserve = mine.filter((w) => w.status === "PENDING" || w.status === "APPROVED").reduce((a, w) => a + w.amount, 0n);
  // Pré-remplissage : dernières coordonnées utilisées, sinon les informations du profil.
  const dernier = mine.find((w) => w.status === "COMPLETED" || w.status === "PENDING" || w.status === "APPROVED");
  const prefillName = dernier?.beneficiaryName ?? `${user.firstName} ${user.lastName}`.trim();
  const prefillPhone = dernier?.beneficiaryPhone ?? user.phone ?? "";

  const confirme = sp.confirmee?.startsWith("WD-") ?? false;

  return (
    <>
      <PageHeader title="Retirer des fonds" subtitle="Parcours guidé en 4 étapes — transfert Mobile Money vers le bénéficiaire de votre choix." />

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Solde disponible" value={formatMoney(summary.available)} hint="Retirable immédiatement" emphasis />
        <Stat label="Montants réservés" value={formatMoney(reserve)} hint="Demandes en attente ou approuvées" />
        <Stat label="Retrait minimum" value={formatMoney(BigInt(min))} />
      </div>

      {confirme && (
        <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
          <StepperTermine />
          <h2 className="text-lg font-bold text-emerald-900">Demande de retrait enregistrée — merci&nbsp;!</h2>
          <p className="mt-2 text-sm text-emerald-900">
            Référence unique : <span className="font-mono font-bold">{sp.confirmee}</span> — conservez-la pour tout échange avec l&apos;assistance.
          </p>
          <ul className="mt-3 list-inside list-disc space-y-1 text-sm text-emerald-900">
            <li>Statut actuel : <strong>« En attente »</strong> — visible dans votre historique ci-dessous.</li>
            <li>Le montant est <strong>réservé</strong> sur votre portefeuille : il ne peut plus être investi tant que le transfert n&apos;est pas effectué.</li>
            <li>Notre équipe vérifie puis transfère les fonds — vous recevez une notification à chaque étape (approuvé, payé, refusé avec motif).</li>
            <li>Vous pouvez annuler une demande encore « En attente » : le montant réservé est alors recrédité automatiquement.</li>
          </ul>
        </div>
      )}

      <div className="mt-6">
        <Section title="Nouvelle demande de retrait">
          <WithdrawalWizard
            available={summary.available.toString()}
            reserved={reserve.toString()}
            min={min}
            providers={WITHDRAWAL_PROVIDERS}
            prefillName={prefillName}
            prefillPhone={prefillPhone}
            confirmer={confirme}
          />
        </Section>
      </div>

      <div className="mt-6">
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
                        {w.payoutReference && <div className="mt-1 text-xs text-muted">Transfert {w.payoutReference}</div>}
                        {w.status === "APPROVED" && <div className="mt-1 text-xs text-muted">Approuvé : transfert en préparation.</div>}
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
            <Empty>Aucune demande de retrait pour l&apos;instant — votre première demande apparaîtra ici avec sa référence WD-….</Empty>
          )}
        </Section>
      </div>

      <div className="mt-6">
        <Notice>
          Le montant est réservé sur votre portefeuille dès la confirmation : il ne peut plus être investi, mais il reste visible
          dans l&apos;historique. En cas de refus, d&apos;échec de paiement ou d&apos;annulation, il est recrédité automatiquement.
        </Notice>
      </div>
    </>
  );
}
