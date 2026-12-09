import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const route = readFileSync("src/app/api/ai/analyze-vehicle/route.ts", "utf8");
const analyseur = readFileSync("src/components/ai-vehicle-analyzer.tsx", "utf8");
const formulaire = readFileSync("src/components/operation-form.tsx", "utf8");
const envExemple = readFileSync(".env.example", "utf8");

describe("analyse IA des photos de véhicule — route serveur", () => {
  it("est protégée par la permission de gestion des opérations", () => {
    expect(route).toContain('can(user.role as Role, "operations.manage")');
    expect(route).toContain("getCurrentUser()");
    expect(route).toContain("status: 403");
  });
  it("est inerte tant qu'aucune clé d'API n'est configurée (503 explicite)", () => {
    expect(route).toContain("process.env.AI_API_KEY");
    expect(route).toContain("status: 503");
    expect(route).toContain("AI_API_URL");
    expect(route).toContain("glm-4.5v");
  });
  it("accepte 1 à 3 images en data URL et borne leur taille", () => {
    expect(route).toContain('.max(3, "3 photos maximum.")');
    expect(route).toContain("data:image/");
    expect(route).toContain("TAILLE_MAX_IMAGE");
  });
  it("exige une réponse JSON structurée et filtre les champs vides", () => {
    expect(route).toContain('"make"');
    expect(route).toContain('"damageDescription"');
    expect(route).toContain('"risks"');
    expect(route).toContain("filter(([, v]) => v && v.trim())");
    // Aucune donnée inventée sur l'identité du véhicule.
    expect(route).toContain("N'invente pas une plaque d'immatriculation");
  });
});

describe("analyse IA des photos de véhicule — composant de pré-remplissage", () => {
  it("complète uniquement les champs vides du formulaire d'opération", () => {
    expect(analyseur).toContain("if (champ.value.trim()) continue;");
    expect(analyseur).toContain('new Event("input", { bubbles: true })');
    for (const champ of ["make", "model", "year", "condition", "damageDescription", "title", "description", "risks"]) {
      expect(analyseur).toContain(`"${champ}"`);
    }
  });
  it("redimensionne les photos avant l'envoi et borne leur nombre", () => {
    expect(analyseur).toContain("createImageBitmap");
    expect(analyseur).toContain("MAX_PHOTOS = 3");
    expect(analyseur).toContain("TAILLE_MAX = 1280");
  });
  it("est intégré au formulaire d'ajout d'opération (création uniquement)", () => {
    expect(formulaire).toContain("import { AiVehicleAnalyzer }");
    expect(formulaire).toContain("{!op && <AiVehicleAnalyzer />}");
  });
  it("supporte un délai configurable pour l'inférence locale sur CPU", () => {
    expect(route).toContain("process.env.AI_TIMEOUT_MS");
    expect(route).toContain("180_000");
  });
  it("la configuration est documentée dans .env.example", () => {
    expect(envExemple).toContain("AI_API_KEY");
    expect(envExemple).toContain("AI_API_URL");
    expect(envExemple).toContain("AI_MODEL");
  });
});
