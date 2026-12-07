import Link from "next/link";
import type { DepositStatus } from "@/lib/domain/enums";
import { prisma } from "@/lib/db";
import { requireActor } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { DEPOSIT_STATUS_LABELS } from "@/lib/domain/deposit";
import { formatDateTime } from "@/lib/labels";
import { formatMoney } from "@/lib/money";
import { expireStaleDeposits } from "@/lib/services/deposits";
import { getSetting } from "@/lib/services/settings";
import { PROOF_BUCKET, signedUrl } from "@/lib/storage";
import { adminValidateDepositAction, financeConfirmDepositAction, financeDepositAction } from "@/app/actions/deposits";
import { ActionForm } from "@/components/action-form";
import { Badge, Empty, Notice, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dépôts" };

const FILTERS: Record<string, { label: string; statuses: DepositStatus[] }> = {
  "a-valider": { label: "À valider", statuses: ["CONFIRMED_BY_AGENT", "DISPUTED"] },
  attente: { label: "Chez l'agent", statuses: ["AWAITING_AGENT"] },
  credites: { label: "Crédités", statuses: ["CREDITED"] },
  clos: { label: "Rejetés / expirés / annulés", statuses: ["REJECTED", "EXPIRED", "CANCELLED"] },
};
const localMoney = (n: bigint, cur: string) => formatMoney(n, cur === "XOF" || cur === "XAF" ? "FCFA" : cur);

const RESULTS: Record<string, string> = {
  validate: "Dépôt validé et crédité — le portefeuille a été approvisionné une seule fois (crédit protégé contre les doublons).",
  credite: "Dépôt en ligne confirmé et crédité — le portefeuille a été approvisionné une seule fois (crédit protégé contre les doublons).",
  confirme: "Dépôt en ligne confirmé — le montant dépasse le seuil : une validation financière supplémentaire est requise.",
  reject: "Dépôt rejeté — le motif a été enregistré et communiqué à l'investisseur.",
  dispute: "Demande d'informations complémentaires envoyée à l'investisseur.",
};

export default async function Deposits({ searchParams }: { searchParams: Promise<{ filtre?: string; resultat?: string; q?: string; provider?: string; min?: string; du?: string; au?: string }> }) {
  const actor = await requireActor("backoffice.access");
  const sp = await searchParams;
  const filtre = sp.filtre && FILTERS[sp.filtre] ? sp.filtre : "a-valider";
  const q = sp.q?.trim();
  const provider = sp.provider?.trim();
  const min = sp.min?.trim();
  const du = sp.du?.trim();
  const au = sp.au?.trim();
  await expireStaleDeposits();

  const where = {
    status: { in: FILTERS[filtre].statuses },
    ...(provider ? { provider: { contains: provider } } : {}),
    ...(min && /^\d{1,15}$/.test(min.replace(/[\s ]/g, "")) ? { amountCredited: { gte: BigInt(min.replace(/[\s ]/g, "")) } } : {}),
    ...(du || au
      ? {
          createdAt: {
            ...(du ? { gte: new Date(`${du}T00:00:00.000Z`) } : {}),
            ...(au ? { lte: new Date(`${au}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
    ...(q
      ? {
          OR: [
            { user: { OR: [{ email: { contains: q } }, { firstName: { contains: q } }, { lastName: { contains: q } }] } },
            { reference: { contains: q.toUpperCase() } },
            { payerReference: { contains: q.toUpperCase() } },
          ],
        }
      : {}),
  };
  const [deposits, threshold, staff] = await Promise.all([
    prisma.depositRequest.findMany({ where, include: { user: true, agent: true }, orderBy: { createdAt: "desc" }, take: 100 }),
    getSetting("DEPOSIT_REVIEW_THRESHOLD"),
    prisma.user.findMany({ where: { role: { in: ["ADMIN", "FINANCE", "SUPER_ADMIN", "AGENT"] } }, select: { id: true, firstName: true, lastName: true } }),
  ]);
  const nom = (id: string | null) => {
    if (!id) return null;
    const p = staff.find((s) => s.id === id);
    return p ? `${p.firstName} ${p.lastName}` : null;
  };
  const proofs = new Map<string, string | null>();
  for (const d of deposits) if (d.proofPath) proofs.set(d.id, await signedUrl(PROOF_BUCKET, d.proofPath));
  const review = can(actor.role, "deposits.review");
  const canValidate = can(actor.role, "deposits.validate");

  return (
    <>
      <PageHeader title="Dépôts" subtitle={`Tous les dépôts, tous agents et tous moyens. Au-delà de ${formatMoney(BigInt(threshold))}, un dépôt confirmé par l'agent doit être validé ici avant crédit.`} />
      {sp.resultat && RESULTS[sp.resultat] && <div className="mb-4"><Notice tone="success">{RESULTS[sp.resultat]}</Notice></div>}

      <nav className="mb-3 flex gap-2 overflow-x-auto">
        {Object.entries(FILTERS).map(([k, f]) => (
          <Link key={k} href={`/admin/depots?filtre=${k}`} aria-current={filtre === k ? "true" : undefined}
            className={`whitespace-nowrap rounded-full px-3 py-1.5 text-sm ring-1 ring-inset ${filtre === k ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}>{f.label}</Link>
        ))}
      </nav>

      <form className="card mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <input type="hidden" name="filtre" value={filtre} />
        <label className="text-xs font-semibold uppercase tracking-wide text-muted sm:col-span-2">
          Investisseur ou référence
          <input name="q" defaultValue={q ?? ""} placeholder="Nom, e-mail, DEP-…, réf. payeur" className="input mt-1" />
        </label>
        <label className="text-xs font-semibold uppercase tracking-wide text-muted">
          Moyen de paiement
          <input name="provider" defaultValue={provider ?? ""} placeholder="Flooz, T-Money…" className="input mt-1" />
        </label>
        <label className="text-xs font-semibold uppercase tracking-wide text-muted">
          Montant crédité ≥
          <input name="min" defaultValue={min ?? ""} inputMode="numeric" placeholder="100000" className="input mt-1" />
        </label>
        <label className="text-xs font-semibold uppercase tracking-wide text-muted">
          Du
          <input name="du" type="date" defaultValue={du ?? ""} className="input mt-1" />
        </label>
        <label className="text-xs font-semibold uppercase tracking-wide text-muted">
          Au
          <input name="au" type="date" defaultValue={au ?? ""} className="input mt-1" />
        </label>
        <div className="sm:col-span-2 lg:col-span-6"><button className="btn-ghost">Appliquer les filtres</button></div>
      </form>

      {deposits.length ? (
        <div className="space-y-3">
          {deposits.map((d) => (
            <article key={d.id} className="card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">{d.reference}</span>
                    <Badge tone={d.status === "CREDITED" ? "success" : d.status === "DISPUTED" || d.status === "REJECTED" ? "danger" : "warning"}>{DEPOSIT_STATUS_LABELS[d.status as keyof typeof DEPOSIT_STATUS_LABELS]}</Badge>
                  </div>
                  <div className="mt-1">
                    <strong>{d.user.firstName} {d.user.lastName}</strong>
                    <Link href={`/admin/utilisateurs/${d.userId}`} className="ml-1 text-xs text-accent hover:underline">voir le compte</Link>
                    {" "}→ <Link href={`/admin/agents/${d.agentId}`} className="text-accent hover:underline">{d.agent.displayName}</Link>
                  </div>
                  <div className="text-xs text-muted">
                    {d.provider} · réf. payeur <span className="font-mono">{d.payerReference}</span>{d.agentReference ? <> · réf. agent <span className="font-mono">{d.agentReference}</span></> : null}
                    {" "}· déclaré {formatDateTime(d.createdAt)}{d.confirmedAt ? ` · confirmé ${formatDateTime(d.confirmedAt)}${nom(d.confirmedById) ? ` par ${nom(d.confirmedById)}` : ""}` : ""}
                    {d.creditedAt ? ` · crédité ${formatDateTime(d.creditedAt)}${nom(d.creditedById) ? ` par ${nom(d.creditedById)}` : ""}` : ""}
                  </div>
                  {/* Historique des décisions : note financière, motif de rejet ou demande d'informations. */}
                  {(d.agentNote || d.reviewNote || d.rejectReason) && <div className="mt-1 text-xs">{d.rejectReason ?? d.reviewNote ?? d.agentNote}</div>}
                  {proofs.get(d.id) && <a href={proofs.get(d.id)!} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-semibold text-accent">Voir la capture</a>}
                </div>
                <div className="text-right text-sm">
                  <div className="tabular-nums">{localMoney(d.amountLocal, d.currency)} − {localMoney(d.feeLocal, d.currency)} de frais</div>
                  {d.currency !== "XOF" && <div className="text-xs text-muted">taux {d.rate.toString()} ({d.rateSource})</div>}
                  <div className="text-lg font-bold tabular-nums text-ink">{formatMoney(d.amountCredited)}</div>
                </div>
              </div>
              {review && ["CONFIRMED_BY_AGENT", "DISPUTED", "AWAITING_AGENT"].includes(d.status) && (
                <ActionForm action={financeDepositAction} className="mt-3 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="depositId" value={d.id} />
                  <input type="hidden" name="filtre" value={filtre} />
                  <input name="note" className="input max-w-sm py-1.5" placeholder="Note / motif (obligatoire pour rejeter ou demander des informations)" />
                  {d.status !== "AWAITING_AGENT" && d.confirmedAt && <button name="decision" value="VALIDATE" className="btn-accent px-3 py-1.5">Valider et créditer</button>}
                  {d.status !== "DISPUTED" && <button name="decision" value="DISPUTE" className="btn-ghost px-3 py-1.5">Demander des informations</button>}
                  <button name="decision" value="REJECT" className="btn-danger px-3 py-1.5">Rejeter</button>
                </ActionForm>
              )}
              {review && d.status === "AWAITING_AGENT" && d.agent.online && (
                <ActionForm action={financeConfirmDepositAction} className="mt-3 flex flex-wrap items-end gap-2 border-t border-line/70 pt-3">
                  <input type="hidden" name="depositId" value={d.id} />
                  <input type="hidden" name="filtre" value={filtre} />
                  <input name="agentReference" required className="input max-w-sm py-1.5" placeholder="Référence de la commande Chariow vérifiée sur le tableau de bord" />
                  <input name="note" className="input max-w-xs py-1.5" placeholder="Note (facultatif)" />
                  <button className="btn-accent px-3 py-1.5">Confirmer la réception (paiement en ligne)</button>
                </ActionForm>
              )}
              {/* Contournement §9 : un admin ou super-admin peut créditer sans attendre l'agent,
                  après vérification de la réception hors plateforme. Affiché pour les dépôts
                  encore chez l'agent (AWAITING_AGENT), ainsi que pour CONFIRMED_BY_AGENT / DISPUTED
                  lorsque l'acteur n'a pas la permission deposits.review (sinon le bouton
                  « Valider et créditer » ci-dessus suffit et on évite un doublon). */}
              {canValidate && ["AWAITING_AGENT", "CONFIRMED_BY_AGENT", "DISPUTED"].includes(d.status) && (d.status === "AWAITING_AGENT" || !review) && (
                <ActionForm action={adminValidateDepositAction} className="mt-3 flex flex-wrap items-end gap-2 border-t border-line/70 pt-3">
                  <input type="hidden" name="depositId" value={d.id} />
                  <input type="hidden" name="filtre" value={filtre} />
                  <input name="note" required className="input max-w-sm py-1.5" placeholder="Note de vérification (réception confirmée hors agent) — obligatoire" />
                  <button className="btn-accent px-3 py-1.5">Valider sans l&apos;agent</button>
                </ActionForm>
              )}
            </article>
          ))}
        </div>
      ) : (
        <Empty>Aucun dépôt dans cette catégorie.</Empty>
      )}
    </>
  );
}
