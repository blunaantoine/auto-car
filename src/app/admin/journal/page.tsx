import { prisma } from "@/lib/db";
import { requireActor } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/labels";
import { PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Journal d'audit" };

const FAMILLES = [
  { key: "", label: "Tout" },
  { key: "user.", label: "Comptes" },
  { key: "deposit.", label: "Dépôts" },
  { key: "withdrawal.", label: "Retraits" },
  { key: "wallet.", label: "Portefeuille" },
  { key: "operation.", label: "Opérations" },
  { key: "expense.", label: "Dépenses" },
  { key: "setting.", label: "Paramètres" },
  { key: "country.", label: "Pays" },
  { key: "agent.", label: "Agents" },
  { key: "investment.", label: "Investissements" },
] as const;

const LIBELLÉS_ACTIONS: Record<string, string> = {
  "user.activate": "Compte activé",
  "user.suspend": "Compte suspendu",
  "user.disable": "Compte désactivé",
  "user.auto_activate": "Compte activé automatiquement (ancien « en attente »)",
  "user.register": "Inscription",
  "user.profile.update": "Profil modifié",
  "user.role": "Rôle modifié",
  "user.password.reset": "Mot de passe réinitialisé",
  "user.password.change": "Mot de passe modifié",
  "deposit.submit": "Dépôt déclaré",
  "deposit.agent_confirm": "Dépôt confirmé par l'agent",
  "deposit.agent_reject": "Dépôt rejeté par l'agent",
  "deposit.finance_validate": "Dépôt validé et crédité",
  "deposit.finance_reject": "Dépôt rejeté",
  "deposit.dispute": "Informations complémentaires demandées",
  "deposit.cancel": "Dépôt annulé",
  "deposit.expire": "Dépôt expiré",
  "withdrawal.request": "Retrait demandé",
  "withdrawal.approve": "Retrait approuvé",
  "withdrawal.complete": "Retrait payé",
  "withdrawal.fail": "Échec de paiement du retrait",
  "withdrawal.reject": "Retrait refusé",
  "withdrawal.cancel": "Retrait annulé",
  "wallet.deposit.credit": "Dépôt crédité manuellement",
  "setting.update": "Paramètre modifié",
};

export default async function AuditJournal({ searchParams }: { searchParams: Promise<{ famille?: string; auteur?: string }> }) {
  await requireActor("audit.read");
  const sp = await searchParams;
  const famille = FAMILLES.some((f) => f.key !== "" && f.key === sp.famille) ? sp.famille! : "";
  const auteur = sp.auteur?.trim() ?? "";

  const logs = await prisma.auditLog.findMany({
    where: {
      ...(famille ? { action: { startsWith: famille } } : {}),
      ...(auteur ? { actorId: auteur } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const actors = await prisma.user.findMany({ where: { id: { in: [...new Set(logs.map((l) => l.actorId).filter(Boolean) as string[])] } }, select: { id: true, firstName: true, lastName: true, role: true } });
  const staff = await prisma.user.findMany({ where: { role: { in: ["ADMIN", "FINANCE", "SUPER_ADMIN"] } }, select: { id: true, firstName: true, lastName: true, role: true }, orderBy: [{ role: "asc" }, { firstName: "asc" }] });
  const name = (id: string | null) => {
    const a = actors.find((x) => x.id === id);
    return a ? `${a.firstName} ${a.lastName}` : id ? `Système (${id.slice(-6)})` : "Système";
  };

  return (
    <>
      <PageHeader title="Journal d'audit" subtitle="Non modifiable (triggers d'immuabilité). Chaque action sensible : auteur, rôle, date, élément, valeurs avant/après, motif." />
      <form className="mb-3 flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold uppercase tracking-wide text-muted">
          Famille d&apos;actions
          <select name="famille" defaultValue={famille} className="input mt-1">
            {FAMILLES.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold uppercase tracking-wide text-muted">
          Auteur
          <select name="auteur" defaultValue={auteur} className="input mt-1">
            <option value="">Tout le monde</option>
            {staff.map((s) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName} ({s.role})</option>)}
          </select>
        </label>
        <button className="btn-ghost">Filtrer</button>
      </form>
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Date</th><th>Auteur</th><th>Action</th><th>Objet</th><th>Motif</th><th>Détail</th></tr></thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id}>
                <td className="whitespace-nowrap text-muted">{formatDateTime(l.createdAt)}</td>
                <td>{name(l.actorId)}<div className="text-xs text-muted">{l.actorRole}{l.ip ? ` · ${l.ip}` : ""}</div></td>
                <td className="font-mono text-xs">{l.action}<div className="font-sans text-muted">{LIBELLÉS_ACTIONS[l.action] ?? ""}</div></td>
                <td className="text-xs">{l.entityType}<div className="font-mono text-muted">{l.entityId?.slice(-10)}</div></td>
                <td className="text-xs">{l.reason ?? "—"}</td>
                <td className="max-w-xs">
                  {(l.before || l.after) && (
                    <details className="text-xs"><summary className="cursor-pointer text-accent">Voir</summary>
                      <pre className="mt-1 max-h-48 overflow-auto rounded bg-paper p-2 whitespace-pre-wrap">{JSON.stringify({ avant: l.before, après: l.after }, null, 1)}</pre>
                    </details>
                  )}
                </td>
              </tr>
            ))}
            {!logs.length && <tr><td colSpan={6} className="text-center text-muted">Aucune entrée pour ces critères.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
