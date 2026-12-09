import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const card = readFileSync("src/components/operation-card.tsx", "utf8");
const vehiclePage = readFileSync("src/app/vehicules/[slug]/page.tsx", "utf8");
const catalogue = readFileSync("src/app/vehicules/page.tsx", "utf8");

describe("bouton d'investissement sur la carte produit", () => {
  it("affiche « Investir maintenant » quand le financement est ouvert et qu'il reste à financer", () => {
    expect(card).toContain('label: "Investir maintenant"');
    expect(card).toContain('op.status === "FUNDING_OPEN" && remaining > 0n');
  });
  it("affiche un statut d'attente quand l'opération est seulement publiée", () => {
    expect(card).toContain('label: "Financement bientôt ouvert"');
    expect(card).toContain('op.status === "PUBLISHED"');
  });
  it("affiche toujours un appel à l'action sur la carte", () => {
    expect(card).toContain('label: "Voir le projet"');
    expect(card).toContain("{cta.label}");
  });
});

describe("bloc d'investissement sur la page du véhicule", () => {
  it("le formulaire complet n'apparaît que si le financement est ouvert", () => {
    expect(vehiclePage).toContain('op.status === "FUNDING_OPEN" && (');
    expect(vehiclePage).toContain("<InvestForm");
  });
  it("un message explicite s'affiche quand l'opération est publiée sans financement ouvert", () => {
    expect(vehiclePage).toContain('op.status === "PUBLISHED" && (');
    expect(vehiclePage).toContain("financement n&apos;est pas encore ouvert");
  });
  it("le catalogue garde le filtre financement ouvert", () => {
    expect(catalogue).toContain('ouvertes: { label: "Financement ouvert", statuses: ["FUNDING_OPEN", "PUBLISHED"] }');
  });
});
