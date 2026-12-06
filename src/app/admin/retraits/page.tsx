import { prisma } from "@/lib/db";
import { requireActor } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { WITHDRAWAL_STATUS_LABELS, formatDateTime } from "@/lib/labels";
import { formatMoney } from "@/lib/money";
import { reviewWithdrawalAction } from "@/app/actions/admin";
import { ActionForm, Field } from "@/components/action-form";
import { Badge, Empty, PageHeader, Section, Stat } from "@/components/ui";
import { redirect } from "next/navigation";
import type { WithdrawalStatus } from "@/lib/domain/enums";

export const dynamic = "force-dynamic";
export const metadata = { title: "Retraits" };

const tone = (s: WithdrawalStatus) =>
  s === "COMPLETED" ? "success" : s === "REJECTED" ? "danger" : s === "CANCELLED" ? "neutral" : "warning";

export default async function WithdrawalsPage({ searchParams }: { searchParams: Promise<{ statut?: string }> }) {
  const actor = await requireActor("backoffice.access");
  if (!can(actor.role, "withdrawals.review")) redirect("/admin");
  const { statut } = await searchParams;
  const status = statut === "COMPLETED" || statut === "REJECTED" || statut === "CANCELLED" ? statut : "PENDING";

  const [rows, counts] = await Promise.all([
    prisma.withdrawalRequest.findMany({ where: { status }, include: { user: true }, orderBy: { createdAt: "asc" }, take: 50 }),
    prisma.withdrawalRequest.groupBy({ by: ["status"], _count: true, _sum: { amount: true } }),
  ]);
  const pending = counts.find((c) => c.status === "PENDING");

  return (
    <>
      <PageHeader title="Retraits" subtitle="Demandes de retrait des investisseurs : transfert Mobile Money à confirmer ou à refuser." />

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="En attente" value={pending?._count ?? 0} emphasis />
        <Stat label="Montant réservé" value={formatMoney(pending?._sum.amount ?? 0n)} />
        <Stat label="Traitées" value={counts.filter((c) => c.status !== "PENDING").reduce((a, c) => a + c._count, 0)} />
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        {(["PENDING", "COMPLETED", "REJECTED", "CANCELLED"] as const).map((s) => (
          <a key={s} href={`/admin/retraits?statut=${s}`} aria-current={status === s ? "true" : undefined}
            className={`rounded-full px-3 py-1.5 text-sm ring-1 ring-inset ${status === s ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}>
            {WITHDRAWAL_STATUS_LABELS[s as keyof typeof WITHDRAWAL_STATUS_LABELS]}
          </a>
        ))}
      </div>

      <div className="mt-4">
        <Section title={WITHDRAWAL_STATUS_LABELS[status as keyof typeof WITHDRAWAL_STATUS_LABELS]}>
          {rows.length ? (
            <div className="space-y-4">
              {rows.map((w) => (
                <div key={w.id} className="rounded-2xl border border-line/80 bg-white p-4 shadow-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold text-ink">
                        {w.user.firstName} {w.user.lastName} <span className="font-mono text-xs text-muted">{w.reference}</span>
                      </div>
                      <div className="text-xs text-muted">{w.user.email} · demandé le {formatDateTime(w.createdAt)}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-bold tabular-nums text-ink">{formatMoney(w.amount)}</div>
                      <Badge tone={tone(w.status as WithdrawalStatus)}>{WITHDRAWAL_STATUS_LABELS[w.status as keyof typeof WITHDRAWAL_STATUS_LABELS]}</Badge>
                    </div>
                  </div>
                  <div className="mt-2 text-sm text-gray-700">
                    Bénéficiaire : <strong>{w.beneficiaryName}</strong> — <span className="font-mono">{w.beneficiaryPhone}</span> via <strong>{w.provider}</strong>
                    {w.payoutReference && <span className="text-muted"> · transfert {w.payoutReference}</span>}
                    {w.rejectReason && <span className="text-red-700"> · motif : {w.rejectReason}</span>}
                  </div>
                  {w.status === "PENDING" && (
                    <div className="mt-4 grid gap-4 border-t border-line/70 pt-4 lg:grid-cols-2">
                      <ActionForm action={reviewWithdrawalAction} submitLabel="Marquer payé" submitClass="btn-accent w-full sm:w-auto">
                        <input type="hidden" name="withdrawalId" value={w.id} />
                        <input type="hidden" name="decision" value="COMPLETED" />
                        <Field label="Référence du transfert envoyé" name="payoutReference" required placeholder="Ex. MP2611…" />
                      </ActionForm>
                      <ActionForm action={reviewWithdrawalAction} submitLabel="Refuser et recréditer" submitClass="btn-danger w-full sm:w-auto" confirm="Refuser cette demande ? Le montant réservé sera recrédité au portefeuille.">
                        <input type="hidden" name="withdrawalId" value={w.id} />
                        <input type="hidden" name="decision" value="REJECTED" />
                        <Field label="Motif du refus" name="reason" required placeholder="Ex. compte au nom d'un tiers" />
                      </ActionForm>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <Empty>Aucune demande dans ce statut.</Empty>
          )}
        </Section>
      </div>
    </>
  );
}
