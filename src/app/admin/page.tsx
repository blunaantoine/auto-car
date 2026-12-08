import type { OperationStatus } from "@/lib/domain/enums";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireActor } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { computeAccountCounters } from "@/lib/domain/account-status";
import { runReconciliation } from "@/lib/services/reconciliation";
import { Badge, PageHeader, Section, Stat, StatusBadge } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Administration" };

export default async function AdminHome() {
  const actor = await requireActor("backoffice.access");
  const [users, investors, openOps, invested, creditedDeposits, paidWithdrawals, reservedWithdrawals, pendingExpenses, closuresToValidate, pendingWithdrawals, pendingDeposits, depotsEnAttente, checks] = await Promise.all([
    // Tous les comptes : le compteur des actifs inclut les comptes dont l'adresse
    // e-mail n'est pas vérifiée (information secondaire, jamais un blocage).
    prisma.user.findMany({ select: { role: true, status: true, emailVerifiedAt: true } }),
    prisma.user.count({ where: { role: "INVESTOR" } }),
    prisma.operation.count({ where: { status: { notIn: ["CLOSED", "ARCHIVED", "CANCELLED", "DRAFT"] } } }),
    prisma.investment.aggregate({ where: { status: "ACTIVE" }, _sum: { amount: true } }),
    prisma.depositRequest.aggregate({ where: { status: "CREDITED" }, _sum: { amountCredited: true } }),
    prisma.withdrawalRequest.aggregate({ where: { status: "COMPLETED" }, _sum: { amount: true } }),
    prisma.withdrawalRequest.aggregate({ where: { status: { in: ["PENDING", "APPROVED"] } }, _sum: { amount: true } }),
    prisma.operationExpense.findMany({ where: { status: "PENDING" }, include: { operation: true }, orderBy: { createdAt: "asc" }, take: 10 }),
    prisma.operationClosure.findMany({ where: { status: "DRAFT" }, include: { operation: true } }),
    can(actor.role, "withdrawals.review")
      ? prisma.withdrawalRequest.findMany({ where: { status: { in: ["PENDING", "APPROVED"] } }, include: { user: true }, orderBy: { createdAt: "asc" }, take: 10 })
      : Promise.resolve([]),
    // Dépôts en attente, tous agents confondus — agents locaux et agent système Chariow :
    // chez l'agent (AWAITING_AGENT) ou confirmés au-delà du seuil (CONFIRMED_BY_AGENT).
    // Tout back-office peut agir : FINANCE via deposits.review, ADMIN/SUPER_ADMIN via
    // deposits.validate (« valider sans l'agent ») — le crédit du portefeuille est idempotent.
    can(actor.role, "deposits.review") || can(actor.role, "deposits.validate")
      ? prisma.depositRequest.findMany({ where: { status: { in: ["AWAITING_AGENT", "CONFIRMED_BY_AGENT"] } }, include: { user: true, agent: true }, orderBy: { createdAt: "asc" }, take: 10 })
      : Promise.resolve([]),
    prisma.depositRequest.groupBy({ by: ["status"], _count: true, _sum: { amountCredited: true }, where: { status: { in: ["AWAITING_AGENT", "CONFIRMED_BY_AGENT"] } } }),
    can(actor.role, "ledger.read") ? runReconciliation() : Promise.resolve([]),
  ]);
  const c = computeAccountCounters(users);
  const depotsATraiter = depotsEnAttente.reduce((a, g) => a + g._count, 0);
  const montantDepotsATraiter = depotsEnAttente.reduce((a, g) => a + (g._sum.amountCredited ?? 0n), 0n);

  return (
    <>
      <PageHeader title="Tableau de bord" />

      <Section title="Comptes">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Comptes au total" value={c.total} emphasis />
          <Stat label="Comptes actifs" value={c.actifs} hint="E-mail vérifié ou non — aucune incidence" />
          <Stat label="Suspendus / désactivés" value={c.suspendus} />
          <Stat label="Administrateurs" value={c.administrateurs} />
          <Stat label="Super administrateurs" value={c.superAdministrateurs} />
          <Stat label="Responsables financiers" value={c.finances} />
          <Stat label="Investisseurs" value={c.investisseurs} />
          <Stat label="Agents locaux" value={c.agents} />
        </div>
        {c.emailNonVerifie > 0 && (
          <p className="mt-3 text-xs text-muted">
            Information secondaire : {c.emailNonVerifie} compte(s) sans adresse e-mail vérifiée — actifs et pleinement utilisables.
          </p>
        )}
      </Section>

      <div className="mt-6">
        <Section title="Finances">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Dépôts à traiter" value={depotsATraiter} emphasis={depotsATraiter > 0} hint={`Montant créditable : ${formatMoney(montantDepotsATraiter)} — agents locaux et Chariow`} />
            <Stat label="Capital engagé (particuliers)" value={formatMoney(invested._sum.amount ?? 0n)} emphasis />
            <Stat label="Dépôts crédités (total)" value={formatMoney(creditedDeposits._sum.amountCredited ?? 0n)} />
            <Stat label="Retraits payés (total)" value={formatMoney(paidWithdrawals._sum.amount ?? 0n)} />
            <Stat label="Retraits réservés (en attente + approuvés)" value={formatMoney(reservedWithdrawals._sum.amount ?? 0n)} />
          </div>
        </Section>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        <Stat label="Opérations actives" value={openOps} />
        <Stat label="Investisseurs inscrits" value={investors} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Section title="À traiter">
          <ul className="space-y-3 text-sm">
            {closuresToValidate.map((cl) => (
              <li key={cl.id} className="flex items-center justify-between gap-3">
                <span>Clôture à valider : <Link href={`/admin/operations/${cl.operationId}`} className="font-medium text-accent hover:underline">{cl.operation.title}</Link></span>
                <StatusBadge status={cl.operation.status as OperationStatus} />
              </li>
            ))}
            {pendingExpenses.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3">
                <span>Dépense à valider : {e.label} — <Link href={`/admin/operations/${e.operationId}#depenses`} className="text-accent hover:underline">{e.operation.title}</Link></span>
                <span className="tabular-nums">{formatMoney(e.amount)}</span>
              </li>
            ))}
            {pendingDeposits.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3">
                <span>
                  {d.status === "AWAITING_AGENT"
                    ? d.agent.online
                      ? "Dépôt en ligne (Chariow) à confirmer :"
                      : "Dépôt à valider chez l'agent :"
                    : "Dépôt confirmé à valider :"}{" "}
                  <Link href={`/admin/depots?filtre=${d.status === "AWAITING_AGENT" ? "attente" : "a-valider"}`} className="font-medium text-accent hover:underline">{d.user.firstName} {d.user.lastName}</Link>
                  {" "}- {d.provider} ({d.reference})
                </span>
                <span className="tabular-nums">{formatMoney(d.amountCredited)}</span>
              </li>
            ))}
            {pendingWithdrawals.map((w) => (
              <li key={w.id} className="flex items-center justify-between gap-3">
                <span>
                  {w.status === "APPROVED" ? "Retrait approuvé à payer" : "Retrait à traiter"} :{" "}
                  <Link href="/admin/retraits" className="font-medium text-accent hover:underline">{w.user.firstName} {w.user.lastName}</Link> vers {w.provider}
                </span>
                <span className="tabular-nums">{formatMoney(w.amount)}</span>
              </li>
            ))}
            {!closuresToValidate.length && !pendingExpenses.length && !pendingWithdrawals.length && !pendingDeposits.length && <li className="text-muted">Rien en attente.</li>}
          </ul>
        </Section>
        {checks.length > 0 && (
          <Section title="Rapprochements du grand livre">
            <ul className="space-y-3 text-sm">
              {checks.map((ch) => (
                <li key={ch.label} className="flex items-start justify-between gap-3">
                  <div><div className="font-medium">{ch.label}</div><div className="text-xs text-muted">{ch.detail}</div></div>
                  <Badge tone={ch.ok ? "success" : "danger"}>{ch.ok ? "OK" : "Écart"}</Badge>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </>
  );
}
