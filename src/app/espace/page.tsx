import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/session";
import { getWalletHistory, getWalletSummary } from "@/lib/services/wallet";
import { formatDateTime, TX_TYPE_LABELS } from "@/lib/labels";
import { formatMoney, formatSigned } from "@/lib/money";
import { markNotificationsReadAction } from "@/app/actions/investor";
import { Empty, Notice, Section, Stat } from "@/components/ui";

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
      {bienvenue && <div className="mb-6"><Notice tone="success">Votre compte est vérifié. Déposez des fonds pour commencer à investir.</Notice></div>}

      {/* Solde et actions principales */}
      <div className="card relative overflow-hidden border-0 bg-linear-to-br from-ink via-ink-soft to-ink p-6 text-white shadow-lift sm:p-8">
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-accent/25 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-28 -left-10 h-56 w-56 rounded-full bg-teal-400/15 blur-3xl" />
        <div className="relative">
          <p className="text-sm font-medium text-white/70">Bonjour {user.firstName}, votre solde disponible</p>
          <p className="mt-1 text-4xl font-extrabold tabular-nums sm:text-5xl">{formatMoney(summary.available)}</p>
          <div className="mt-6 flex flex-wrap gap-2.5">
            <Link href="/espace/depot" className="btn-accent btn-lg">Déposer</Link>
            <Link href="/espace/retrait" className="btn-on-dark btn-lg">Retirer</Link>
            <Link href="/vehicules" className="btn-on-dark btn-lg">Investir</Link>
          </div>
          <p className="mt-4 text-xs text-white/60">Référence de dépôt : <span className="font-mono text-white/85">{depositRef}</span></p>
        </div>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        <Stat label="Investis" value={formatMoney(summary.invested)} hint="Opérations en cours" />
        <Stat label="Réclamables" value={formatMoney(summary.claimable)} hint={summary.claimable > 0n ? <Link href="/espace/gains" className="font-semibold text-accent">Réclamer →</Link> : "Après clôture validée"} />
        <Stat label="En attente" value={formatMoney(summary.pending)} hint="Dépôts non confirmés" />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
        <Section title="Mouvements">
          {history.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th>Type</th><th>Motif</th><th className="text-right">Montant</th></tr></thead>
                <tbody>
                  {history.map((e) => (
                    <tr key={e.id}>
                      <td className="whitespace-nowrap text-muted">{formatDateTime(e.createdAt)}</td>
                      <td>{TX_TYPE_LABELS[e.transaction.type]}</td>
                      <td className="text-gray-700">{e.memo ?? e.transaction.description}</td>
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
    </>
  );
}
