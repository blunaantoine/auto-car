import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/session";
import { getWalletHistory, getWalletSummary } from "@/lib/services/wallet";
import { formatDateTime, TX_TYPE_LABELS } from "@/lib/labels";
import { formatMoney, formatSigned } from "@/lib/money";
import { markNotificationsReadAction } from "@/app/actions/investor";
import { Empty, Notice, PageHeader, Section, Stat } from "@/components/ui";
import type { LedgerTransactionType } from "@/lib/domain/enums";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mon portefeuille" };

export default async function WalletPage({ searchParams }: { searchParams: Promise<{ bienvenue?: string }> }) {
  const { bienvenue } = await searchParams;
  const user = await requireUser();
  const [summary, history, notifications] = await Promise.all([
    getWalletSummary(user.id),
    getWalletHistory(user.id),
    prisma.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 8 }),
  ]);
  const unread = notifications.filter((n) => !n.readAt).length;
  const depositRef = `IG-${user.id.slice(-8).toUpperCase()}`;

  return (
    <>
      <PageHeader title={`Bonjour ${user.firstName}`} actions={<Link href="/vehicules" className="btn-accent">Investir</Link>} />
      {bienvenue && <div className="mb-6"><Notice tone="success">Votre compte est vérifié. Alimentez votre portefeuille pour commencer à investir.</Notice></div>}

      <div className="rounded-2xl bg-linear-to-br from-ink-deep via-ink to-ink-soft p-5 text-white shadow-lift sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-white/60">Solde disponible</div>
            <div className="mt-1.5 text-4xl font-bold tabular-nums">{formatMoney(summary.available)}</div>
            <div className="mt-1 text-xs text-white/60">Investissable immédiatement</div>
          </div>
          <div className="flex gap-2">
            <Link href="/espace/depot" className="btn bg-white text-ink shadow-sm hover:bg-white/90">+ Dépôt</Link>
            <Link href="/espace/retrait" className="btn bg-accent text-white shadow-sm hover:brightness-110">Retrait</Link>
          </div>
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Stat label="Montants investis" value={formatMoney(summary.invested)} hint="Opérations en cours" />
        <Stat label="Réclamables" value={formatMoney(summary.claimable)} hint={summary.claimable > 0n ? <Link href="/espace/gains" className="font-semibold text-accent">Réclamer →</Link> : "Après clôture validée"} />
        <Stat label="En attente" value={formatMoney(summary.pending)} hint="Dépôts non confirmés : non investissables" />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
        <Section title="Historique des mouvements">
          {history.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th>Type</th><th>Motif</th><th>Référence</th><th className="text-right">Montant</th></tr></thead>
                <tbody>
                  {history.map((e) => (
                    <tr key={e.id}>
                      <td className="whitespace-nowrap text-muted">{formatDateTime(e.createdAt)}</td>
                      <td>{TX_TYPE_LABELS[e.transaction.type as LedgerTransactionType]}</td>
                      <td>{e.memo ?? e.transaction.description}<div className="text-xs text-muted">{e.transaction.description}</div></td>
                      <td className="font-mono text-xs">{e.transaction.reference}</td>
                      <td className={`text-right font-semibold tabular-nums whitespace-nowrap ${e.amount < 0n ? "text-red-700" : "text-emerald-700"}`}>{formatSigned(e.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>Aucun mouvement pour l&apos;instant.</Empty>
          )}
        </Section>

        <div className="space-y-6">
          <Section title="Référence de dépôt">
            <p className="text-sm text-muted">Communiquez cette référence à votre agent local pour alimenter votre portefeuille.</p>
            <div className="mt-3 rounded-xl bg-accent-soft px-4 py-3 text-center font-mono text-lg font-bold tracking-wider text-ink">{depositRef}</div>
          </Section>

          <Section title={`Notifications${unread ? ` (${unread})` : ""}`} actions={unread ? <form action={markNotificationsReadAction}><button className="text-xs font-semibold text-accent">Tout marquer lu</button></form> : null}>
            {notifications.length ? (
              <ul className="space-y-3">
                {notifications.map((n) => (
                  <li key={n.id} className={`text-sm ${n.readAt ? "text-muted" : ""}`}>
                    <div className="flex items-center gap-2 font-medium text-ink">{!n.readAt && <span className="h-2 w-2 rounded-full bg-accent" aria-label="non lue" />}{n.link ? <Link href={n.link} className="hover:underline">{n.title}</Link> : n.title}</div>
                    <p>{n.body}</p>
                    <div className="text-xs text-muted">{formatDateTime(n.createdAt)}</div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Aucune notification.</p>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}
