// Saisie intelligente — détections spécialisées : années, durées, URLs,
// téléphones. Toutes les positions sont celles du texte complet ; les
// intervalles exclus (téléphones, montants) empêchent les recouvrements
// douteux (un numéro de téléphone n'est jamais un montant ni une année).

export interface OccurrenceAnnee {
  valeur: number;
  brut: string;
  debut: number;
  fin: number;
  incertain: boolean;
  /** Vrai pour les bornes d'une plage explicite (« entre 2007 et 2010 »). */
  plage: boolean;
}

export interface OccurrenceDuree {
  /** Nombre de jours — null si l'unité n'est pas la journée. */
  jours: number | null;
  brut: string;
  debut: number;
  fin: number;
}

export interface OccurrenceTel {
  brut: string;
  debut: number;
  fin: number;
}

/** Plage d'années explicite : « probablement entre 2007 et 2010 ». */
const REGEX_PLAGE_ANNEES =
  /(?<![\d])(?:entre|de)\s+(19[5-9]\d|20[0-9]\d)\s*(?:et|[àa]|and|-)\s*(19[5-9]\d|20[0-9]\d)(?![\d])/gi;

/** Année isolée plausible (1950–2099), hors contexte purement numérique. */
const REGEX_ANNEE = /(?<![\d])(19[5-9]\d|20[0-9]\d)(?![\d])/g;

/** Marqueurs d'incertitude autour d'une année. */
const INCERTITUDE_ANNEE =
  /\b(?:probablement|peut-?[êe]tre|sans\s+doute|[àa]\s+confirmer|[àa]\s+v[ée]rifier|autour\s+de|aux\s+alentours|vers|environ|je\s+pense|il\s+me\s+semble|incertain\w*|pas\s+s[ûu]r\w*|sans\s+certitude|de\s+l['’]\s*ordre\s+de)\b/i;

/** Durée en jours : « 45 jours », « 45j », « 60 jr ». */
const REGEX_DUREE_JOURS = /(?<![\d])(\d{1,4})\s*(?:jours?|jrs?|jr|j)\b/gi;

/** Durée en semaines ou mois : détectée et signalée, jamais convertie
 *  silencieusement — la conversion en jours revient à l'humain. */
const REGEX_DUREE_AUTRE = /(?<![\d])(\d{1,3})\s*(semaines?|mois)\b/gi;

/** Numéro de téléphone : indicatif + groupes séparés (8 à 15 chiffres). */
const REGEX_TEL = /\+?\d{1,4}(?:[\s.\-]\d{1,4}){2,5}/g;

/** URLs http(s) avec bord de fin robuste (ponctuation française exclue). */
const REGEX_URL = /https?:\/\/[^\s<>"'«»()\[\]]+/gi;

const EXT_IMAGE = /\.(?:jpe?g|png|webp|gif|bmp|avif)(?:[?#]|$)/i;

function dansExclus(debut: number, fin: number, exclus: Array<[number, number]>): boolean {
  return exclus.some(([d, f]) => debut < f && d < fin);
}

/** Détecte les années du texte, en excluant les zones numériques réservées
 *  (montants, téléphones) et en marquant les plages et les incertitudes. */
export function detecterAnnees(texte: string, exclus: Array<[number, number]> = []): OccurrenceAnnee[] {
  const annees: OccurrenceAnnee[] = [];
  const plages: Array<[number, number]> = [];
  REGEX_PLAGE_ANNEES.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = REGEX_PLAGE_ANNEES.exec(texte))) {
    const debut = m.index;
    const fin = debut + m[0].length;
    if (dansExclus(debut, fin, exclus)) continue;
    plages.push([debut, fin]);
    for (const g of [m[1], m[2]]) {
      const v = Number(g);
      const pos = texte.indexOf(g, debut);
      annees.push({ valeur: v, brut: m[0].trim(), debut: pos, fin: pos + g.length, incertain: true, plage: true });
    }
  }
  REGEX_ANNEE.lastIndex = 0;
  while ((m = REGEX_ANNEE.exec(texte))) {
    const v = Number(m[1]);
    const debut = m.index;
    const fin = debut + m[0].length;
    if (dansExclus(debut, fin, exclus)) continue;
    if (plages.some(([d, f]) => debut >= d && fin <= f)) continue; // déjà dans une plage
    const fenetre = `${texte.slice(Math.max(0, debut - 40), debut)} ${texte.slice(fin, fin + 15)}`;
    annees.push({ valeur: v, brut: m[0], debut, fin, incertain: INCERTITUDE_ANNEE.test(fenetre), plage: false });
  }
  annees.sort((a, b) => a.debut - b.debut);
  return annees;
}

/** Détecte les durées en jours (utilisables) et les autres unités (signalées). */
export function detecterDurees(texte: string): { jours: OccurrenceDuree[]; autres: OccurrenceDuree[] } {
  const enJours: OccurrenceDuree[] = [];
  const autres: OccurrenceDuree[] = [];
  REGEX_DUREE_JOURS.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = REGEX_DUREE_JOURS.exec(texte))) {
    enJours.push({ jours: Number(m[1]), brut: m[0].trim(), debut: m.index, fin: m.index + m[0].length });
  }
  REGEX_DUREE_AUTRE.lastIndex = 0;
  while ((m = REGEX_DUREE_AUTRE.exec(texte))) {
    autres.push({ jours: null, brut: m[0].trim(), debut: m.index, fin: m.index + m[0].length });
  }
  return { jours: enJours, autres };
}

/** Détecte les numéros de téléphone (informatifs — jamais des montants). */
export function detecterTelephones(texte: string): OccurrenceTel[] {
  const tels: OccurrenceTel[] = [];
  REGEX_TEL.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = REGEX_TEL.exec(texte))) {
    const brut = m[0];
    const nbChiffres = (brut.match(/\d/g) ?? []).length;
    if (nbChiffres < 8 || nbChiffres > 15) continue;
    // Au moins deux groupes séparés, sinon « 2400000 » ressemblerait à un numéro.
    const groupes = (brut.match(/[\s.\-]\d/g) ?? []).length;
    if (groupes < 2 && !brut.trimStart().startsWith("+")) continue;
    tels.push({ brut: brut.trim(), debut: m.index, fin: m.index + brut.length });
  }
  return tels;
}

/** Sépare les URLs d'images (extension image) des autres URLs. */
export function detecterUrls(texte: string): { urlsImages: string[]; urlsAutres: string[] } {
  const images: string[] = [];
  const autres: string[] = [];
  const vus = new Set<string>();
  REGEX_URL.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = REGEX_URL.exec(texte))) {
    const u = m[0].replace(/[.,;:!?…»«]+$/, "");
    if (!u || vus.has(u)) continue;
    vus.add(u);
    (EXT_IMAGE.test(u.split(/[?#]/)[0] ?? u) ? images : autres).push(u);
  }
  return { urlsImages: images, urlsAutres: autres };
}
