// Saisie intelligente — profils de formulaires.
//
// Un profil décrit simplement : quels champs remplir (attribut name exact du
// formulaire EXISTANT), leur type et les libellés/synonymes à reconnaître.
// Le moteur est générique : pour l'étendre à un autre formulaire (dépôts,
// retraits, investisseurs, agents…), il suffit d'écrire un nouveau profil —
// aucun code moteur à modifier.
import { EXPENSE_CATEGORY_LABELS } from "@/lib/labels";
import type { ChampProfil, ProfilSaisie } from "./types";

/** Champs du formulaire « véhicule + création d'opération »
 *  (src/components/operation-form.tsx — le moteur ne crée AUCUN champ
 *  parallèle, il pré-remplit les champs existants). */
export const PROFIL_OPERATION: ProfilSaisie = {
  id: "operation",
  libelle: "Création d'opération (véhicule, fiche, financement)",
  champPhotos: "photos",
  champs: [
    { champ: "make", libelle: "Marque", type: "texte", requis: true, couperVirgule: true,
      synonymes: ["marque", "fabricant", "constructeur"] },
    { champ: "model", libelle: "Modèle", type: "texte", requis: true, couperVirgule: true,
      synonymes: ["modele", "type de vehicule", "gamme"] },
    { champ: "year", libelle: "Année", type: "annee",
      synonymes: ["annee", "millesime", "annee de mise en circulation", "mise en circulation"] },
    { champ: "condition", libelle: "État", type: "texte", requis: true,
      synonymes: ["etat", "etat general", "condition"] },
    { champ: "location", libelle: "Localisation", type: "texte", requis: true,
      // « ville » et « pays » sont volontairement exclus : trop génériques
      // (« en ville » créerait un faux libellé et une mauvaise valeur).
      synonymes: ["localisation", "emplacement", "se trouve", "situe", "situee"] },
    { champ: "damageDescription", libelle: "Description des dommages", type: "texte-long", requis: true,
      synonymes: ["dommages", "description des dommages", "degats", "degats constates", "avaries", "etat du vehicule"] },
    { champ: "title", libelle: "Titre", type: "texte", requis: true,
      synonymes: ["titre", "intitule"] },
    { champ: "description", libelle: "Description", type: "texte-long", requis: true,
      synonymes: ["description", "presentation"] },
    { champ: "risks", libelle: "Risques spécifiques", type: "texte-long", requis: true,
      synonymes: ["risques", "risques specifiques", "risque"] },
    { champ: "estimatedDurationDays", libelle: "Durée estimée (jours)", type: "duree",
      synonymes: ["duree", "duree estimee", "duree prevue", "delai", "delai estime", "nombre de jours", "durer"] },
    { champ: "companyContribution", libelle: "Contribution de l'entreprise (E)", type: "montant", requis: true,
      synonymes: ["contribution de l entreprise", "apport de l entreprise", "part de l entreprise", "contribution entreprise", "apport entreprise", "fonds propres", "part entreprise"] },
    { champ: "investorTarget", libelle: "Montant recherché auprès des particuliers", type: "montant", requis: true,
      synonymes: ["montant recherche", "montant recherche aupres des particuliers", "montant a collecter", "montant collecte", "montant demande", "collecte aupres des particuliers", "somme recherchee"] },
    { champ: "minInvestment", libelle: "Minimum par investissement", type: "montant", requis: true,
      synonymes: ["minimum par investissement", "investissement minimum", "minimum d investissement", "ticket minimum", "ticket d entree", "mise minimum", "minimum"] },
    { champ: "maxPerInvestor", libelle: "Plafond par investisseur", type: "montant",
      synonymes: ["plafond par investisseur", "plafond d investissement", "investissement maximum", "maximum par investisseur", "plafond"] },
    // Champ interne : le budget total n'est pas un champ du formulaire
    // (total = contribution + montant recherché, calculé par le serveur) ;
    // il sert uniquement aux contrôles de cohérence et aux suggestions.
    { champ: "__budgetTotal", libelle: "Budget total (indicatif)", type: "montant", interne: true,
      synonymes: ["budget total", "budget previsionnel", "budget global", "budget"] },
    ...(
      [
        ["ACQUISITION", ["acquisition", "achat du vehicule", "achat de la voiture", "cout d achat", "prix d achat", "achat"]],
        ["TRANSPORT", ["transport", "convoyage", "acheminement", "convoyage du vehicule"]],
        ["PARTS", ["pieces", "pieces detachees", "pieces de rechange", "piece"]],
        ["LABOR", ["main d oeuvre", "main oeuvre", "salaire mecanicien", "mecanicien", "mo"]],
        ["ADMIN_FEES", ["frais administratifs", "frais admin", "frais de dossier", "frais de formalites", "formalites"]],
        ["OTHER", ["divers", "marge de securite", "imprevus", "divers et imprevus"]],
      ] as Array<[keyof typeof EXPENSE_CATEGORY_LABELS, string[]]>
    ).map(([categorie, synonymes]) => ({
      champ: `budget_${categorie}`,
      libelle: `Budget · ${EXPENSE_CATEGORY_LABELS[categorie]}`,
      type: "montant" as const,
      budgetLigne: categorie as string,
      synonymes,
    })),
  ],
};

/** Registre des profils connus — point d'entrée unique du composant client. */
export const PROFILS: Record<string, ProfilSaisie> = {
  operation: PROFIL_OPERATION,
};
