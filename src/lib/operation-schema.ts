// Validation du formulaire « Véhicule + création d'opération » — partagé entre
// l'action serveur (src/app/actions/admin.ts) et les tests : le test importe la
// validation de production, sans aucune duplication de logique.
import { z } from "zod";
import type { ExpenseCategory } from "@/lib/domain/enums";
import { EXPENSE_CATEGORY_LABELS } from "@/lib/labels";
import { parseMoney } from "@/lib/money";
import { DomainError } from "@/lib/errors";
import { str } from "@/lib/actions";
import { durationDaysField, formObject, moneyField, optionalMoneyField, yearField } from "@/lib/validation";
import { normalizePhotoUrl, type OperationInput } from "@/lib/services/operations";

export const BUDGET_CATEGORIES = ["ACQUISITION", "TRANSPORT", "PARTS", "LABOR", "ADMIN_FEES", "OTHER"] as const satisfies readonly ExpenseCategory[];

// Les libellés reprennent exactement les intitulés visibles dans le formulaire
// (src/components/operation-form.tsx) : chaque message d'erreur nomme le champ
// concerné avec les mêmes mots que l'utilisateur lit à l'écran.
export const operationSchema = z.object({
  title: z.string().trim().min(3, "Titre requis (3 caractères au minimum)").max(120),
  description: z.string().trim().min(10, "Description requise (10 caractères au minimum)"),
  risks: z.string().trim().min(10, "Les risques doivent être décrits (10 caractères au minimum)"),
  make: z.string().trim().min(1, "Marque requise"),
  model: z.string().trim().min(1, "Modèle requis"),
  year: yearField("Année"),
  condition: z.string().trim().min(1, "État requis"),
  damageDescription: z.string().trim().min(1, "Description des dommages requise"),
  location: z.string().trim().min(1, "Localisation requise"),
  photos: z.string().optional().transform((v, ctx) => {
    const links = (v ?? "").split(/\s+/).filter(Boolean);
    if (links.length > 12) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "12 photos maximum." });
    try {
      return [...new Set(links.map(normalizePhotoUrl))].slice(0, 12);
    } catch (e) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: e instanceof Error ? e.message : "Lien invalide." });
      return z.NEVER;
    }
  }),
  companyContribution: moneyField("Contribution de l'entreprise (E)"),
  investorTarget: moneyField("Montant recherché auprès des particuliers"),
  minInvestment: moneyField("Minimum par investissement"),
  maxPerInvestor: optionalMoneyField("Plafond par investisseur"),
  estimatedDurationDays: durationDaysField("Durée estimée"),
});

/** Détail du budget prévisionnel : lignes saisies, montants entiers en FCFA. */
export function parseBudgetLines(fd: FormData): OperationInput["budgetLines"] {
  return BUDGET_CATEGORIES.flatMap((category) => {
    const raw = str(fd, `budget_${category}`);
    if (!raw) return [];
    const amount = parseMoney(raw);
    if (amount === null)
      throw new DomainError(
        "INVALID",
        `Budget « ${EXPENSE_CATEGORY_LABELS[category]} » : « ${raw.trim().slice(0, 40)} » n'est pas un montant entier valide. Saisissez un entier positif en FCFA (ex. 300000), ou laissez la ligne vide.`,
      );
    return amount > 0n ? [{ category, label: EXPENSE_CATEGORY_LABELS[category], amount }] : [];
  });
}

/** Prépare l'entrée complète du service : montants en BigInt, budget = E + montant recherché. */
export function parseOperation(fd: FormData): OperationInput {
  const d = operationSchema.parse(formObject(fd));
  const budgetLines = parseBudgetLines(fd);
  return { ...d, acquisitionBudget: d.companyContribution + d.investorTarget, budgetLines };
}
