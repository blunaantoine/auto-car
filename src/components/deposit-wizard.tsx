"use client";

// Parcours de dépôt en plusieurs étapes (cahier des charges partie 5) :
//   1. Montant → 2. Moyen de paiement → 3. Informations de paiement → 4. Récapitulatif
//   puis, après validation serveur, l'écran « Confirmation » (étape 5, rendu par la page).
//
// Les saisies sont conservées entre les étapes et restaurées depuis un brouillon
// local (localStorage) si l'utilisateur recharge la page ou revient plus tard.
// En cas d'erreur (validation ou réseau), rien n'est réinitialisé : l'utilisateur
// corrige et renvoie. La transaction n'est créée qu'à la confirmation finale.

import { useActionState, useEffect, useMemo, useState } from "react";
import { submitDepositAction } from "@/app/actions/deposits";
import { quoteDeposit } from "@/lib/domain/deposit";
import { ChariowWidget } from "./chariow-widget";
import { Stepper } from "./stepper";

const fmt = (n: bigint, cur: string) =>
  `${n.toLocaleString("fr-FR")} ${cur === "XOF" || cur === "XAF" ? "FCFA" : cur}`;

export interface WizardMethod {
  id: string;
  provider: string;
  currency: string;
  minAmount: string;
  maxAmount: string | null;
  feeFixed: string;
  feeBps: number;
  delay: string | null;
  rate: string;
  rateSource: string;
  accountName: string;
  accountNumber: string;
  agentName: string;
  agentCity: string;
  agentZone: string | null;
  instructions: string | null;
  url: string | null; // paiement en ligne (Chariow) : page de paiement du partenaire — null pour un transfert local
  countryCode: string;
  countryFlag: string;
  countryName: string;
}

const CLE_BROUILLON = "interglobe:parcours-depot:v1";
const MONTANTS_SUGGERES = [5_000, 10_000, 25_000, 50_000, 100_000, 250_000];

type Brouillon = {
  step: number;
  amount: string;
  methodId: string;
  payerReference: string;
  payerAccount: string;
  paid: boolean;
  countryCode: string;
};

const mBigInt = (s: string) => BigInt(s);

export function DepositWizard(props: {
  methods: WizardMethod[];
  minCredited: string;
  proofEnabled: boolean;
  userRef: string;
  userCountryCode: string;
  confirmer?: boolean; // true quand l'écran de confirmation est déjà affiché par la page
}) {
  const [state, formAction] = useActionState(submitDepositAction, null);
  const [step, setStep] = useState(0);
  const [amount, setAmount] = useState("");
  const [methodId, setMethodId] = useState("");
  const [payerReference, setPayerReference] = useState("");
  const [payerAccount, setPayerAccount] = useState("");
  const [paid, setPaid] = useState(false);
  const [proof, setProof] = useState<File | null>(null);
  // Pays initial : pays de résidence de l'utilisateur s'il y a des agents, sinon
  // premier pays réellement disponible — jamais une page bloquée sans choix.
  const [countryCode, setCountryCode] = useState(
    props.methods.some((m) => m.countryCode === props.userCountryCode)
      ? props.userCountryCode
      : (props.methods[0]?.countryCode ?? ""),
  );
  const [restaure, setRestaure] = useState(false);

  const pays = useMemo(() => {
    const seen = new Map<string, { code: string; flag: string; name: string }>();
    for (const m of props.methods) if (!seen.has(m.countryCode)) seen.set(m.countryCode, { code: m.countryCode, flag: m.countryFlag, name: m.countryName });
    return [...seen.values()];
  }, [props.methods]);

  const method = useMemo(() => props.methods.find((m) => m.id === methodId) ?? null, [props.methods, methodId]);

  // Restauration du brouillon local (sauf après un dépôt confirmé : le parcours repart à zéro).
  useEffect(() => {
    if (props.confirmer) {
      try { localStorage.removeItem(CLE_BROUILLON); } catch { /* stockage indisponible */ }
      return;
    }
    try {
      const brut = localStorage.getItem(CLE_BROUILLON);
      if (!brut) return;
      const b = JSON.parse(brut) as Partial<Brouillon>;
      if (typeof b.amount === "string") setAmount(b.amount);
      if (typeof b.methodId === "string") setMethodId(b.methodId);
      if (typeof b.payerReference === "string") setPayerReference(b.payerReference);
      if (typeof b.payerAccount === "string") setPayerAccount(b.payerAccount);
      if (typeof b.paid === "boolean") setPaid(b.paid);
      // Le pays du brouillon n'est appliqué que s'il dispose encore de moyens de paiement
      // (un agent a pu être désactivé depuis la dernière visite).
      if (typeof b.countryCode === "string" && props.methods.some((m) => m.countryCode === b.countryCode)) setCountryCode(b.countryCode);
      if (typeof b.step === "number" && b.step >= 0 && b.step <= 3) setStep(b.step);
      setRestaure(true);
    } catch {
      /* brouillon illisible : ignoré */
    }
  }, [props.confirmer]);

  // Sauvegarde du brouillon à chaque modification (hors fichier : technology limit).
  useEffect(() => {
    if (props.confirmer) return;
    try {
      localStorage.setItem(CLE_BROUILLON, JSON.stringify({ step, amount, methodId, payerReference, payerAccount, paid, countryCode } satisfies Brouillon));
    } catch {
      /* quota dépassé : la saisie reste dans le formulaire */
    }
  }, [step, amount, methodId, payerReference, payerAccount, paid, countryCode, props.confirmer]);

  const amountValue = useMemo(() => {
    const c = amount.normalize("NFKC").replace(/[\s\u00A0\u202F'’]/g, "");
    return /^\d{1,15}$/.test(c) && BigInt(c) > 0n ? BigInt(c) : null;
  }, [amount]);

  const methodsPays = useMemo(
    () =>
      props.methods
        .filter((m) => m.countryCode === countryCode)
        // Le paiement en ligne (Chariow) d'abord : c'est le moyen par défaut hors Togo.
        .sort((a, b) => (b.url ? 1 : 0) - (a.url ? 1 : 0)),
    [props.methods, countryCode],
  );

  // Préselection du moyen par défaut : le paiement en ligne (Chariow) hors Togo.
  // Le Togo garde le choix libre entre ses agents locaux ; un brouillon restauré
  // (methodId encore valide) n'est jamais écrasé.
  useEffect(() => {
    if (props.confirmer) return;
    const liste = props.methods.filter((m) => m.countryCode === countryCode);
    if (!liste.length || liste.some((m) => m.id === methodId)) return;
    const enLigne = liste.find((m) => m.url);
    if (enLigne) setMethodId(enLigne.id);
  }, [countryCode, methodId, props.methods, props.confirmer]);

  const quote = useMemo(
    () => (method && amountValue ? quoteDeposit(amountValue, mBigInt(method.feeFixed), method.feeBps, method.rate) : null),
    [method, amountValue],
  );

  const erreurMontant =
    amountValue === null && amount !== "" ? "Saisissez un montant entier (par exemple 25000)." :
    quote && quote.amountCredited < mBigInt(props.minCredited) ? `Après frais et conversion, le dépôt minimum est de ${fmt(mBigInt(props.minCredited), "XOF")}.` :
    null;

  const peutContinuer = [
    amountValue !== null && !erreurMontant,
    methodId !== "" && amountValue !== null && (!method || (amountValue >= mBigInt(method.minAmount) && (!method.maxAmount || amountValue <= mBigInt(method.maxAmount)))),
    payerReference.trim().length >= 4 && paid,
    true,
  ];

  const suivant = () => setStep((s) => Math.min(3, s + 1));
  const precedent = () => setStep((s) => Math.max(0, s - 1));

  if (props.confirmer) return null;

  return (
    <div>
      <Stepper courant={step} />
      {restaure && (
        <p className="mb-4 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
          Vos saisies précédentes ont été restaurées automatiquement — vous reprenez exactement où vous en étiez.
        </p>
      )}

      {/* Étape 1 — Montant */}
      {step === 0 && (
        <section className="space-y-4" aria-label="Étape 1 : montant">
          <h2 className="text-lg font-semibold text-ink">1 · Combien souhaitez-vous déposer&nbsp;?</h2>
          <div>
            <label htmlFor="dep-amount" className="label">Montant à envoyer</label>
            <input
              id="dep-amount"
              inputMode="numeric"
              autoComplete="off"
              className="input text-xl"
              placeholder="Ex. 50 000"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            {erreurMontant && <p role="alert" className="mt-1 text-sm text-red-700">{erreurMontant}</p>}
            <p className="mt-2 text-xs text-muted">
              Minimum crédité sur votre portefeuille : {fmt(mBigInt(props.minCredited), "XOF")}. Les frais éventuels dépendent du moyen
              de paiement choisi à l&apos;étape suivante : ils seront affichés avant confirmation.
            </p>
          </div>
          {(method?.currency === "XOF" || method?.currency === "XAF" || countryCode === "" || props.methods.every((m) => m.currency === "XOF" || m.currency === "XAF")) && (
            <div className="flex flex-wrap gap-2">
              {MONTANTS_SUGGERES.map((v) => (
                <button key={v} type="button" onClick={() => setAmount(v.toString())}
                  className={`rounded-full px-3 py-1.5 text-sm ring-1 ring-inset ${amountValue === BigInt(v) ? "bg-accent text-white ring-accent" : "bg-white ring-line hover:bg-paper"}`}>
                  {v.toLocaleString("fr-FR")}
                </button>
              ))}
            </div>
          )}
          <div className="flex justify-end">
            <button type="button" className="btn-accent" onClick={suivant} disabled={amountValue === null || erreurMontant !== null}>
              Continuer
            </button>
          </div>
        </section>
      )}

      {/* Étape 2 — Moyen de paiement */}
      {step === 1 && (
        <section className="space-y-4" aria-label="Étape 2 : moyen de paiement">
          <h2 className="text-lg font-semibold text-ink">2 · Choisissez votre moyen de paiement</h2>
          {pays.length >= 1 && (
            <div className="flex flex-wrap gap-2" aria-label="Choix du pays">
              {pays.map((p) => (
                <button key={p.code} type="button" onClick={() => setCountryCode(p.code)}
                  className={`rounded-full px-3 py-1.5 text-sm ring-1 ring-inset ${countryCode === p.code ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}>
                  {p.flag} {p.name}
                </button>
              ))}
            </div>
          )}
          {methodsPays.length ? (
            <ul className="grid gap-3 sm:grid-cols-2">
              {methodsPays.map((m) => {
                const tropBas = amountValue !== null && amountValue < mBigInt(m.minAmount);
                const tropHaut = amountValue !== null && !!m.maxAmount && amountValue > mBigInt(m.maxAmount);
                const indisponible = tropBas || tropHaut;
                const q = amountValue ? quoteDeposit(amountValue, mBigInt(m.feeFixed), m.feeBps, m.rate) : null;
                return (
                  <li key={m.id}>
                    <button type="button" disabled={indisponible} onClick={() => setMethodId(m.id)}
                      className={`w-full rounded-xl border p-4 text-left transition ${methodId === m.id ? "border-accent bg-accent-soft ring-2 ring-accent" : indisponible ? "border-line bg-paper opacity-60" : "border-line bg-white hover:border-accent/50"}`}>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-ink">{m.provider}</span>
                        <span className="text-xs text-muted">{m.currency === "XOF" || m.currency === "XAF" ? "FCFA" : m.currency}</span>
                      </div>
                      <div className="mt-1 text-xs text-muted">
                        {m.url ? "En ligne · carte bancaire ou mobile money" : <>{m.agentName} · {m.agentCity}{m.delay ? ` · ${m.delay}` : ""}</>}
                      </div>
                      <div className="mt-2 text-sm">
                        {q
                          ? <>Frais : {fmt(q.feeLocal, m.currency === "XOF" || m.currency === "XAF" ? "FCFA" : m.currency)} · crédité : <strong>{fmt(q.amountCredited, "XOF")}</strong></>
                          : <>Minimum : {fmt(mBigInt(m.minAmount), m.currency)}{m.maxAmount ? ` · maximum : ${fmt(mBigInt(m.maxAmount), m.currency)}` : ""}{m.feeBps || mBigInt(m.feeFixed) > 0n ? " · frais applicables" : " · sans frais"}</>}
                      </div>
                      {tropBas && <div className="mt-1 text-xs text-red-700">Montant trop bas pour ce moyen (minimum {fmt(mBigInt(m.minAmount), m.currency)}).</div>}
                      {tropHaut && <div className="mt-1 text-xs text-red-700">Montant trop élevé pour ce moyen (maximum {fmt(mBigInt(m.maxAmount!), m.currency)}).</div>}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed border-line bg-white/70 px-6 py-10 text-center text-sm text-muted">
              Aucun agent n&apos;est encore disponible dans ce pays. Choisissez un autre pays ou contactez l&apos;assistance.
            </p>
          )}
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className="btn-ghost" onClick={precedent}>Retour</button>
            <button type="button" className="btn-accent" onClick={suivant} disabled={!methodId}>Continuer</button>
          </div>
        </section>
      )}

      {/* Étape 3 — Informations et instructions de paiement */}
      {step === 2 && method && (
        <section className="space-y-4" aria-label="Étape 3 : informations de paiement">
          <h2 className="text-lg font-semibold text-ink">3 · {method.url ? "Payez en ligne puis déclarez votre commande" : "Effectuez le transfert puis déclarez-le"}</h2>
          {method.url ? (
            <div className="rounded-xl bg-paper p-4 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold text-ink">Paiement en ligne sécurisé via Chariow</span>
                <span className="text-xs text-muted">{method.currency === "XOF" || method.currency === "XAF" ? "FCFA" : method.currency}</span>
              </div>
              <p className="mt-1 text-muted">
                Cliquez sur le bouton ci-dessous : le paiement (carte bancaire ou mobile money) s&apos;effectue sur la page sécurisée de notre
                partenaire Chariow. Revenez ensuite ici pour déclarer votre commande.
              </p>
              <div className="mt-3"><ChariowWidget /></div>
              <p className="mt-3 rounded-lg bg-white px-3 py-2 text-xs text-muted">
                Montant à payer : <strong className="tabular-nums">{fmt(amountValue!, method.currency)}</strong> — saisissez-le sur la page de
                paiement si elle le demande.
              </p>
            </div>
          ) : (
            <div className="rounded-xl bg-paper p-4 text-sm">
              <dl className="divide-y divide-line/70">
                <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Opérateur</dt><dd className="font-medium">{method.provider}</dd></div>
                <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Bénéficiaire</dt><dd className="font-medium">{method.accountName}</dd></div>
                <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Numéro / identifiant</dt><dd className="font-mono font-medium">{method.accountNumber}</dd></div>
                <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Montant à envoyer</dt><dd className="font-bold tabular-nums">{fmt(amountValue!, method.currency)}</dd></div>
                {method.delay && <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Délai indicatif</dt><dd>{method.delay}</dd></div>}
              </dl>
              {method.instructions && <p className="mt-2 rounded-lg bg-white px-3 py-2 text-xs text-muted">{method.instructions}</p>}
            </div>
          )}
          {!method.url && (
            <p className="text-sm text-muted">
              Indiquez la référence <span className="font-mono font-semibold text-ink">{props.userRef}</span> dans le motif du transfert si
              votre opérateur le permet. Votre référence personnelle est la même pour tous vos dépôts.
            </p>
          )}
          <div>
            <label htmlFor="dep-ref" className="label">{method.url ? "Référence de votre commande Chariow (reçue après paiement)" : "Référence de la transaction (donnée par l'opérateur)"}</label>
            <input id="dep-ref" className="input" value={payerReference} onChange={(e) => setPayerReference(e.target.value)}
              placeholder={method.url ? "Ex. CMD-251207-A123" : "Ex. MP251125.1432.A12345"} minLength={4} required />
            {payerReference.trim().length > 0 && payerReference.trim().length < 4 && <p className="mt-1 text-sm text-red-700">La référence doit compter au moins 4 caractères.</p>}
          </div>
          <div>
            <label htmlFor="dep-compte" className="label">Numéro ou compte depuis lequel vous avez payé (facultatif)</label>
            <input id="dep-compte" className="input" value={payerAccount} onChange={(e) => setPayerAccount(e.target.value)} />
          </div>
          {props.proofEnabled && (
            <div>
              <label htmlFor="dep-proof" className="label">Capture du paiement (facultatif)</label>
              <input id="dep-proof" type="file" accept="image/jpeg,image/png,image/webp" className="block w-full text-sm"
                onChange={(e) => setProof(e.target.files?.[0] ?? null)} />
              <p className="mt-1 text-xs text-muted">JPEG, PNG ou WebP, 4 Mo maximum. Une capture seule ne suffit jamais : le paiement est vérifié avant crédit.</p>
              {proof && <p className="mt-1 text-xs text-muted">Fichier sélectionné : {proof.name} — il sera envoyé avec la déclaration.</p>}
            </div>
          )}
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" className="mt-1 h-4 w-4" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
            <span>{method.url
              ? "J'ai effectué le paiement en ligne via Chariow. Je comprends que mon portefeuille sera crédité seulement après vérification par notre équipe."
              : "J'ai effectué le transfert vers les coordonnées ci-dessus. Je comprends que mon portefeuille sera crédité seulement après vérification."}</span>
          </label>
          {state?.error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {state.error} — vos saisies sont conservées, corrigez puis renvoyez.
            </p>
          )}
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className="btn-ghost" onClick={precedent}>Retour</button>
            <button type="button" className="btn-accent" onClick={suivant} disabled={payerReference.trim().length < 4 || !paid}>Continuer</button>
          </div>
        </section>
      )}

      {/* Étape 4 — Récapitulatif */}
      {step === 3 && method && quote && (
        <section className="space-y-4" aria-label="Étape 4 : récapitulatif">
          <h2 className="text-lg font-semibold text-ink">4 · Vérifiez avant de confirmer</h2>
          <dl className="divide-y divide-line/70 rounded-xl bg-paper p-4 text-sm">
            <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Montant envoyé</dt><dd className="tabular-nums font-medium">{fmt(quote.amountLocal, method.currency === "XOF" || method.currency === "XAF" ? "FCFA" : method.currency)}</dd></div>
            <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Frais</dt><dd className="tabular-nums">− {fmt(quote.feeLocal, method.currency === "XOF" || method.currency === "XAF" ? "FCFA" : method.currency)}</dd></div>
            {method.currency !== "XOF" && method.currency !== "XAF" && (
              <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Taux appliqué (figé à l&apos;envoi)</dt><dd className="tabular-nums">1 {method.currency} = {method.rate} FCFA <span className="text-xs text-muted">({method.rateSource})</span></dd></div>
            )}
            <div className="flex justify-between gap-4 py-2 text-base"><dt className="font-semibold">Crédité après vérification</dt><dd className="font-bold tabular-nums text-ink">{fmt(quote.amountCredited, "XOF")}</dd></div>
            <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Moyen de paiement</dt><dd className="font-medium">{method.url ? method.provider : `${method.provider} — ${method.agentName} (${method.agentCity})`}</dd></div>
            <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Référence de transaction</dt><dd className="font-mono">{payerReference}</dd></div>
            {payerAccount && <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Compte émetteur</dt><dd className="font-mono">{payerAccount}</dd></div>}
            {proof && <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Justificatif</dt><dd>{proof.name}</dd></div>}
          </dl>
          <p className="text-sm text-muted">
            Après confirmation, une référence unique <strong>DEP-…</strong> est créée et votre demande devient visible dans votre historique.
            Le crédit du portefeuille intervient après vérification effective du paiement par {method.url ? "notre équipe (paiement en ligne)" : "l'agent"}.
          </p>
          {state?.error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {state.error} — vos saisies sont conservées : revenez à l&apos;étape 3 si nécessaire puis réessayez.
            </p>
          )}
          <form action={formAction} className="flex flex-wrap justify-between gap-2" encType="multipart/form-data">
            <input type="hidden" name="methodId" value={method.id} />
            <input type="hidden" name="amount" value={amountValue?.toString() ?? ""} />
            <input type="hidden" name="payerReference" value={payerReference} />
            <input type="hidden" name="payerAccount" value={payerAccount} />
            <input type="hidden" name="paid" value="on" />
            {proof && <input type="file" name="proof" className="hidden" ref={(el) => { if (el && proof) { try { const dt = new DataTransfer(); dt.items.add(proof); el.files = dt.files; } catch { /* non critique */ } } }} />}
            <button type="button" className="btn-ghost" onClick={precedent}>Retour</button>
            <button type="submit" className="btn-accent">Confirmer et envoyer ma déclaration</button>
          </form>
        </section>
      )}
    </div>
  );
}
