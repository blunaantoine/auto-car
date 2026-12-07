import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireActor } from "@/lib/auth/session";
import { can, ROLE_LABELS } from "@/lib/auth/permissions";
import { DEPOSIT_STATUS_LABELS } from "@/lib/domain/deposit";
import { USER_STATUS_LABELS } from "@/lib/domain/account-status";
import { WITHDRAWAL_STATUS_LABELS } from "@/lib/domain/withdrawal-status";
import { formatDateTime, TX_TYPE_LABELS } from "@/lib/labels";
import { formatMoney, formatSigned } from "@/lib/money";
import { getWalletHistory, getWalletSummary } from "@/lib/services/wallet";
import { creditDepositAction, resetPasswordAction, updateProfileAction, userRoleAction, userStatusAction } from "@/app/actions/admin";
import { ActionForm, Field, TextArea } from "@/components/action-form";
import { Badge, KeyValue, PageHeader, Section, Stat } from "@/components/ui";

export const dynamic = "force-dynamic";

const statusTone = (s: string): "success" | "danger" | "warning" => (s === "ACTIVE" ? "success" : s === "SUSPENDED" || s === "DISABLED" ? "danger" : "warning");
const depositTone = (s: string): "success" | "danger" | "warning" => (s === "CREDITED" ? "success" : s === "REJECTED" || s === "DISPUTED" ? "danger" : "warning");
const withdrawalTone = (s: string): "success" | "danger" | "neutral" | "warning" => (s === "COMPLETED" ? "success" : s === "REJECTED" || s === "FAILED" ? "danger" : s === "CANCELLED" ? "neutral" : "warning");

export default async function UserDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireActor("backoffice.access");
  const user = await prisma.user.findUnique({
    where: { id },
    include: {
      country: true,
      investments: { include: { operation: true }, orderBy: { createdAt: "desc" } },
      depositRequests: { orderBy: { createdAt: "desc" }, take: 15 },
      withdrawalRequests: { orderBy: { createdAt: "desc" }, take: 15 },
      loginEvents: { orderBy: { createdAt: "desc" }, take: 15 },
    },
  });
  if (!user) notFound();
  const [summary, history, countries] = await Promise.all([
    getWalletSummary(id),
    getWalletHistory(id, 30),
    prisma.country.findMany({ orderBy: { name: "asc" } }),
  ]);
  // Un administrateur gère les investisseurs ; le personnel est géré par un super administrateur.
  const canManage = can(actor.role, "users.manage") && (user.role === "INVESTOR" || can(actor.role, "staff.manage"));

  return (
    <>
      <PageHeader
        title={`${user.firstName} ${user.lastName}`}
        subtitle={`${user.email} · ${ROLE_LABELS[user.role as keyof typeof ROLE_LABELS]} · référence de dépôt IG-${user.id.slice(-8).toUpperCase()}`}
      />
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Solde disponible" value={formatMoney(summary.available)} emphasis />
        <Stat label="Investi" value={formatMoney(summary.invested)} />
        <Stat label="Réclamable" value={formatMoney(summary.claimable)} />
        <Stat label="Dépôts déclarés en cours" value={formatMoney(summary.pending)} hint="Non encore crédités" />
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Section title="Profil">
            <KeyValue items={[
              ["Pays", `${user.country.flag} ${user.country.name}`],
              ["Ville", user.city ?? "—"],
              ["Téléphone", user.phone ?? "—"],
              ["Statut du compte", <span key="s" className="inline-flex items-center gap-2"><Badge tone={statusTone(user.status)}>{USER_STATUS_LABELS[user.status as keyof typeof USER_STATUS_LABELS] ?? user.status}</Badge></span>],
              ...(user.suspendedReason ? ([["Motif du statut", user.suspendedReason]] as [string, string][]) : []),
              // Information secondaire uniquement : un e-mail non vérifié n'a jamais empêché l'activité du compte.
              ["Adresse e-mail vérifiée", user.emailVerifiedAt ? formatDateTime(user.emailVerifiedAt) : <span key="nv" className="text-muted">Non — sans incidence sur l&apos;activité</span>],
              ["Inscription", formatDateTime(user.createdAt)],
            ]} />
          </Section>

          <Section title="Mouvements du portefeuille (lecture seule)">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th>Type</th><th>Référence</th><th className="text-right">Montant</th></tr></thead>
                <tbody>
                  {history.map((e) => (
                    <tr key={e.id}>
                      <td className="text-muted whitespace-nowrap">{formatDateTime(e.createdAt)}</td>
                      <td>{TX_TYPE_LABELS[e.transaction.type as keyof typeof TX_TYPE_LABELS]}<div className="text-xs text-muted">{e.transaction.description}</div></td>
                      <td className="font-mono text-xs">{e.transaction.reference}</td>
                      <td className="text-right tabular-nums whitespace-nowrap">{formatSigned(e.amount)}</td>
                    </tr>
                  ))}
                  {!history.length && <tr><td colSpan={4} className="text-muted">Aucun mouvement.</td></tr>}
                </tbody>
              </table>
            </div>
          </Section>

          <Section title="Investissements">
            <ul className="divide-y divide-line text-sm">
              {user.investments.map((i) => (
                <li key={i.id} className="flex justify-between gap-2 py-2"><span>{i.operation.title} <span className="text-xs text-muted">({i.status})</span></span><span className="tabular-nums">{formatMoney(i.amount)}</span></li>
              ))}
              {!user.investments.length && <li className="text-muted">Aucun investissement.</li>}
            </ul>
          </Section>

          <Section title="Dépôts">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th>Référence</th><th>Moyen</th><th>Réf. payeur</th><th className="text-right">Crédité</th><th>Statut</th></tr></thead>
                <tbody>
                  {user.depositRequests.map((d) => (
                    <tr key={d.id}>
                      <td className="whitespace-nowrap text-muted">{formatDateTime(d.createdAt)}</td>
                      <td className="font-mono text-xs">{d.reference}</td>
                      <td>{d.provider}</td>
                      <td className="font-mono text-xs">{d.payerReference}</td>
                      <td className="text-right tabular-nums">{formatMoney(d.amountCredited)}</td>
                      <td>
                        <Badge tone={depositTone(d.status)}>{DEPOSIT_STATUS_LABELS[d.status as keyof typeof DEPOSIT_STATUS_LABELS] ?? d.status}</Badge>
                        {d.rejectReason && <div className="mt-1 text-xs text-red-700">{d.rejectReason}</div>}
                      </td>
                    </tr>
                  ))}
                  {!user.depositRequests.length && <tr><td colSpan={6} className="text-muted">Aucun dépôt.</td></tr>}
                </tbody>
              </table>
            </div>
          </Section>

          <Section title="Retraits">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th>Référence</th><th>Bénéficiaire</th><th className="text-right">Montant</th><th>Statut</th></tr></thead>
                <tbody>
                  {user.withdrawalRequests.map((w) => (
                    <tr key={w.id}>
                      <td className="whitespace-nowrap text-muted">{formatDateTime(w.createdAt)}</td>
                      <td className="font-mono text-xs">{w.reference}</td>
                      <td>{w.beneficiaryName}<div className="text-xs text-muted">{w.provider} · {w.beneficiaryPhone}</div></td>
                      <td className="text-right tabular-nums">{formatMoney(w.amount)}</td>
                      <td>
                        <Badge tone={withdrawalTone(w.status)}>{WITHDRAWAL_STATUS_LABELS[w.status as keyof typeof WITHDRAWAL_STATUS_LABELS] ?? w.status}</Badge>
                        {w.rejectReason && <div className="mt-1 text-xs text-red-700">{w.rejectReason}</div>}
                        {w.payoutReference && <div className="mt-1 text-xs text-muted">Transfert {w.payoutReference}</div>}
                      </td>
                    </tr>
                  ))}
                  {!user.withdrawalRequests.length && <tr><td colSpan={5} className="text-muted">Aucun retrait.</td></tr>}
                </tbody>
              </table>
            </div>
          </Section>

          <Section title="Historique de connexion">
            <ul className="divide-y divide-line text-sm">
              {user.loginEvents.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{formatDateTime(l.createdAt)}{l.ip ? <span className="text-xs text-muted"> · {l.ip}</span> : null}</span>
                  <Badge tone={l.success ? "success" : "danger"}>{l.success ? "Connecté" : "Échec"}</Badge>
                </li>
              ))}
              {!user.loginEvents.length && <li className="text-muted">Aucun événement de connexion.</li>}
            </ul>
          </Section>
        </div>

        <aside className="space-y-6">
          {can(actor.role, "wallet.credit") && (
            <Section title="Créditer un dépôt reçu">
              <ActionForm action={creditDepositAction} submitLabel="Créditer" confirm="Confirmez-vous avoir vérifié la réception effective des fonds ?">
                <input type="hidden" name="userId" value={user.id} />
                <Field label="Montant reçu (FCFA)" name="amount" inputMode="numeric" required />
                <Field label="Référence de la transaction externe" name="externalReference" required hint="Une même référence ne peut être créditée qu'une fois." />
                <TextArea label="Motif / vérification effectuée" name="reason" rows={2} required />
                <p className="text-xs text-muted">Ne jamais créditer sur la seule base d&apos;une capture d&apos;écran : vérifiez la réception auprès de l&apos;opérateur.</p>
              </ActionForm>
            </Section>
          )}
          {canManage && (
            <Section title="Modifier le profil">
              <ActionForm action={updateProfileAction} submitLabel="Enregistrer">
                <input type="hidden" name="userId" value={user.id} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Prénom" name="firstName" defaultValue={user.firstName} required />
                  <Field label="Nom" name="lastName" defaultValue={user.lastName} required />
                </div>
                <Field label="E-mail" name="email" type="email" defaultValue={user.email} required />
                <Field label="Téléphone" name="phone" defaultValue={user.phone ?? ""} />
                <div>
                  <label className="label" htmlFor="countryCode">Pays</label>
                  <select id="countryCode" name="countryCode" defaultValue={user.countryCode} className="input">
                    {countries.map((c) => <option key={c.code} value={c.code}>{c.flag} {c.name}</option>)}
                  </select>
                </div>
                <Field label="Ville" name="city" defaultValue={user.city ?? ""} />
                <TextArea label="Motif" name="reason" rows={2} required />
              </ActionForm>
            </Section>
          )}
          {can(actor.role, "staff.manage") && user.id !== actor.id && (
            <Section title="Réinitialiser le mot de passe">
              <ActionForm action={resetPasswordAction} submitLabel="Générer un mot de passe temporaire" submitClass="btn-danger"
                confirm="Générer un nouveau mot de passe ? L'ancien ne fonctionnera plus et toutes les sessions de ce compte seront fermées.">
                <input type="hidden" name="userId" value={user.id} />
                <TextArea label="Motif" name="reason" rows={2} required />
              </ActionForm>
            </Section>
          )}
          {canManage && user.id !== actor.id && (
            <Section title="Changer le statut du compte">
              <p className="text-xs text-muted">
                Actif = accès normal. Suspendu = accès bloqué temporairement. Désactivé = accès bloqué durablement.
                La vérification de l&apos;adresse e-mail n&apos;intervient jamais dans cette décision. Chaque changement est journalisé
                avec son auteur, sa date et son motif ; suspendu et désactivé ferment toutes les sessions du compte.
              </p>
              <ActionForm action={userStatusAction} submitLabel="Appliquer le statut"
                submitClass={user.status === "ACTIVE" ? "btn-danger" : "btn-primary"}
                confirm="Changer le statut de ce compte ? Les sessions seront fermées s'il devient suspendu ou désactivé.">
                <input type="hidden" name="userId" value={user.id} />
                <div>
                  <label className="label" htmlFor="status">Nouveau statut</label>
                  <select id="status" name="status" defaultValue={user.status === "ACTIVE" ? "ACTIVE" : user.status} className="input">
                    <option value="ACTIVE">Actif</option>
                    <option value="SUSPENDED">Suspendu</option>
                    <option value="DISABLED">Désactivé</option>
                  </select>
                </div>
                <TextArea label="Motif (obligatoire)" name="reason" rows={2} required />
              </ActionForm>
            </Section>
          )}
          {can(actor.role, "roles.manage") && user.id !== actor.id && (
            <Section title="Rôle">
              <ActionForm action={userRoleAction} submitLabel="Modifier le rôle">
                <input type="hidden" name="userId" value={user.id} />
                <select name="role" defaultValue={user.role} className="input">
                  {/* AGENT n'est pas proposé ici : le compte agent se crée avec sa fiche depuis « Agents » (agents.manage). */}
                  {(["INVESTOR", "ADMIN", "FINANCE", "SUPER_ADMIN"] as const).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </select>
                <TextArea label="Motif" name="reason" rows={2} required />
              </ActionForm>
            </Section>
          )}
        </aside>
      </div>
    </>
  );
}
