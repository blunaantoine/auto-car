// Saisie intelligente — profil « opération » : contrôles de cohérence
// budgétaire. La règle métier fait foi côté serveur (createOperation refuse
// un détail dont la somme diffère du budget) : ici, on ne corrigera JAMAIS
// un chiffre — on alerte AVANT l'enregistrement et l'humain tranche.
import { formatMoney } from "@/lib/money";
import type { Detection, ResultatAnalyse } from "./types";
import { formaterPourChamp } from "./montants";
import { analyserTexte } from "./moteur";
import { PROFIL_OPERATION } from "./profils";

/** Valeur confirmée d'un champ (null sinon) — seules les valeurs confirmées
 *  participent aux contrôles : une suggestion douteuse ne déclenche jamais
 *  une fausse contradiction. */
function confirmee(r: ResultatAnalyse, champ: string): Detection | null {
  const c = [...r.champs, ...r.internes].find((x) => x.champ === champ);
  return c && c.statut === "confirme" ? (c.candidats[0] ?? null) : null;
}

/** Ajoute une suggestion DÉDUITE du texte (ex. budget total − contribution),
 *  toujours marquée « incertain » et « calculée » : l'humain vérifie. */
function suggerrerDeduction(r: ResultatAnalyse, champ: string, valeur: bigint, explication: string): void {
  const c = r.champs.find((x) => x.champ === champ);
  if (!c || c.candidats.length > 0) return; // jamais au milieu d'un conflit existant
  c.candidats.push({
    valeur: formaterPourChamp(valeur),
    brut: explication,
    contexte: "Valeur déduite du texte, pas écrite telle quelle — vérifiez avant d'appliquer.",
    confiance: "incertain",
    classe: "reel",
    nombre: valeur,
    calcule: true,
  });
  c.statut = "incertain";
}

/** Contrôles de cohérence du financement de l'opération. */
function coherenceBudget(r: ResultatAnalyse): void {
  const e = confirmee(r, "companyContribution")?.nombre ?? null;
  const cible = confirmee(r, "investorTarget")?.nombre ?? null;
  const total = confirmee(r, "__budgetTotal")?.nombre ?? null;
  const min = confirmee(r, "minInvestment")?.nombre ?? null;
  const plafond = confirmee(r, "maxPerInvestor")?.nombre ?? null;

  const lignes = r.champs
    .filter((c) => c.budgetLigne && c.statut === "confirme")
    .map((c) => ({ libelle: c.libelle, montant: c.candidats[0].nombre as bigint }));
  const sommeLignes = lignes.reduce((a, l) => a + l.montant, 0n);
  const budgetCalcule = e !== null && cible !== null ? e + cible : null;

  if (total !== null) {
    r.alertes.push({ tonalite: "info", message: `Budget total détecté dans le texte : ${formatMoney(total)}.` });
  }
  if (total !== null && budgetCalcule !== null && total !== budgetCalcule) {
    r.alertes.push({
      tonalite: "avertissement",
      message: `Incohérence : le budget total annoncé (${formatMoney(total)}) ne correspond pas à la somme « contribution de l'entreprise (${formatMoney(e!)}) + montant recherché (${formatMoney(cible!)}) » = ${formatMoney(budgetCalcule)}. Aucun chiffre n'a été modifié — vérifiez avant d'enregistrer.`,
    });
  }
  if (lignes.length > 0 && budgetCalcule !== null) {
    if (sommeLignes !== budgetCalcule) {
      r.alertes.push({
        tonalite: "avertissement",
        message: `La somme des postes de budget détectés (${lignes.length}/6 — ${formatMoney(sommeLignes)}) ne correspond pas au budget prévisionnel (${formatMoney(budgetCalcule)}). L'enregistrement sera refusé tant que le détail ne sera pas corrigé — aucune valeur n'a été ajustée.`,
      });
    } else {
      r.alertes.push({ tonalite: "info", message: `Détail du budget cohérent : ${formatMoney(sommeLignes)} = budget total.` });
    }
  }
  if (lignes.length > 0 && lignes.length < 6) {
    r.alertes.push({
      tonalite: "info",
      message: `Postes de budget détectés : ${lignes.length}/6 (${lignes.map((l) => l.libelle.replace("Budget · ", "")).join(", ")}). Complétez les postes manquants si nécessaire.`,
    });
  }
  if (min !== null && cible !== null && min > cible) {
    r.alertes.push({
      tonalite: "avertissement",
      message: `Le minimum par investissement (${formatMoney(min)}) dépasse le montant recherché (${formatMoney(cible)}) — le serveur refusera l'enregistrement.`,
    });
  }
  if (plafond !== null && min !== null && plafond < min) {
    r.alertes.push({
      tonalite: "avertissement",
      message: `Le plafond par investisseur (${formatMoney(plafond)}) est inférieur au minimum (${formatMoney(min)}) — le serveur refusera l'enregistrement.`,
    });
  }
  // Déductions transparentes (jamais appliquées automatiquement) : si le
  // texte donne le total et UN des deux termes, l'autre est proposé comme
  // suggestion à vérifier, avec le détail du calcul.
  if (total !== null && e !== null && cible === null) {
    suggerrerDeduction(r, "investorTarget", total - e, `calculé : ${formatMoney(total)} (budget total) − ${formatMoney(e)} (contribution)`);
    r.alertes.push({
      tonalite: "info",
      message: `Montant recherché déduit du texte : ${formatMoney(total - e)} (${formatMoney(total)} − ${formatMoney(e)}) — vérifiez ce calcul avant de l'appliquer.`,
    });
  }
  if (total !== null && cible !== null && e === null) {
    suggerrerDeduction(r, "companyContribution", total - cible, `calculé : ${formatMoney(total)} (budget total) − ${formatMoney(cible)} (montant recherché)`);
    r.alertes.push({
      tonalite: "info",
      message: `Contribution de l'entreprise déduite du texte : ${formatMoney(total - cible)} (${formatMoney(total)} − ${formatMoney(cible)}) — vérifiez ce calcul avant de l'appliquer.`,
    });
  }
}

/** Analyse un texte pour le formulaire « véhicule + création d'opération ». */
export function analyserOperation(texte: string): ResultatAnalyse {
  const r = analyserTexte(texte, PROFIL_OPERATION);
  coherenceBudget(r);
  return r;
}
