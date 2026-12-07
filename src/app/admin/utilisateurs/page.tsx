import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireActor } from "@/lib/auth/session";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { USER_STATUS_LABELS } from "@/lib/domain/account-status";
import { formatDate } from "@/lib/labels";
import { Badge, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Utilisateurs" };

const ROLES = ["INVESTOR", "AGENT", "ADMIN", "FINANCE", "SUPER_ADMIN"] as const;
const STATUTS = ["ACTIVE", "SUSPENDED", "DISABLED", "PENDING_VERIFICATION"] as const;

const badgeTone = (s: string): "success" | "danger" | "warning" => (s === "ACTIVE" ? "success" : s === "SUSPENDED" || s === "DISABLED" ? "danger" : "warning");

export default async function Users({ searchParams }: { searchParams: Promise<{ q?: string; role?: string; statut?: string }> }) {
  await requireActor("backoffice.access");
  const sp = await searchParams;
  const q = sp.q?.trim();
  const role = sp.role && (ROLES as readonly string[]).includes(sp.role) ? sp.role : null;
  const statut = sp.statut && (STATUTS as readonly string[]).includes(sp.statut) ? sp.statut : null;
  const users = await prisma.user.findMany({
    // SQLite : LIKE est insensible à la casse (ASCII), pas besoin de mode "insensitive".
    where: {
      AND: [
        q ? { OR: [{ email: { contains: q } }, { lastName: { contains: q } }, { firstName: { contains: q } }, { phone: { contains: q } }, { id: { endsWith: q.replace(/^IG-/i, "").toLowerCase() } }] } : {},
        role ? { role } : {},
        statut ? { status: statut } : {},
      ],
    },
    include: { country: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  const lien = (param: string, key: string) => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (role && param !== "role") p.set("role", role);
    if (statut && param !== "statut") p.set("statut", statut);
    if (key) p.set(param, key);
    return `/admin/utilisateurs?${p.toString()}`;
  };
  const filtre = (items: { key: string; label: string }[], actif: string | null, param: string) =>
    items.map((it) => (
      <Link key={it.key || "tous"} href={lien(param, it.key)} aria-current={(actif ?? "") === it.key ? "true" : undefined}
        className={`whitespace-nowrap rounded-full px-3 py-1.5 text-sm ring-1 ring-inset ${actif === it.key ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}>
        {it.label}
      </Link>
    ));

  return (
    <>
      <PageHeader title="Utilisateurs" subtitle="Tous les comptes : investisseurs, agents, administrateurs, responsables financiers et super administrateurs." />
      <form className="mb-3 flex flex-wrap gap-2">
        <input name="q" defaultValue={q ?? ""} placeholder="Nom, e-mail, téléphone ou référence (IG-…)" className="input max-w-md" />
        {role && <input type="hidden" name="role" value={role} />}
        {statut && <input type="hidden" name="statut" value={statut} />}
        <button className="btn-ghost">Rechercher</button>
      </form>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">Rôle :</span>
        {filtre([{ key: "", label: "Tous" }, ...ROLES.map((r) => ({ key: r, label: ROLE_LABELS[r] }))], role ?? "", "role")}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">Statut :</span>
        {filtre([{ key: "", label: "Tous" }, ...STATUTS.map((s) => ({ key: s, label: USER_STATUS_LABELS[s] }))], statut ?? "", "statut")}
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Nom</th><th>E-mail</th><th>Pays</th><th>Rôle</th><th>Statut</th><th>E-mail vérifié</th><th>Inscrit</th></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td><Link href={`/admin/utilisateurs/${u.id}`} className="font-medium text-accent hover:underline">{u.firstName} {u.lastName}</Link><div className="font-mono text-xs text-muted">IG-{u.id.slice(-8).toUpperCase()}</div></td>
                <td>{u.email}</td>
                <td>{u.country.flag} {u.country.name}</td>
                <td>{ROLE_LABELS[u.role as keyof typeof ROLE_LABELS]}</td>
                <td>
                  <Badge tone={badgeTone(u.status)}>{USER_STATUS_LABELS[u.status as keyof typeof USER_STATUS_LABELS] ?? u.status}</Badge>
                  {u.suspendedReason && <div className="mt-1 max-w-[16rem] text-xs text-muted">{u.suspendedReason}</div>}
                </td>
                {/* Information secondaire uniquement : l'e-mail non vérifié ne fait jamais d'un compte un compte inactif. */}
                <td>{u.emailVerifiedAt ? "Oui" : <span className="text-muted">Non</span>}</td>
                <td className="text-muted">{formatDate(u.createdAt)}</td>
              </tr>
            ))}
            {!users.length && <tr><td colSpan={7} className="text-center text-muted">Aucun compte pour ces critères.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
