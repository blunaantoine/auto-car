"use client";

// Saisie intelligente : collez un texte quelconque (message WhatsApp, e-mail,
// note de prospection…), cliquez « Analyser les informations » — le moteur
// local en extrait les informations fiables et propose de pré-remplir les
// champs du formulaire EXISTANT. Garde-fous, par conception :
//  - un champ déjà rempli n'est JAMAIS écrasé sans validation explicite
//    (remplacement volontaire, champ par champ) ;
//  - plusieurs valeurs possibles → l'humain tranche (jamais le moteur) ;
//  - les montants exemple/simulation/estimation/ancienne valeur restent des
//    suggestions, jamais des données réelles ;
//  - le pré-remplissage est ANNULABLE (restitution des valeurs précédentes) ;
//  - les liens d'images détectés ne sont ajoutés qu'après confirmation ;
//  - aucune donnée n'est enregistrée : seul le formulaire attend le clic
//    « Créer le brouillon », les validations serveur restent la règle.
import { useRef, useState } from "react";
import { analyserAvecProfil, type Detection, type ResultatChamp } from "@/lib/saisie";

const LIBELLE_STATUT: Record<ResultatChamp["statut"], string> = {
  confirme: "Confirmé",
  incertain: "À vérifier",
  conflit: "Conflit — à trancher",
  manquant: "Non trouvé",
};

const CLASSE_MONTANT: Record<string, string> = {
  exemple: "exemple / simulation — non fiable",
  estimation: "estimation — à vérifier",
  ancien: "ancienne valeur — probablement remplacée",
};

const STYLES_STATUT: Record<ResultatChamp["statut"], string> = {
  confirme: "border-emerald-200 bg-emerald-50 text-emerald-900",
  incertain: "border-sky-200 bg-sky-50 text-sky-900",
  conflit: "border-amber-300 bg-amber-50 text-amber-900",
  manquant: "border-gray-200 bg-gray-50 text-gray-600",
};

function champDuFormulaire(form: HTMLFormElement | null, nom: string): HTMLInputElement | HTMLTextAreaElement | null {
  const el = form?.elements.namedItem(nom);
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : null;
}

export function SaisieIntelligente({ profilId }: { profilId: string }) {
  const racine = useRef<HTMLDivElement | null>(null);
  const [texte, setTexte] = useState("");
  const [resultat, setResultat] = useState<ReturnType<typeof analyserAvecProfil> | null>(null);
  const [coches, setCoches] = useState<Record<string, boolean>>({});
  const [choix, setChoix] = useState<Record<string, number>>({});
  const [cochesImages, setCochesImages] = useState<Record<string, boolean>>({});
  const [dejaRemplis, setDejaRemplis] = useState<Record<string, boolean>>({});
  const [instantane, setInstantane] = useState<Record<string, string> | null>(null);
  const [nbAppliques, setNbAppliques] = useState(0);
  const [message, setMessage] = useState<{ ton: "ok" | "avert" | "erreur"; texte: string } | null>(null);

  function analyser() {
    if (!texte.trim()) {
      setMessage({ ton: "erreur", texte: "Collez d'abord le texte à analyser." });
      return;
    }
    let r: ReturnType<typeof analyserAvecProfil>;
    try {
      r = analyserAvecProfil(profilId, texte);
    } catch {
      setMessage({ ton: "erreur", texte: "L'analyse a échoué — remplissez le formulaire manuellement." });
      return;
    }
    if (!r) {
      setMessage({ ton: "erreur", texte: "Formulaire inconnu." });
      return;
    }
    const form = racine.current?.closest("form") ?? null;
    const nouvellesCoches: Record<string, boolean> = {};
    const nouveauxChoix: Record<string, number> = {};
    const remplis: Record<string, boolean> = {};
    // Par défaut, seules les valeurs CONFIRMÉES remplissent des champs
    // ENCORE VIDES : une saisie existante n'est jamais écrasée sans case
    // cochée explicitement (remplacement volontaire, champ par champ).
    for (const c of r.champs) {
      nouveauxChoix[c.champ] = 0;
      if (!c.candidats.length || !c.candidats[0].valeur) continue;
      const el = champDuFormulaire(form, c.champ);
      const estVide = !el || !el.value.trim();
      remplis[c.champ] = !estVide;
      nouvellesCoches[c.champ] = c.statut === "confirme" && estVide;
    }
    setResultat(r);
    setCoches(nouvellesCoches);
    setChoix(nouveauxChoix);
    setCochesImages({});
    setDejaRemplis(remplis);
    setInstantane(null);
    setNbAppliques(0);
    setMessage(r.exploitable ? null : { ton: "avert", texte: "Aucune information exploitable n'a été trouvée dans ce texte — remplissez le formulaire manuellement." });
  }

  function basculerChamp(champ: string, coche: boolean) {
    setCoches((s) => ({ ...s, [champ]: coche }));
  }

  function choisirCandidat(champ: string, index: number) {
    setChoix((s) => ({ ...s, [champ]: index }));
  }

  function appliquer() {
    const form = racine.current?.closest("form");
    if (!form || !resultat) return;
    const avant: Record<string, string> = {};
    let n = 0;
    for (const c of resultat.champs) {
      if (!coches[c.champ]) continue;
      const detection = c.candidats[choix[c.champ] ?? 0] ?? c.candidats[0];
      if (!detection?.valeur) continue;
      const el = champDuFormulaire(form, c.champ);
      if (!el) continue;
      if (!(c.champ in avant)) avant[c.champ] = el.value;
      el.value = detection.valeur;
      el.dispatchEvent(new Event("input", { bubbles: true })); // brouillon local + BudgetCheck
      n += 1;
    }
    // Liens d'images : AJOUT aux liens existants (jamais de remplacement),
    // uniquement ceux explicitement confirmés, plafond 12 au total.
    const nomPhotos = resultat.champPhotos;
    const liens = resultat.urlsImages.filter((u) => cochesImages[u]);
    if (nomPhotos && liens.length) {
      const el = champDuFormulaire(form, nomPhotos);
      if (el) {
        const existants = el.value.split(/\s+/).filter(Boolean);
        const ensemble = [...new Set([...existants, ...liens])].slice(0, 12);
        if (ensemble.join("\n") !== el.value) {
          if (!(nomPhotos in avant)) avant[nomPhotos] = el.value;
          el.value = ensemble.join("\n");
          el.dispatchEvent(new Event("input", { bubbles: true }));
          n += 1;
        }
      }
    }
    if (!n) {
      setMessage({ ton: "erreur", texte: "Rien à appliquer — cochez au moins une valeur ou un lien d'image." });
      return;
    }
    setInstantane(Object.keys(avant).length ? avant : null);
    setNbAppliques(n);
    setMessage({
      ton: "ok",
      texte: `${n} champ${n > 1 ? "s" : ""} pré-rempli${n > 1 ? "s" : ""} — vérifiez chaque valeur avant de créer le brouillon. Vous pouvez annuler.`,
    });
  }

  function annuler() {
    const form = racine.current?.closest("form");
    if (!form || !instantane) return;
    for (const [nom, valeur] of Object.entries(instantane)) {
      const el = champDuFormulaire(form, nom);
      if (!el) continue;
      el.value = valeur;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    setInstantane(null);
    setNbAppliques(0);
    setMessage({ ton: "ok", texte: "Pré-remplissage annulé — les valeurs précédentes ont été rétablies." });
  }

  const champsProposes = resultat?.champs.filter((c) => c.candidats.length > 0) ?? [];
  const champsManquants = resultat?.champs.filter((c) => c.candidats.length === 0 && c.requis) ?? [];
  const nbCoches = Object.values(coches).filter(Boolean).length + Object.values(cochesImages).filter(Boolean).length;

  return (
    <div ref={racine} className="rounded-xl border border-dashed border-line bg-paper p-4">
      <p className="text-sm font-semibold text-ink">Pré-remplir depuis un texte (WhatsApp, e-mail, note…)</p>
      <p className="mt-1 text-xs text-muted">
        Collez le texte, cliquez « Analyser les informations » : les champs vides se remplissent uniquement avec les
        valeurs confirmées. Champs déjà saisis, conflits, estimations : c&apos;est vous qui décidez, case par case. Le
        remplissage reste annulable et rien n&apos;est enregistré sans le bouton du formulaire.
      </p>
      <textarea
        className="input mt-3 min-h-24"
        rows={5}
        placeholder="Ex. : « Bonjour, on a repéré une Hyundai i10 accidentée à Cotonou, budget 2 000 000 FCFA, dont 1 200 000 de notre part… »"
        value={texte}
        onChange={(e) => setTexte(e.target.value)}
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="btn-accent" onClick={analyser} disabled={!texte.trim()}>
          Analyser les informations
        </button>
        {texte && (
          <button
            type="button"
            className="btn-outline"
            onClick={() => {
              setTexte("");
              setResultat(null);
              setMessage(null);
            }}
          >
            Effacer le texte
          </button>
        )}
      </div>

      {message && (
        <p role="status" className={`mt-3 text-sm ${message.ton === "ok" ? "text-emerald-800" : message.ton === "avert" ? "text-amber-800" : "text-red-700"}`}>
          {message.texte}
        </p>
      )}

      {resultat && (resultat.exploitable || champsManquants.length > 0) && (
        <div className="mt-4 space-y-4">
          {resultat.alertes.length > 0 && (
            <ul className="space-y-2">
              {resultat.alertes.map((a, i) => (
                <li
                  key={i}
                  role={a.tonalite === "avertissement" ? "alert" : "status"}
                  className={`rounded-lg border px-3 py-2 text-sm ${
                    a.tonalite === "avertissement"
                      ? "border-amber-300 bg-amber-50 text-amber-900"
                      : "border-gray-200 bg-gray-50 text-gray-700"
                  }`}
                >
                  {a.message}
                </li>
              ))}
            </ul>
          )}

          {champsProposes.map((c) => (
            <div key={c.champ} className="rounded-lg border border-line bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-ink">{c.libelle}</p>
                <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${STYLES_STATUT[c.statut]}`}>
                  {LIBELLE_STATUT[c.statut]}
                </span>
              </div>
              <ul className="mt-2 space-y-2">
                {c.candidats.map((d, index) => (
                  <LigneCandidate
                    key={index}
                    champ={c.champ}
                    detection={d}
                    selectionnee={(choix[c.champ] ?? 0) === index}
                    avecChoix={c.candidats.length > 1}
                    onChoisir={() => choisirCandidat(c.champ, index)}
                  />
                ))}
              </ul>
              <label className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={!!coches[c.champ]}
                  onChange={(e) => basculerChamp(c.champ, e.target.checked)}
                  disabled={!c.candidats[choix[c.champ] ?? 0]?.valeur}
                />
                <span>
                  {dejaRemplis[c.champ]
                    ? "Remplacer la saisie actuelle par la valeur sélectionnée"
                    : "Remplir ce champ avec la valeur sélectionnée"}
                </span>
              </label>
            </div>
          ))}

          {champsManquants.length > 0 && (
            <div className="rounded-lg border border-line bg-white p-3">
              <p className="text-sm font-semibold text-ink">Informations non détectées — à compléter manuellement</p>
              <p className="mt-1 text-xs text-muted">
                Ces champs obligatoires n&apos;apparaissent pas (ou pas de façon fiable) dans le texte : le moteur
                n&apos;invente rien.
              </p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {champsManquants.map((c) => (
                  <li key={c.champ} className="rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 text-xs text-gray-700">
                    {c.libelle}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {resultat.urlsImages.length > 0 && (
            <div className="rounded-lg border border-line bg-white p-3">
              <p className="text-sm font-semibold text-ink">Liens d&apos;images détectés ({resultat.urlsImages.length})</p>
              <p className="mt-1 text-xs text-muted">Ajoutés aux liens de photos existants, après votre confirmation.</p>
              <ul className="mt-2 space-y-1">
                {resultat.urlsImages.map((u) => (
                  <li key={u} className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4"
                      checked={!!cochesImages[u]}
                      onChange={(e) => setCochesImages((s) => ({ ...s, [u]: e.target.checked }))}
                    />
                    <span className="break-all">{u}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(resultat.urlsAutres.length > 0 || resultat.telephones.length > 0) && (
            <div className="rounded-lg border border-line bg-white p-3">
              <p className="text-sm font-semibold text-ink">Autres informations détectées (informatives)</p>
              <ul className="mt-2 space-y-1 text-sm text-muted">
                {resultat.urlsAutres.map((u) => (
                  <li key={u} className="break-all">
                    Lien non image : {u}
                  </li>
                ))}
                {resultat.telephones.map((t) => (
                  <li key={t}>Téléphone : {t}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary" onClick={appliquer} disabled={nbCoches === 0}>
              Appliquer au formulaire ({nbCoches})
            </button>
            {instantane && (
              <button type="button" className="btn-danger" onClick={annuler}>
                Annuler le pré-remplissage
              </button>
            )}
            {nbAppliques > 0 && !instantane && (
              <span className="text-xs text-muted">Pré-remplissage appliqué à {nbAppliques} champ(s).</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function LigneCandidate({
  champ,
  detection,
  selectionnee,
  avecChoix,
  onChoisir,
}: {
  champ: string;
  detection: Detection;
  selectionnee: boolean;
  avecChoix: boolean;
  onChoisir: () => void;
}) {
  const badge = detection.classe && detection.classe !== "reel" ? CLASSE_MONTANT[detection.classe] : null;
  return (
    <li className="text-sm">
      <label className="flex cursor-pointer items-start gap-2">
        {avecChoix && (
          <input type="radio" name={`choix-${champ}`} className="mt-1 h-4 w-4" checked={selectionnee} onChange={onChoisir} />
        )}
        <span>
          <span className="font-medium text-ink">{detection.valeur}</span>
          {detection.calcule && <span className="ml-1 text-xs text-sky-800">(déduit du texte)</span>}
          {badge && <span className="ml-1 rounded bg-amber-100 px-1 text-xs text-amber-900">{badge}</span>}
          <span className="mt-0.5 block text-xs text-muted">« {detection.brut} »</span>
          <span className="mt-0.5 block text-xs text-gray-400">{detection.contexte}</span>
        </span>
      </label>
    </li>
  );
}
