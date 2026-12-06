import { z } from "zod";
import { parseMoney } from "./money";

/** Lecture d'un champ de formulaire sous forme de chaîne nettoyée. */
export const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Aperçu sûr d'une saisie pour un message d'erreur (une ligne, 40 caractères max). */
function apercu(v: string): string {
  const propre = v.replace(/\s+/g, " ").trim();
  return propre.length > 40 ? `${propre.slice(0, 40)}…` : propre;
}

export const moneyField = (label: string) =>
  z.string().transform((v, ctx) => {
    const n = parseMoney(v);
    if (n === null) {
      const detail = v.trim()
        ? `« ${apercu(v)} » n'est pas un montant entier valide.`
        : "ce montant est obligatoire.";
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${label} : ${detail} Saisissez un entier positif en FCFA, sans décimales ni signe — par exemple 2400000 ou 2 400 000.`,
      });
      return z.NEVER;
    }
    return n;
  });

export const optionalMoneyField = (label: string) =>
  z.string().transform((v, ctx) => {
    if (!v.trim()) return null;
    const n = parseMoney(v);
    if (n === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${label} : « ${apercu(v)} » n'est pas un montant entier valide. Saisissez un entier positif en FCFA, sans décimales ni signe — par exemple 100000 ou 100 000. Laissez le champ vide pour ne pas fixer de plafond.`,
      });
      return z.NEVER;
    }
    return n;
  });

/**
 * Durée en jours : entier strictement positif, facultatif (vide = non précisé).
 * Tolère les saisies copiées-collées : « 30 », « 30 jours », « 45j », « 45 jr ».
 * Refuse les décimales et les textes sans nombre (« une semaine ») sans jamais
 * transformer la valeur.
 */
export const durationDaysField = (label: string) =>
  z.string().transform((v, ctx) => {
    if (!v.trim()) return null;
    const s = v
      .normalize("NFKC")
      .replace(/[\s\u200B-\u200F\u2060\uFEFF\u00AD]/g, "")
      .toLowerCase()
      .replace(/(?:jours?|jrs?|jr|j)$/, "");
    const n = /^\d{1,5}$/.test(s) ? Number(s) : NaN;
    if (!Number.isSafeInteger(n) || n <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${label} : « ${apercu(v)} » n'est pas une durée valide. Saisissez un nombre entier de jours — par exemple 15, 30 ou 45 jours.`,
      });
      return z.NEVER;
    }
    return n;
  });

/** Année facultative : 4 chiffres, entre 1951 et 2099 (identique à l'ancienne règle). */
export const yearField = (label: string) =>
  z.string().transform((v, ctx) => {
    if (!v.trim()) return null;
    const s = v
      .normalize("NFKC")
      .replace(/[\s\u200B-\u200F\u2060\uFEFF\u00AD]/g, "");
    const n = /^\d{4}$/.test(s) ? Number(s) : NaN;
    if (!Number.isSafeInteger(n) || n <= 1950 || n >= 2100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${label} : « ${apercu(v)} » n'est pas une année valide. Saisissez 4 chiffres — par exemple 2023.`,
      });
      return z.NEVER;
    }
    return n;
  });

export const dateField = z.string().transform((v, ctx) => {
  const d = new Date(v);
  if (!v || Number.isNaN(d.getTime())) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Date invalide." });
    return z.NEVER;
  }
  return d;
});

/** Convertit un FormData en objet simple (les fichiers sont exclus : ils partent à part). */
export const formObject = (fd: FormData) =>
  Object.fromEntries([...fd.entries()].filter((e): e is [string, string] => typeof e[1] === "string"));
