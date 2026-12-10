// Saisie intelligente — normalisation et découpage du texte collé.
//
// Le moteur travaille sur le texte ORIGINAL (accents, apostrophes, tirets
// conservés) afin de connaître les positions exactes des détections ; la
// tolérance orthographique est apportée par des expressions régulières
// insensibles aux accents, construites à partir de motifs en minuscules.

export interface UniteTexte {
  /** Contenu rogné de l'unité (une ligne, ou une phrase d'une ligne). */
  texte: string;
  /** Index du premier caractère (après rognage) dans le texte complet. */
  debut: number;
}

/**
 * Découpe le texte en unités analysables : lignes, puis phrases. Les points
 * des nombres (2.400.000) ne coupent jamais ; une ponctuation ne coupe que
 * si le mot suivant commence par une majuscule.
 */
export function segmenter(texte: string): UniteTexte[] {
  const unites: UniteTexte[] = [];
  const pousser = (debut: number, fin: number) => {
    const brut = texte.slice(debut, fin);
    const rogne = brut.trimStart();
    if (rogne.trim()) unites.push({ texte: rogne.trimEnd(), debut: debut + (brut.length - rogne.length) });
  };
  let debut = 0;
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i];
    if (c === "\n") {
      pousser(debut, i);
      debut = i + 1;
      continue;
    }
    if (c === "." || c === "!" || c === "?" || c === ";") {
      const apres = /^[\s]+([^\s])/.exec(texte.slice(i + 1, i + 20));
      if (!apres) continue; // pas de mot après : la ponctuation reste en place
      const precedent = texte[i - 1] ?? "";
      // « 2.400.000 FCFA » : un point collé à des chiffres n'est jamais une
      // coupure de phrase, sauf si le mot suivant commence par une majuscule.
      if (precedent >= "0" && precedent <= "9" && !(apres[1] >= "A" && apres[1] <= "Z") && !/[\u00C0-\u00DE]/.test(apres[1])) continue;
      pousser(debut, i + 1);
      debut = i + 1 + apres[0].length - 1;
    }
  }
  pousser(debut, texte.length);
  return unites;
}

/** Classes d'accents : « e » accepte é è ê ë, « c » accepte ç, etc. */
const CLASSES_ACCENTS: Record<string, string> = {
  a: "aàáâãäå",
  e: "eéèêë",
  i: "iíìîï",
  o: "oóòôöõ",
  u: "uúùûü",
  c: "cç",
  n: "nñ",
  y: "yýÿ",
};

/**
 * Construit un fragment d'expression régulière insensible aux accents,
 * aux apostrophes et aux tirets, à partir d'un motif minuscule sans
 * accents (ex. « main d oeuvre » reconnaît « main-d'œuvre », « main
 * d'oeuvre », « Main d'Œuvre »…). Les espaces du motif acceptent aussi
 * l'absence totale de séparateur (typos WhatsApp).
 */
export function motifVersRegex(motif: string): string {
  return motif
    .trim()
    .split(/\s+/)
    .map((mot) =>
      mot
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/oe/g, "(?:oe|œ)")
        .replace(/[aeioucny]/g, (c) => `[${CLASSES_ACCENTS[c]}]`),
    )
    .join("[\\s\\u00A0]*[-'’′]?[\\s\\u00A0]*");
}

/** Regex complète « bord de mot » autour d'un motif insensible aux accents. */
export function regexMotif(motif: string, drapeaux = "giu"): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${motifVersRegex(motif)}(?![\\p{L}])`, drapeaux);
}

/**
 * Rogne une valeur texte extraite : séparateurs initiaux, embellissements de
 * copier-coller (markdown ** *, puces, guillemets) et ponctuation finale.
 */
export function nettoyerValeurTexte(v: string): string {
  let s = v.replace(/^[\s\u00A0]+/, "");
  s = s.replace(/^[:：=–—*#>`~_>\-]+/, "");
  s = s.replace(/^[\s\u00A0]+/, "");
  s = s.replace(/[\s\u00A0]+$/, "");
  s = s.replace(/[;,.!?…\s\u00A0]+$/, "");
  s = s.replace(/^[«"'“”’]+/, "");
  s = s.replace(/[»"'“”’\s\u00A0]+$/, "");
  return s.trim();
}

/** Clé de dédoublonnage d'une valeur texte (casse et accents ignorés). */
export function cleValeur(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\s\u00A0]+/g, " ")
    .trim();
}

/**
 * Vrai si la « valeur » extraite n'est en réalité qu'une formule
 * d'indétermination (« à confirmer », « je ne sais pas encore »…) : elle ne
 * doit surtout pas remplir un champ — le champ reste vide, à compléter par
 * un humain.
 */
const FORMULES_INDETERMINEES =
  /^(?:[àa]\s*|a\s*)?(?:confirmer|v[ée]rifier|pr[ée]ciser|d[ée]terminer|compl[ée]ter|d[ée]finir|connaitre|conna[îi]tre|rester[àa\s]*[àa]\s*d[ée]finir|inconnu\w*|incertain\w*|ind[ée]termin\w*|ind[ée]fini\w*|non\s*pr[ée]cis\w*|non\s*communiqu\w*|non\s*d[ée]termin\w*|non\s*arr[êe]t\w*|je\s*ne\s*sais\s*pas|je\s*dois\s*v[ée]rifier|pas\s*encore\s*connu\w*|pas\s*connu\w*|on\s*ne\s*sait\s*pas|voir\s*avec\s*le\s*vendeur|voir\s*sur\s*place|sur\s*place|tbd|n\.?c\.?|point\s*[àa]\s*[ée]claircir)\b/i;

export function estFormuleIndeterminee(v: string): boolean {
  return FORMULES_INDETERMINEES.test(v.trim());
}

/**
 * Vrai si une portion de texte contient un marqueur d'incertitude
 * (« probablement », « peut-être », « à confirmer »…).
 */
const MARQUEURS_INCERTITUDE =
  /\b(?:probablement|peut-?[êe]tre|sans\s+doute|à\s*confirmer|à\s*v[ée]rifier|à\s*pr[ée]ciser|incertain\w*|pas\s+s[ûu]r\w*|je\s*pense|il\s+me\s+semble|de\s+l['’]\s*ordre\s+de|environ|environs|en\s+moyenne|plus\s+ou\s+moins|à\s+peu\s+près|estimation|estim[ée]\w*|approximativement|non\s+communiqu\w*)/i;

export function contientMarqueurIncertain(fragment: string): boolean {
  return MARQUEURS_INCERTITUDE.test(fragment);
}

/** Extrait court autour d'une position, pour les aperçus de contexte. */
export function contexteAutour(texte: string, debut: number, fin: number, rayon = 45): string {
  const de = Math.max(0, debut - rayon);
  const a = Math.min(texte.length, fin + rayon);
  const extrait = (de > 0 ? "…" : "") + texte.slice(de, a).replace(/\s+/g, " ").trim() + (a < texte.length ? "…" : "");
  return extrait.length > 160 ? extrait.slice(0, 157) + "…" : extrait;
}
