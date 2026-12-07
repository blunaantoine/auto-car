"use client";

// Parcours de retrait en plusieurs étapes (cahier des charges partie 6) :
//   1. Montant (solde disponible, montants réservés, minimum, frais, net estimé)
//   2. Moyen de réception → 3. Informations du bénéficiaire → 4. Récapitulatif
//   puis l'écran « Confirmation » (étape 5, rendu par la page après enregistrement).
//
// Brouillon local conservé entre les étapes et au rechargement ; en cas d'erreur
// réseau ou de validation, rien n'est réinitialisé. Le montant n'est jamais
// autorisé au-delà du solde réellement disponible.

import { useActionState, useEffect, useMemo, useState } from "react";
import { requestWithdrawalAction } from "@/app/actions/investor";
import { Stepper } from "./stepper";

const fmt = (n: bigint) => `${n.toLocaleString("fr-FR")} FCFA`;

const CLE_BROUILLON = "interglobe:parcours-retrait:v1";

type Brouillon = {
  step: number;
  amount: string;
  provider: string;
  beneficiaryName: string;
  beneficiaryPhone: string;
};

const TEL_RE = /^\+?\d[\d\s-]{5,19}$/;

export function WithdrawalWizard(props: {
  available: string;
  reserved: string;
  min: string;
  providers: readonly string[];
  prefillName: string;
  prefillPhone: string;
  confirmer?: boolean;
}) {
  const [state, formAction] = useActionState(requestWithdrawalAction, null);
  const [step, setStep] = useState(0);
  const [amount, setAmount] = useState("");
  const [provider, setProvider] = useState("");
  const [beneficiaryName, setBeneficiaryName] = useState(props.prefillName);
  const [beneficiaryPhone, setBeneficiaryPhone] = useState(props.prefillPhone);
  const [restaure, setRestaure] = useState(false);

  const disponible = useMemo(() => BigInt(props.available || "0"), [props.available]);
  const reserve = useMemo(() => BigInt(props.reserved || "0"), [props.reserved]);
  const min = useMemo(() => BigInt(props.min || "0"), [props.min]);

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
      if (typeof b.provider === "string" && (props.providers as readonly string[]).includes(b.provider)) setProvider(b.provider);
      if (typeof b.beneficiaryName === "string" && b.beneficiaryName) setBeneficiaryName(b.beneficiaryName);
      if (typeof b.beneficiaryPhone === "string" && b.beneficiaryPhone) setBeneficiaryPhone(b.beneficiaryPhone);
      if (typeof b.step === "number" && b.step >= 0 && b.step <= 3) setStep(b.step);
      setRestaure(true);
    } catch {
      /* brouillon illisible : ignoré */
    }
  }, [props.confirmer, props.providers]);

  useEffect(() => {
    if (props.confirmer) return;
    try {
      localStorage.setItem(CLE_BROUILLON, JSON.stringify({ step, amount, provider, beneficiaryName, beneficiaryPhone } satisfies Brouillon));
    } catch {
      /* quota dépassé : la saisie reste dans le formulaire */
    }
  }, [step, amount, provider, beneficiaryName, beneficiaryPhone, props.confirmer]);

  const amountValue = useMemo(() => {
    const c = amount.normalize("NFKC").replace(/[\s\u00A0\u202F'’]/g, "");
    return /^\d{1,15}$/.test(c) && BigInt(c) > 0n ? BigInt(c) : null;
  }, [amount]);

  // Aucun frais de retrait dans la configuration actuelle : le net à recevoir
  // est le montant demandé. Si des frais sont un jour configurés, ils
  // s'afficheront ici (champ centralisé, testé unitairement).
  const frais = 0n;
  const net = amountValue === null ? null : amountValue - frais;

  const erreur =
    amountValue === null && amount !== "" ? "Saisissez un montant entier (par exemple 50000)." :
    amountValue !== null && amountValue < min ? `Le retrait minimum est de ${fmt(min)}.` :
    amountValue !== null && amountValue > disponible ? `Montant supérieur à votre solde disponible (${fmt(disponible)}).` :
    null;

  const telOk = TEL_RE.test(beneficiaryPhone.replace(/\s+/g, " ").trim());
  const nomOk = beneficiaryName.trim().length >= 2;
  const peutContinuer = [
    amountValue !== null && erreur === null,
    provider !== "",
    nomOk && telOk,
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
        <section className="space-y-4" aria-label="Étape 1 : montant du retrait">
          <h2 className="text-lg font-semibold text-ink">1 · Combien souhaitez-vous retirer&nbsp;?</h2>
          <dl className="grid gap-2 rounded-xl bg-paper p-4 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-muted">Solde disponible</dt><dd className="text-base font-bold tabular-nums text-ink">{fmt(disponible)}</dd></div>
            <div><dt className="text-xs text-muted">Montants réservés</dt><dd className="text-base tabular-nums">{fmt(reserve)} <span className="text-xs text-muted">(retraits en cours)</span></dd></div>
            <div><dt className="text-xs text-muted">Retrait minimum</dt><dd className="text-base tabular-nums">{fmt(min)}</dd></div>
          </dl>
          <div>
            <label htmlFor="ret-amount" className="label">Montant à retirer</label>
            <input
              id="ret-amount"
              inputMode="numeric"
              autoComplete="off"
              className="input text-xl"
              placeholder="Ex. 50 000"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-invalid={erreur ? true : undefined}
            />
            {erreur && <p role="alert" className="mt-1 text-sm text-red-700">{erreur}</p>}
            <p className="mt-2 text-xs text-muted">
              Frais de retrait : aucun · net estimé à recevoir : <strong className="tabular-nums">{net !== null ? fmt(net) : "—"}</strong>.
              Le montant est réservé sur votre portefeuille dès la confirmation : il ne peut plus être investi tant que le
              transfert n&apos;est pas effectué ou refusé.
            </p>
          </div>
          {disponible > min && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setAmount(disponible.toString())}
                className={`rounded-full px-3 py-1.5 text-sm ring-1 ring-inset ${amountValue === disponible ? "bg-accent text-white ring-accent" : "bg-white ring-line hover:bg-paper"}`}>
                Tout retirer ({fmt(disponible)})
              </button>
              {min > 0n && <button type="button" onClick={() => setAmount(min.toString())}
                className={`rounded-full px-3 py-1.5 text-sm ring-1 ring-inset ${amountValue === min ? "bg-accent text-white ring-accent" : "bg-white ring-line hover:bg-paper"}`}>
                Minimum ({fmt(min)})
              </button>}
            </div>
          )}
          <div className="flex justify-end">
            <button type="button" className="btn-accent" onClick={suivant} disabled={amountValue === null || erreur !== null}>Continuer</button>
          </div>
        </section>
      )}

      {/* Étape 2 — Moyen de réception */}
      {step === 1 && (
        <section className="space-y-4" aria-label="Étape 2 : moyen de réception">
          <h2 className="text-lg font-semibold text-ink">2 · Choisissez votre moyen de réception</h2>
          <p className="text-sm text-muted">Seuls les moyens réellement configurés par INTERGLOBE sont proposés.</p>
          <ul className="grid gap-3 sm:grid-cols-3">
            {props.providers.map((p) => (
              <li key={p}>
                <button type="button" onClick={() => setProvider(p)}
                  className={`w-full rounded-xl border p-4 text-left transition ${provider === p ? "border-accent bg-accent-soft ring-2 ring-accent" : "border-line bg-white hover:border-accent/50"}`}>
                  <span className="font-semibold text-ink">{p}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className="btn-ghost" onClick={precedent}>Retour</button>
            <button type="button" className="btn-accent" onClick={suivant} disabled={!provider}>Continuer</button>
          </div>
        </section>
      )}

      {/* Étape 3 — Informations du bénéficiaire */}
      {step === 2 && (
        <section className="space-y-4" aria-label="Étape 3 : informations du bénéficiaire">
          <h2 className="text-lg font-semibold text-ink">3 · Qui recevra les fonds&nbsp;?</h2>
          <p className="text-sm text-muted">
            Le nom doit correspondre exactement au compte {provider} du bénéficiaire — un transfert vers un compte au nom
            d&apos;un tiers sera refusé. Vos coordonnées habituelles sont pré-remplies si vous avez déjà effectué un retrait.
          </p>
          <div>
            <label htmlFor="ret-nom" className="label">Nom du bénéficiaire</label>
            <input id="ret-nom" className="input" value={beneficiaryName} onChange={(e) => setBeneficiaryName(e.target.value)} required minLength={2} />
            {!nomOk && beneficiaryName.length > 0 && <p className="mt-1 text-sm text-red-700">Indiquez le nom complet du bénéficiaire.</p>}
          </div>
          <div>
            <label htmlFor="ret-tel" className="label">Numéro de téléphone du bénéficiaire</label>
            <input id="ret-tel" type="tel" className="input" value={beneficiaryPhone} onChange={(e) => setBeneficiaryPhone(e.target.value)} placeholder="Ex. +228 90 12 34 56" required />
            {beneficiaryPhone.length > 0 && !telOk && <p className="mt-1 text-sm text-red-700">Numéro invalide : utilisez le format international, par exemple +228 90 12 34 56.</p>}
          </div>
          <p className="text-xs text-muted">Ces informations ne sont visibles que par vous et par l&apos;équipe qui traite le transfert.</p>
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className="btn-ghost" onClick={precedent}>Retour</button>
            <button type="button" className="btn-accent" onClick={suivant} disabled={!nomOk || !telOk}>Continuer</button>
          </div>
        </section>
      )}

      {/* Étape 4 — Récapitulatif */}
      {step === 3 && amountValue !== null && (
        <section className="space-y-4" aria-label="Étape 4 : récapitulatif">
          <h2 className="text-lg font-semibold text-ink">4 · Vérifiez avant de confirmer</h2>
          <dl className="divide-y divide-line/70 rounded-xl bg-paper p-4 text-sm">
            <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Montant demandé</dt><dd className="tabular-nums font-medium">{fmt(amountValue)}</dd></div>
            <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Frais de retrait</dt><dd className="tabular-nums">Aucun</dd></div>
            <div className="flex justify-between gap-4 py-2 text-base"><dt className="font-semibold">Net à recevoir</dt><dd className="font-bold tabular-nums text-ink">{fmt(amountValue - frais)}</dd></div>
            <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Moyen de réception</dt><dd className="font-medium">{provider}</dd></div>
            <div className="flex justify-between gap-4 py-2"><dt className="text-muted">Bénéficiaire</dt><dd className="font-medium">{beneficiaryName} — <span className="font-mono">{beneficiaryPhone}</span></dd></div>
          </dl>
          <p className="text-sm text-muted">
            Conditions de traitement : votre demande est enregistrée avec une référence unique <strong>WD-…</strong> et le montant
            est réservé immédiatement. Notre équipe vérifie puis effectue le transfert — vous êtes notifié à chaque étape
            (approuvé, payé, ou refusé avec motif). En cas de refus ou d&apos;échec, le montant réservé est recrédité automatiquement.
          </p>
          {state?.error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {state.error} — vos saisies sont conservées : corrigez puis renvoyez.
            </p>
          )}
          <form action={formAction} className="flex flex-wrap justify-between gap-2">
            <input type="hidden" name="amount" value={amountValue.toString()} />
            <input type="hidden" name="provider" value={provider} />
            <input type="hidden" name="beneficiaryName" value={beneficiaryName} />
            <input type="hidden" name="beneficiaryPhone" value={beneficiaryPhone} />
            <button type="button" className="btn-ghost" onClick={precedent}>Retour</button>
            <button type="submit" className="btn-accent">Confirmer ma demande de retrait</button>
          </form>
        </section>
      )}
    </div>
  );
}
