import { prisma } from "@/lib/db";
import { requireActor } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { WITHDRAWAL_STATUS_LABELS, WITHDRAWAL_STATUS_SHORT } from "@/lib/domain/withdrawal-status";
import { formatDateTime } from "@/lib/labels";
import { formatMoney } from "@/lib/money";
import { reviewWithdrawalAction } from "@/app/actions/admin";
import { ActionForm, Field } from "@/components/action-form";
import { Badge, Empty, PageHeader, Section, Stat } from "@/components/ui";
import { redirect } from "next/navigation";
import type { WithdrawalStatus } from "@/lib/domain/enums";

export const dynamic = "force-dynamic";
export const metadata = { title: "Retraits" };

const ONGLETS: WithdrawalStatus[] = ["PENDING", "APPROVED", "COMPLETED", "FAILED", "REJECTED", "CANCELLED"];

const tone = (s: WithdrawalStatus) =>
  s === "COMPLETED" ? "success" : s === "REJECTED" || s === "FAILED" ? "danger" : s === "CANCELLED" ? "neutral" : "warning";

export default async function WithdrawalsPage({ searchParams }: { searchParams: Promise<{ statut?: string; q?: string }> }) {
  const actor = await requireActor("backoffice.access");
  if (!can(actor.role, "withdrawals.review")) redirect("/admin");
  const sp = await searchParams;
  const status = sp.statut && (ONGLETS as string[]).includes(sp.statut) ? (sp.statut as WithdrawalStatus) : "PENDING";
  const q = sp.q?.trim();

  const [rows, counts, staff] = await Promise.all([
    prisma.withdrawalRequest.findMany({
      where: {
        status,
        ...(q ? { user: { OR: [{ email: { contains: q } }, { firstName: { contains: q } }, { lastName: { contains: q } }] } } : {}),
      },
      include: { user: true },
      orderBy: { createdAt: "asc" },
      take: 100,
    }),
    prisma.withdrawalRequest.groupBy({ by: ["status"], _count: true, _sum: { amount: true } }),
    prisma.user.findMany({ where: { role: { in: ["ADMIN", "FINANCE", "SUPER_ADMIN"] } }, select: { id: true, firstName: true, lastName: true } }),
  ]);
  const nom = (id: string | null) => {
    if (!id) return "—";
    const p = staff.find((s) => s.id === id);
    return p ? `${p.firstName} ${p.lastName}` : "—";
  };
  const by = (s: WithdrawalStatus) => counts.find((c) => c.status === s);
  const reserved = (["PENDING", "APPROVED"] as const).reduce((a, s) => a + (by(s)?._sum.amount ?? 0n), 0n);
  const traitées = counts.filter((c) => !["PENDING", "APPROVED"].includes(c.status)).reduce((a, c) => a + c._count, 0);

  return (
    <>
      <PageHeader title="Retraits" subtitle="Demandes de retrait : approuver, marquer payées avec la référence opérateur, ou refuser — chaque décision est journalisée et notifiée." />

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="À traiter (en attente + approuvés)" value={(by("PENDING")?._count ?? 0) + (by("APPROVED")?._count ?? 0)} emphasis />
        <Stat label="Montant réservé" value={formatMoney(reserved)} hint="Débité des portefeuilles, en attente de transfert" />
        <Stat label="Demandes traitées" value={traitées} />
      </div>

      <form className="mt-4 flex max-w-md gap-2">
        <input type="hidden" name="statut" value={status} />
        <input name="q" defaultValue={q ?? ""} placeholder="Rechercher un investisseur (nom ou e-mail)" className="input" />
        <button className="btn-ghost">Filtrer</button>
      </form>

      <nav className="mt-4 flex flex-wrap gap-2">
        {ONGLETS.map((s) => (
          <a key={s} href={`/admin/retraits?statut=${s}${q ? `&q=${encodeURIComponent(q)}` : ""}`} aria-current={status === s ? "true" : undefined}
            className={`whitespace-nowrap rounded-full px-3 py-1.5 text-sm ring-1 ring-inset ${status === s ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}>
            {WITHDRAWAL_STATUS_SHORT[s]}{by(s) ? ` (${by(s)!._count})` : ""}
          </a>
        ))}
      </nav>

      <div className="mt-4">
        <Section title={WITHDRAWAL_STATUS_LABELS[status]}>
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
                      {w.approvedAt && <div className="text-xs text-muted">approuvé le {formatDateTime(w.approvedAt)} par {nom(w.approvedById)}</div>}
                      {w.processedAt && <div className="text-xs text-muted">décision finale le {formatDateTime(w.processedAt)} par {nom(w.processedById)}</div>}
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-bold tabular-nums text-ink">{formatMoney(w.amount)}</div>
                      <Badge tone={tone(w.status as WithdrawalStatus)}>{WITHDRAWAL_STATUS_LABELS[w.status as WithdrawalStatus]}</Badge>
                    </div>
                  </div>
                  <div className="mt-2 text-sm text-gray-700">
                    Bénéficiaire : <strong>{w.beneficiaryName}</strong> — <span className="font-mono">{w.beneficiaryPhone}</span> via <strong>{w.provider}</strong>
                    {" "}· frais : aucun · net à payer : {formatMoney(w.amount)}
                    {w.payoutReference && <span className="text-muted"> · transfert {w.payoutReference}</span>}
                    {w.rejectReason && <span className="text-red-700"> · motif : {w.rejectReason}</span>}
                  </div>
                  {(w.status === "PENDING" || w.status === "APPROVED") && (
                    <div className="mt-4 grid gap-4 border-t border-line/70 pt-4 lg:grid-cols-2">
                      <ActionForm action={reviewWithdrawalAction} submitLabel="Marquer payé" submitClass="btn-accent w-full sm:w-auto"
                        confirm="Confirmer le paiement effectif de ce retrait ? L'action est définitive.">
                        <input type="hidden" name="withdrawalId" value={w.id} />
                        <input type="hidden" name="decision" value="COMPLETED" />
                        <Field label="Référence du transfert envoyé" name="payoutReference" required placeholder="Ex. MP2611…" hint="La référence de l'opérateur est obligatoire : elle prouve le paiement." />
                      </ActionForm>
                      {w.status === "PENDING" && (
                        <ActionForm action={reviewWithdrawalAction} submitLabel="Approuver (transfert en préparation)" submitClass="btn-primary w-full sm:w-auto"
                          confirm="Approuver cette demande ? Le montant reste réservé jusqu'au paiement effectif.">
                          <input type="hidden" name="withdrawalId" value={w.id} />
                          <input type="hidden" name="decision" value="APPROVE" />
                          <Field label="Note interne (facultatif)" name="reason" placeholder="Ex. vérification téléphone effectuée" />
                        </ActionForm>
                      )}
                      {w.status === "APPROVED" && (
                        <ActionForm action={reviewWithdrawalAction} submitLabel="Signaler un échec de paiement" submitClass="btn-danger w-full sm:w-auto"
                          confirm="Signaler un échec de paiement ? Le montant réservé sera recrédité au portefeuille.">
                          <input type="hidden" name="withdrawalId" value={w.id} />
                          <input type="hidden" name="decision" value="FAILED" />
                          <Field label="Motif de l'échec" name="reason" placeholder="Ex. compte Mobile Money inexistant" />
                        </ActionForm>
                      )}
                      {w.status === "PENDING" && (
                        <ActionForm action={reviewWithdrawalAction} submitLabel="Refuser et recréditer" submitClass="btn-danger w-full sm:w-auto"
                          confirm="Refuser cette demande ? Le montant réservé sera recrédité au portefeuille.">
                          <input type="hidden" name="withdrawalId" value={w.id} />
                          <input type="hidden" name="decision" value="REJECTED" />
                          <Field label="Motif du refus" name="reason" required placeholder="Ex. compte au nom d'un tiers" />
                        </ActionForm>
                      )}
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
