import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/session";
import { getWalletSummary } from "@/lib/services/wallet";
import {
  WITHDRAWAL_METHOD_LABELS,
  WITHDRAWAL_METHODS,
  WITHDRAWAL_STATUS_LABELS,
  type WithdrawalMethod,
} from "@/lib/services/withdrawals";
import { getSetting } from "@/lib/services/settings";
import { withdrawAction } from "@/app/actions/investor";
import { ActionForm, Field } from "@/components/action-form";
import { Badge, Empty, Notice, PageHeader, Section } from "@/components/ui";
import { formatDateTime } from "@/lib/labels";
import { formatMoney } from "@/lib/money";

export const dynamic = "force-dynamic";
export const metadata = { title: "Retirer mes fonds" };

const tone = (s: string) => (s === "PAID" ? "success" : s === "REJECTED" ? "danger" : "warning");

export default async function WithdrawPage({ searchParams }: { searchParams: Promise<{ demande?: string }> }) {
  const { demande } = await searchParams;
  const user = await requireUser();
  const [summary, mine, min] = await Promise.all([
    getWalletSummary(user.id),
    prisma.withdrawalRequest.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    getSetting("MIN_WITHDRAWAL"),
  ]);
  const hasPending = mine.some((w) => w.status === "PENDING");

  return (
    <>
      <PageHeader title="Retirer mes fonds" subtitle={`Solde disponible : ${formatMoney(summary.available)} · minimum ${formatMoney(BigInt(min))}`} />

      {demande && (
        <div className="mb-6">
          <Notice tone="success">Demande enregistrée. Le montant est réservé et sera envoyé après vérification par un responsable financier.</Notice>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Section title="Demander un retrait">
          {hasPending ? (
            <Notice tone="warning">
              Vous avez déjà une demande en cours. Elle doit être traitée avant d&apos;en formuler une nouvelle.
            </Notice>
          ) : summary.available < BigInt(min) ? (
            <Notice tone="warning">Solde insuffisant pour retirer (minimum {formatMoney(BigInt(min))}).</Notice>
          ) : (
            <ActionForm
              action={withdrawAction}
              submitLabel="Demander le retrait"
              submitClass="btn-accent btn-lg w-full"
              confirm="Confirmer la demande de retrait ? Le montant sera débité de votre solde et envoyé après vérification."
            >
              <Field
                label="Montant (FCFA)"
                name="amount"
                inputMode="numeric"
                required
                placeholder={summary.available.toString()}
                hint={`Maximum : ${formatMoney(summary.available)}`}
              />
              <div>
                <label htmlFor="method" className="label">Moyen de réception</label>
                <select id="method" name="method" className="input" required defaultValue="MOBILE_MONEY">
                  {WITHDRAWAL_METHODS.map((m) => (
                    <option key={m} value={m}>{WITHDRAWAL_METHOD_LABELS[m]}</option>
                  ))}
                </select>
              </div>
              <Field
                label="Numéro ou compte de réception"
                name="destination"
                required
                autoComplete="off"
                placeholder="+228 90 00 00 00 / IBAN…"
              />
              <p className="text-xs text-muted">Traitement habituellement sous 1 à 3 jours ouvrés. Une référence de paiement vous sera notifiée.</p>
            </ActionForm>
          )}
        </Section>

        <div className="space-y-6">
          <Section title="Mes demandes">
            {mine.length ? (
              <ul className="divide-y divide-line/70">
                {mine.map((w) => (
                  <li key={w.id} className="py-3 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-semibold tabular-nums text-ink">{formatMoney(w.amount)}</span>
                      <Badge tone={tone(w.status)}>{WITHDRAWAL_STATUS_LABELS[w.status]}</Badge>
                    </div>
                    <div className="mt-0.5 text-xs text-muted">
                      {WITHDRAWAL_METHOD_LABELS[w.method as WithdrawalMethod] ?? w.method} · {w.destination} · {formatDateTime(w.createdAt)}
                    </div>
                    {w.status === "PAID" && w.note && <div className="mt-1 text-xs text-muted">Réf. : {w.note}</div>}
                    {w.status === "REJECTED" && w.rejectReason && <div className="mt-1 text-xs text-red-700">Motif : {w.rejectReason}</div>}
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>Aucune demande de retrait.</Empty>
            )}
          </Section>

          <Section title="Bon à savoir">
            <ul className="list-inside list-disc space-y-2 text-sm text-gray-700">
              <li>Seul le solde disponible est retirable.</li>
              <li>Les montants investis reviennent après la vente du véhicule et la clôture validée.</li>
              <li>En cas de refus, le montant revient automatiquement sur votre portefeuille.</li>
            </ul>
          </Section>
        </div>
      </div>
    </>
  );
}
