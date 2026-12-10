// Saisie intelligente — audit du composant et de l'intégration (cas n° 16 de
// la mission : le pré-remplissage n'efface jamais une saisie existante).
// Le composant est client : comme pour l'analyseur photo IA, on audite le
// source de production directement (pas de duplication de logique).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const composant = readFileSync("src/components/saisie-intelligente.tsx", "utf8");
const formulaire = readFileSync("src/components/operation-form.tsx", "utf8");
const analyseurPhoto = readFileSync("src/components/ai-vehicle-analyzer.tsx", "utf8");
const moteur = ["types", "texte", "montants", "dictionnaire", "detection", "profils", "moteur", "operation", "index"]
  .map((f) => readFileSync(`src/lib/saisie/${f}.ts`, "utf8"))
  .join("\n");

describe("saisie intelligente — composant : 16. ne jamais écraser une saisie existante", () => {
  it("seules les valeurs confirmées sont cochées par défaut et uniquement pour des champs vides", () => {
    expect(composant).toContain(`const estVide = !el || !el.value.trim();`);
    expect(composant).toContain(`nouvellesCoches[c.champ] = c.statut === "confirme" && estVide;`);
  });

  it("le remplacement d'une saisie existante est un acte volontaire, champ par champ", () => {
    expect(composant).toContain("Remplacer la saisie actuelle par la valeur sélectionnée");
    expect(composant).toContain("Remplir ce champ avec la valeur sélectionnée");
  });

  it("le pré-remplissage est annulable : restitution des valeurs précédentes", () => {
    expect(composant).toContain("Annuler le pré-remplissage");
    expect(composant).toContain("avant[c.champ] = el.value;");
  });

  it("chaque écriture déclenche l'événement input (brouillon local + BudgetCheck)", () => {
    expect(composant).toContain('new Event("input", { bubbles: true })');
  });

  it("les conflits exigent un choix humain : boutons radio, jamais de sélection automatique", () => {
    expect(composant).toContain(`type="radio"`);
    expect(composant).toContain("Conflit — à trancher");
  });

  it("les liens d'images ne sont ajoutés qu'après confirmation, sans doublon, 12 maximum", () => {
    expect(composant).toContain("cochesImages");
    expect(composant).toContain("[...new Set([...existants, ...liens])].slice(0, 12)");
  });
});

describe("saisie intelligente — intégration au formulaire d'opération", () => {
  it("est intégré au formulaire de création uniquement (pas en correction)", () => {
    expect(formulaire).toContain('import { SaisieIntelligente } from "./saisie-intelligente"');
    expect(formulaire).toContain('{!op && <SaisieIntelligente profilId="operation" />}');
  });

  it("17 (exigence). l'analyseur photo IA existant est préservé tel quel", () => {
    expect(analyseurPhoto).not.toContain("SaisieIntelligente");
    expect(formulaire).toContain("import { AiVehicleAnalyzer }");
    expect(formulaire).toContain("{!op && <AiVehicleAnalyzer />}");
  });

  it("aucun champ parallèle : le composant ne crée pas de name= supplémentaires, il remplit le formulaire existant", () => {
    expect(composant).toContain('elements.namedItem(nom)');
    expect(composant).not.toMatch(/<input[^>]*name="(make|model|year|condition)"/);
  });
});

describe("saisie intelligente — pureté du moteur (réutilisabilité)", () => {
  it("aucune dépendance serveur : pas de base de données, pas d'auth, pas d'appel réseau", () => {
    expect(moteur).not.toContain("@/lib/db");
    expect(moteur).not.toContain("@/lib/auth");
    expect(moteur).not.toContain("server-only");
    expect(moteur).not.toContain("fetch(");
    expect(moteur).not.toContain("analyze-vehicle");
  });

  it("les montants réutilisent la fonction de production parseMoney, sans duplication de règles", () => {
    expect(moteur).toContain('from "@/lib/money"');
  });
});
