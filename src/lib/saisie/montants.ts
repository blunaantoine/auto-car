// Saisie intelligente — extraction des montants FCFA et classification.
//
// Réutilise la fonction de production `parseMoney` (src/lib/money.ts) : aucune
// règle de lecture des montants n'est dupliquée. Chaque montant détecté est
// classé selon son contexte — réel / exemple (simulation) / estimation /
// ancienne valeur — et seuls les montants réels peuvent pré-remplir un champ
// financier. Les autres sont signalés à l'humain, jamais injectés.
import { parseMoney } from "@/lib/money";
import type { ClasseMontant } from "./types";
import { MARQUEURS_EXEMPLE, MARQUEURS_ESTIMATION, MARQUEURS_ANCIEN } from "./dictionnaire";

export interface OccurrenceMontant {
  valeur: bigint;
  brut: string;
  debut: number;
  fin: number;
  classe: ClasseMontant;
  /** Vrai si un marqueur de devise (FCFA, CFA, francs…) accompagne le montant. */
  avecDevise: boolean;
  contexte: string;
}

/** Candidat montant : groupes de milliers ou suite de chiffres. Le regard
 *  négatif interdit de démarrer au milieu d'un nombre ou juste après un
 *  signe (« -100 » ne produit jamais de valeur transformée). */
const CANDIDAT = /(?<![\d.,\-+])(\d{1,3}(?:[.,\s\u00A0\u202F'’′]\d{3})+|\d+)(?![\d])/g;

const DEVISE =
  /\b(?:fcfa|f\s?cfa|xof|xaf|cfa|francs?)\b|\bf\b/i;

/** Plafond de plausibilité pour un montant (100 milliards de FCFA) : au-delà,
 *  le « montant » est presque sûrement un numéro de téléphone ou une suite de
 *  chiffres — il est ignoré. */
export const PLAFOND_MONTANT = 100_000_000_000n;

interface ContexteExtraction {
  /** Texte complet (pour classer via le contexte autour du montant). */
  texteComplet: string;
  /** Intervalles à exclure (téléphones, etc.) : [début, fin[ dans le texte complet. */
  exclus?: Array<[number, number]>;
  /** Exiger un indice de devise ou des séparateurs de milliers (mode texte
   *  flottant) — faux pour les montants rattachés à un libellé. */
  exigerIndice?: boolean;
}

function chevauche(debut: number, fin: number, exclus: Array<[number, number]>): boolean {
  return (exclus ?? []).some(([d, f]) => debut < f && d < fin);
}

/** Classe un montant d'après le contexte qui l'entoure dans le texte complet.
 *  Les fenêtres sont bornées aux phrases : un marqueur (« ancien »,
 *  « par exemple ») d'une AUTRE phrase ne pollue jamais la classification. */
function classer(texte: string, debut: number, fin: number): ClasseMontant {
  const avant = (texte.slice(Math.max(0, debut - 70), debut).split(/[.!?\n]/).pop() ?? "").trim();
  const apres = (texte.slice(fin, fin + 25).split(/[.!?\n]/)[0] ?? "").trim();
  const fenetre = `${avant} ${apres}`;
  if (MARQUEURS_EXEMPLE.test(fenetre)) return "exemple";
  if (MARQUEURS_ANCIEN.test(fenetre)) return "ancien";
  if (MARQUEURS_ESTIMATION.test(fenetre)) return "estimation";
  return "reel";
}

/**
 * Extrait tous les montants d'un fragment de texte, avec leur classe. Les
 * positions renvoyées sont relatives au FRAGMENT passé ; `texteComplet`
 * (et l'offset implicite) sert uniquement à classer le montant d'après le
 * contexte autour du fragment.
 */
export function extraireMontants(fragment: string, offsetFragment: number, ctx: ContexteExtraction): OccurrenceMontant[] {
  const sortie: OccurrenceMontant[] = [];
  CANDIDAT.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CANDIDAT.exec(fragment))) {
    const brut = m[1];
    const debut = offsetFragment + m.index;
    const fin = debut + brut.length;
    // Les fenêtres de devise ne traversent jamais la ligne : le « FCFA » d'une
    // ligne précédente (…1 500 000 FCFA\nAnnée : 2009) ne doit jamais faire
    // prendre une année pour un montant.
    const apres = (fragment.slice(m.index + brut.length, m.index + brut.length + 15).split("\n")[0] ?? "");
    // Décimales collées (« 12.5 », « 2400000.00 ») : jamais de conversion
    // silencieuse — le montant est rejeté tel quel, comme parseMoney.
    if (/^[.,]\d/.test(apres)) continue;
    const valeur = parseMoney(brut);
    if (valeur === null) continue; // décimales, format ambigu : jamais converti
    if (valeur <= 0n || valeur > PLAFOND_MONTANT) continue;
    if (chevauche(debut, fin, ctx.exclus ?? [])) continue; // numéro de téléphone
    const avant = (fragment.slice(Math.max(0, m.index - 14), m.index).split("\n").pop() ?? "");
    const avecDevise = DEVISE.test(apres) || /(?:fcfa|f\s?cfa|xof|xaf|cfa|francs?)\s*$/i.test(avant);
    const aSeparateurs = /[.,\s'’′]/.test(brut.slice(1, -1));
    if (ctx.exigerIndice && !avecDevise && !aSeparateurs) continue;
    sortie.push({
      valeur,
      brut: brut.trim(),
      debut,
      fin,
      classe: classer(ctx.texteComplet, debut, fin),
      avecDevise,
      contexte: "",
    });
  }
  sortie.sort((a, b) => a.debut - b.debut);
  return sortie;
}

/** Format d'affichage d'un montant pour un champ : chiffres groupés par
 *  espaces (« 1 200 000 ») — accepté tel quel par parseMoney côté serveur. */
export function formaterPourChamp(valeur: bigint): string {
  return valeur.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
