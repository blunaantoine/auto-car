import Link from "next/link";
import { redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import {
  pendingWithdrawals,
  recentProcessedWithdrawals,
  WITHDRAWAL_METHOD_LABELS,
  WITHDRAWAL_STATUS_LABELS,
  type WithdrawalMethod,
} from "@/lib/services/withdrawals";
import { processWithdrawalAction } from "@/app/actions/admin";
import { ActionForm } from "@/components/action-form";
import { Badge, Empty, PageHeader, Section } from "@/components/ui";
import { formatDateTime } from "@/lib/labels";
import { formatMoney } from "@/lib/money";

export const dynamic = "force-dynamic";
export const metadata = { title: "Retraits" };

export default async function AdminWithdrawals() {
  const actor = await requireActor("backoffice.access");
  if (!can(actor.role, "withdrawals.review")) redirect("/admin");
  const [pending, processed] = await Promise.all([pendingWithdrawals(), recentProcessedWithdrawals()]);

  return (
    <>
      <PageHeader
        title="Retraits"
        subtitle={pending.length ? `${pending.length} demande(s) en attente de paiement.` : "Aucune demande en attente."}
      />

      <Section title="À payer">
        {pending.length ? (
          <ul className="space-y-4">
            {pending.map((w) => (
              <li key={w.id} className="rounded-2xl border border-line bg-paper/60 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-lg font-bold tabular-nums text-ink">{formatMoney(w.amount)}</div>
                    <div className="mt-0.5 text-sm">
                      <span className="font-medium">{w.user.firstName} {w.user.lastName}</span>
                      <span className="text-muted"> · {WITHDRAWAL_METHOD_LABELS[w.method as WithdrawalMethod] ?? w.method} · {w.destination}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-muted">
                      Demande {w.reference} · {formatDateTime(w.createdAt)} ·{" "}
                      <Link href={`/admin/utilisateurs/${w.userId}`} className="text-accent hover:underline">fiche investisseur</Link>
                    </div>
                  </div>
                  <Badge tone="warning">En attente</Badge>
                </div>
                <div className="mt-4 grid gap-3 lg:grid-cols-2">
                  <ActionForm action={processWithdrawalAction} submitLabel="Marquer payé" submitClass="btn-accent w-full" className="space-y-2 rounded-xl border border-line bg-white p-3">
                    <input type="hidden" name="id" value={w.id} />
                    <input type="hidden" name="decision" value="PAID" />
                    <input name="paymentReference" className="input" placeholder="Référence du paiement (obligatoire)" required />
                    <p className="text-xs text-muted">La référence est notifiée à l&apos;investisseur.</p>
                  </ActionForm>
                  <ActionForm action={processWithdrawalAction} submitLabel="Refuser" submitClass="btn-danger w-full" className="space-y-2 rounded-xl border border-line bg-white p-3" confirm="Refuser ce retrait ? Le montant sera recrédité sur le portefeuille de l'investisseur.">
                    <input type="hidden" name="id" value={w.id} />
                    <input type="hidden" name="decision" value="REJECTED" />
                    <input name="note" className="input" placeholder="Motif du refus (obligatoire)" required />
                  </ActionForm>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Aucune demande à traiter.</Empty>
        )}
      </Section>

      <div className="mt-6">
        <Section title="Demandes traitées">
          {processed.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Investisseur</th><th>Montant</th><th>Moyen</th><th>Statut</th><th>Traité le</th></tr>
                </thead>
                <tbody>
                  {processed.map((w) => (
                    <tr key={w.id}>
                      <td className="font-medium">{w.user.firstName} {w.user.lastName}</td>
                      <td className="tabular-nums">{formatMoney(w.amount)}</td>
                      <td>{WITHDRAWAL_METHOD_LABELS[w.method as WithdrawalMethod] ?? w.method}</td>
                      <td>
                        <Badge tone={w.status === "PAID" ? "success" : "danger"}>{WITHDRAWAL_STATUS_LABELS[w.status]}</Badge>
                        {w.status === "PAID" && w.note && <div className="mt-0.5 text-xs text-muted">Réf. {w.note}</div>}
                        {w.status === "REJECTED" && w.rejectReason && <div className="mt-0.5 text-xs text-muted">{w.rejectReason}</div>}
                      </td>
                      <td className="whitespace-nowrap text-muted">{formatDateTime(w.processedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>Aucun retrait traité pour le moment.</Empty>
          )}
        </Section>
      </div>
    </>
  );
}
