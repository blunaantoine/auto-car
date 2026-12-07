import type { DepositStatus } from "@/lib/domain/enums";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/session";
import { DEPOSIT_STATUS_LABELS } from "@/lib/domain/deposit";
import { formatDateTime } from "@/lib/labels";
import { formatMoney } from "@/lib/money";
import { currentRate } from "@/lib/services/agents";
import { expireStaleDeposits } from "@/lib/services/deposits";
import { getSetting } from "@/lib/services/settings";
import { storageConfigured } from "@/lib/storage";
import { cancelDepositAction } from "@/app/actions/deposits";
import { ActionForm } from "@/components/action-form";
import { DepositWizard, type WizardMethod } from "@/components/deposit-wizard";
import { StepperTermine } from "@/components/stepper";
import { Badge, Notice, PageHeader, Section } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Effectuer un dépôt" };

const localMoney = (n: bigint, cur: string) => formatMoney(n, cur === "XOF" || cur === "XAF" ? "FCFA" : cur);
const tone = (s: string) => (s === "CREDITED" ? "success" : s === "REJECTED" || s === "DISPUTED" ? "danger" : s === "EXPIRED" || s === "CANCELLED" ? "neutral" : "warning");

export default async function DepositPage({ searchParams }: { searchParams: Promise<{ declare?: string; ref?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  await expireStaleDeposits();

  // Tous les moyens de paiement réellement disponibles : agents actifs qui
  // acceptent les dépôts, moyens actifs, avec le taux courant de chaque devise.
  const [agents, mine, minCredited] = await Promise.all([
    prisma.agent.findMany({
      where: { status: "ACTIVE", canDeposit: true, paymentMethods: { some: { active: true } } },
      include: { country: true, paymentMethods: { where: { active: true }, orderBy: { provider: "asc" } } },
      orderBy: [{ city: "asc" }, { displayName: "asc" }],
    }),
    prisma.depositRequest.findMany({ where: { userId: user.id }, include: { agent: true }, orderBy: { createdAt: "desc" }, take: 20 }),
    getSetting("MIN_DEPOSIT"),
  ]);

  const taux = new Map<string, { rate: string; source: string }>();
  for (const a of agents) {
    for (const m of a.paymentMethods) {
      if (!taux.has(m.currency)) {
        const r = await currentRate(m.currency);
        if (r) taux.set(m.currency, r);
      }
    }
  }
  const methods: WizardMethod[] = agents.flatMap((a) =>
    a.paymentMethods
      .filter((m) => taux.has(m.currency))
      .map((m) => ({
        id: m.id,
        provider: m.provider,
        currency: m.currency,
        minAmount: m.minAmount.toString(),
        maxAmount: m.maxAmount?.toString() ?? null,
        feeFixed: m.feeFixed.toString(),
        feeBps: m.feeBps,
        delay: m.delay,
        rate: taux.get(m.currency)!.rate,
        rateSource: taux.get(m.currency)!.source,
        accountName: m.accountName,
        accountNumber: m.accountNumber,
        agentName: a.displayName,
        agentCity: a.city,
        agentZone: a.zone,
        instructions: a.instructions,
        url: m.url ?? null,
        countryCode: a.countryCode,
        countryFlag: a.country.flag,
        countryName: a.country.name,
      })),
  );

  const confirme = sp.declare === "1";
  const ref = sp.ref ?? "";

  return (
    <>
      <PageHeader title="Effectuer un dépôt" subtitle="Parcours guidé en 4 étapes — paiement en ligne via Chariow ou agent local : crédit du portefeuille après vérification des fonds." />

      {confirme && (
        <div className="mb-8 rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
          <StepperTermine />
          <h2 className="text-lg font-bold text-emerald-900">Déclaration enregistrée — merci&nbsp;!</h2>
          {ref && (
            <p className="mt-2 text-sm text-emerald-900">
              Référence unique de votre demande : <span className="font-mono font-bold">{ref}</span> — conservez-la pour tout échange avec l&apos;assistance.
            </p>
          )}
          <ul className="mt-3 list-inside list-disc space-y-1 text-sm text-emerald-900">
            <li>Votre demande a le statut <strong>« En attente de vérification »</strong> : vous la voyez dans votre historique ci-dessous.</li>
            <li>Le paiement est vérifié — par l&apos;agent local, ou par notre équipe pour un paiement en ligne Chariow — avant le crédit.</li>
            <li>Votre portefeuille est crédité après cette vérification — vous recevez une notification à chaque étape.</li>
            <li>Une capture d&apos;écran seule ne suffit jamais : la vérification est obligatoire.</li>
          </ul>
        </div>
      )}

      {/* L'assistant est rendu même après confirmation (confirmer=true) : il ne
          s'affiche pas mais son effet nettoie le brouillon local — sinon une
          saisie déjà soumise serait restaurée et pourrait être renvoyée deux fois.
          Même structure que la page retrait. */}
      <Section title="Nouveau dépôt">
        {methods.length ? (
          <DepositWizard
            methods={methods}
            minCredited={minCredited}
            proofEnabled={storageConfigured()}
            userRef={`IG-${user.id.slice(-8).toUpperCase()}`}
            userCountryCode={user.countryCode}
            confirmer={confirme}
          />
        ) : confirme ? null : (
          <Notice tone="warning">
            Aucun moyen de paiement n&apos;est disponible pour l&apos;instant (aucun agent actif avec un taux de change défini).
            Contactez l&apos;assistance — votre référence de dépôt est <span className="font-mono font-semibold">IG-{user.id.slice(-8).toUpperCase()}</span>.
          </Notice>
        )}
      </Section>

      <div className="mt-8">
        <Section title="Mes dépôts">
          {mine.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th>Référence</th><th>Agent</th><th className="text-right">Envoyé</th><th className="text-right">Crédité</th><th>Statut</th><th></th></tr></thead>
                <tbody>
                  {mine.map((d) => (
                    <tr key={d.id}>
                      <td className="whitespace-nowrap text-muted">{formatDateTime(d.createdAt)}</td>
                      <td className="font-mono text-xs">{d.reference}<div className="text-muted">{d.provider} · {d.payerReference}</div></td>
                      <td>{d.agent.displayName}</td>
                      <td className="text-right tabular-nums whitespace-nowrap">{localMoney(d.amountLocal, d.currency)}</td>
                      <td className="text-right tabular-nums whitespace-nowrap">{formatMoney(d.amountCredited)}</td>
                      <td>
                        <Badge tone={tone(d.status as DepositStatus)}>{DEPOSIT_STATUS_LABELS[d.status as keyof typeof DEPOSIT_STATUS_LABELS]}</Badge>
                        {d.rejectReason && <div className="mt-1 text-xs text-red-700">{d.rejectReason}</div>}
                      </td>
                      <td>
                        {d.status === "AWAITING_AGENT" && (
                          <ActionForm action={cancelDepositAction} submitLabel="Annuler" submitClass="btn-ghost px-2 py-1 text-xs" confirm="Annuler cette déclaration ?">
                            <input type="hidden" name="depositId" value={d.id} />
                          </ActionForm>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted">Aucun dépôt pour l&apos;instant — votre première déclaration apparaîtra ici avec sa référence unique.</p>
          )}
        </Section>
      </div>

      <p className="mt-6 text-xs text-muted">
        Besoin d&apos;aide&nbsp;? <Link href="/comment-ca-marche" className="text-accent hover:underline">Comment ça marche</Link> ·
        en cas de problème de vérification, contactez l&apos;assistance avec votre référence DEP-….
      </p>
    </>
  );
}
