// Montants : entiers BigInt dans la plus petite unité de la devise de référence.
// Le FCFA (XOF/XAF) n'a pas de subdivision : 1 unité = 1 FCFA.

export const REFERENCE_CURRENCY = "XOF";
export const CURRENCY_LABEL = "FCFA";

export function formatMoney(amount: bigint | number | string, label = CURRENCY_LABEL): string {
  const value = BigInt(amount);
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString();
  // séparateur de milliers : espace insécable fine (usage français)
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${negative ? "−" : ""}${grouped} ${label}`;
}

export function formatSigned(amount: bigint, label = CURRENCY_LABEL): string {
  return amount > 0n ? `+${formatMoney(amount, label)}` : formatMoney(amount, label);
}

// Caractères ignorés dans une saisie de montant : tous les espaces (\s couvre
// espace ordinaire, insécable \u00A0, fine insécable \u202F…), les caractères
// invisibles introduits par copier-coller (zéro largeur \u200B-\u200F, \u2060,
// BOM \uFEFF, trait d'union conditionnel \u00AD) et les apostrophes utilisées
// comme séparateurs de milliers (usage suisse : 1'500'000).
const BRUITS = /[\s\u200B-\u200F\u2060\uFEFF\u00AD'’′‵]/g;
// Suffixes de devise tolérés en fin de saisie (« 2 400 000 FCFA », « 5000 F »).
const SUFFIXE_DEVISE = /(?:FCFA|F ?CFA|XOF|XAF|CFA|F)$/i;

/**
 * Lit une saisie utilisateur en BigInt FCFA. Accepte les entiers écrits avec ou
 * sans séparateurs de milliers : « 1500000 », « 1 500 000 », « 1,500,000 »,
 * « 1.500.000 », « 1'500'000 », « 1 500 000 FCFA » (copier-coller depuis une
 * page ou un message), espaces insécables et caractères invisibles inclus.
 *
 * Refuse — sans jamais modifier la valeur — les décimales (« 1,5 », « 12.5 »,
 * « 2400000.00 »), les signes (« -100 », « +5 ») et tout autre caractère.
 */
export function parseMoney(input: string): bigint | null {
  if (typeof input !== "string") return null;
  let s = input.normalize("NFKC").replace(BRUITS, "").replace(SUFFIXE_DEVISE, "");
  if (s === "") return null;
  // Les séparateurs « . » et «, » ne sont acceptés qu'en groupes complets de
  // 3 chiffres (« 2.400.000 », « 2,400,000 »). Dans tout autre cas le montant
  // est rejeté tel quel : jamais de conversion silencieuse qui changerait la
  // valeur (l'ancien comportement transformait « 2400000.00 » en 240 000 000).
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, "");
  if (!/^\d{1,15}$/.test(s)) return null;
  return BigInt(s);
}

export function bigintMin(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

export function percent(part: bigint, total: bigint): number {
  if (total === 0n) return 0;
  return Number((part * 10000n) / total) / 100;
}
