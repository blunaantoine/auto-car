// Audit du formulaire « véhicule + création d'opération » : chaque scénario
// demandé est vérifié contre le schéma EXACT utilisé par l'action serveur
// (src/lib/operation-schema.ts). Aucun doublon de logique : le test importe
// la validation de production.
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { operationSchema, parseOperation } from "@/lib/operation-schema";
import { formObject } from "@/lib/validation";

function fd(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.append(k, v);
  return f;
}

function erreurs(entries: Record<string, string>): Record<string, string> {
  try {
    operationSchema.parse(formObject(fd(entries)));
  } catch (e) {
    if (e instanceof ZodError) return Object.fromEntries(e.issues.map((i) => [i.path.join("."), i.message]));
    throw e;
  }
  throw new Error("la saisie aurait dû être rejetée");
}

const valide = {
  title: "Toyota Hilux accidentée — Lomé",
  description: "Véhicule accidenté à l'avant, réparation complète avant revente.",
  risks: "Surcoût des pièces, retard d'acheminement du port.",
  make: "Toyota",
  model: "Hilux",
  year: "",
  condition: "Accidenté",
  damageDescription: "Capot et pare-chocs à remplacer.",
  location: "Lomé",
  photos: "",
  companyContribution: "2400000",
  investorTarget: "1600000",
  minInvestment: "5000",
  maxPerInvestor: "",
  estimatedDurationDays: "30",
};

describe("création d'opération — montants", () => {
  it("scénario 1 : montants entiers sans séparateurs acceptés (2400000 / 1600000 / 5000)", () => {
    const d = operationSchema.parse(formObject(fd(valide)));
    expect(d.companyContribution).toBe(2400000n);
    expect(d.investorTarget).toBe(1600000n);
    expect(d.minInvestment).toBe(5000n);
  });

  it("scénario 2 : montants avec espaces de milliers acceptés, valeur inchangée", () => {
    const d = operationSchema.parse(
      formObject(fd({ ...valide, companyContribution: "2 400 000", investorTarget: "1 600 000", minInvestment: "5 000" })),
    );
    expect(d.companyContribution).toBe(2400000n);
    expect(d.investorTarget).toBe(1600000n);
    expect(d.minInvestment).toBe(5000n);
  });

  it("montants avec virgules de milliers acceptés (2,400,000)", () => {
    const d = operationSchema.parse(
      formObject(fd({ ...valide, companyContribution: "2,400,000", investorTarget: "1,600,000", minInvestment: "5,000" })),
    );
    expect(d.companyContribution).toBe(2400000n);
    expect(d.investorTarget).toBe(1600000n);
    expect(d.minInvestment).toBe(5000n);
  });

  it("copier-coller avec suffixe « FCFA » accepté", () => {
    const d = operationSchema.parse(
      formObject(fd({ ...valide, companyContribution: "2 400 000 FCFA", investorTarget: "1 600 000 FCFA" })),
    );
    expect(d.companyContribution).toBe(2400000n);
    expect(d.investorTarget).toBe(1600000n);
  });

  it("montant décimal refusé sans modification silencieuse (2400000.00)", () => {
    const e = erreurs({ ...valide, companyContribution: "2400000.00" });
    expect(e.companyContribution).toContain("Contribution de l'entreprise (E)");
    expect(e.companyContribution).toContain("2400000.00");
    expect(e.companyContribution).toContain("entier positif en FCFA");
  });

  it("montants négatifs et non numériques refusés avec un message précis", () => {
    const e1 = erreurs({ ...valide, investorTarget: "-1600000" });
    expect(e1.investorTarget).toContain("Montant recherché auprès des particuliers");
    const e2 = erreurs({ ...valide, investorTarget: "beaucoup" });
    expect(e2.investorTarget).toContain("beaucoup");
  });

  it("champ montant laissé vide : message « obligatoire » et non « invalide »", () => {
    const e = erreurs({ ...valide, companyContribution: "" });
    expect(e.companyContribution).toContain("obligatoire");
  });

  it("plafond facultatif : vide accepté (null), valeur invalide refusée", () => {
    const d = operationSchema.parse(formObject(fd({ ...valide, maxPerInvestor: "100 000" })));
    expect(d.maxPerInvestor).toBe(100000n);
    const e = erreurs({ ...valide, maxPerInvestor: "100,000.50" });
    expect(e.maxPerInvestor).toContain("Plafond par investisseur");
  });
});

describe("création d'opération — durée et année", () => {
  it("scénarios 3 et 4 : durées 30 et 45 acceptées, y compris « 45 jours » et « 45j »", () => {
    expect(operationSchema.parse(formObject(fd(valide))).estimatedDurationDays).toBe(30);
    expect(operationSchema.parse(formObject(fd({ ...valide, estimatedDurationDays: "45" }))).estimatedDurationDays).toBe(45);
    expect(operationSchema.parse(formObject(fd({ ...valide, estimatedDurationDays: "45 jours" }))).estimatedDurationDays).toBe(45);
    expect(operationSchema.parse(formObject(fd({ ...valide, estimatedDurationDays: "45j" }))).estimatedDurationDays).toBe(45);
    expect(operationSchema.parse(formObject(fd({ ...valide, estimatedDurationDays: "60 jr" }))).estimatedDurationDays).toBe(60);
    expect(operationSchema.parse(formObject(fd({ ...valide, estimatedDurationDays: "15" }))).estimatedDurationDays).toBe(15);
    expect(operationSchema.parse(formObject(fd({ ...valide, estimatedDurationDays: "90 jours" }))).estimatedDurationDays).toBe(90);
  });

  it("durée vide acceptée (indicative), durée nulle, négative ou textuelle refusée", () => {
    expect(operationSchema.parse(formObject(fd({ ...valide, estimatedDurationDays: "" }))).estimatedDurationDays).toBeNull();
    const e0 = erreurs({ ...valide, estimatedDurationDays: "0" });
    expect(e0.estimatedDurationDays).toContain("Durée estimée");
    const e1 = erreurs({ ...valide, estimatedDurationDays: "-5" });
    expect(e1.estimatedDurationDays).toContain("-5");
    const e2 = erreurs({ ...valide, estimatedDurationDays: "une semaine" });
    expect(e2.estimatedDurationDays).toContain("une semaine");
    const e3 = erreurs({ ...valide, estimatedDurationDays: "30,5" });
    expect(e3.estimatedDurationDays).toContain("30,5");
  });

  it("année vide acceptée, année « 2023 » acceptée, année « 12 » refusée", () => {
    expect(operationSchema.parse(formObject(fd({ ...valide, year: "2023" }))).year).toBe(2023);
    const e = erreurs({ ...valide, year: "12" });
    expect(e.year).toContain("Année");
    expect(operationSchema.parse(formObject(fd({ ...valide, year: "" }))).year).toBeNull();
  });
});

describe("création d'opération — champs obligatoires et photos", () => {
  it("scénario 5 : champ obligatoire manquant → erreur nommée pour chaque champ concerné", () => {
    const e = erreurs({ ...valide, make: "", title: "ab", description: "court" });
    expect(Object.keys(e)).toEqual(expect.arrayContaining(["make", "title", "description"]));
    expect(e.make).toBe("Marque requise");
  });

  it("scénario 11 : liens de photos acceptés, doublons retirés, lien non http refusé", () => {
    const d = operationSchema.parse(
      formObject(fd({ ...valide, photos: "https://exemple.com/a.jpg\nhttps://exemple.com/b.jpg\nhttps://exemple.com/a.jpg" })),
    );
    expect(d.photos).toEqual(["https://exemple.com/a.jpg", "https://exemple.com/b.jpg"]);
    const e = erreurs({ ...valide, photos: "ftp://exemple.com/a.jpg" });
    expect(e.photos).toContain("http");
  });

  it("plus de 12 liens photos refusés", () => {
    const links = Array.from({ length: 13 }, (_, i) => `https://exemple.com/p${i}.jpg`).join("\n");
    const e = erreurs({ ...valide, photos: links });
    expect(e.photos).toContain("12 photos maximum");
  });
});

describe("création d'opération — cohérences budgétaires (parseOperation complet)", () => {
  it("scénario 13 : sans budget détaillé, acquisitionBudget = E + montant recherché", () => {
    const d = parseOperation(fd(valide));
    expect(d.acquisitionBudget).toBe(4000000n);
    expect(d.budgetLines).toEqual([]);
  });

  it("scénario 12 : budget détaillé dont la somme égale le budget total accepté", () => {
    const d = parseOperation(
      fd({ ...valide, budget_ACQUISITION: "2 000 000", budget_TRANSPORT: "300 000", budget_PARTS: "1 000 000", budget_LABOR: "500 000", budget_ADMIN_FEES: "150 000", budget_OTHER: "50 000" }),
    );
    expect(d.acquisitionBudget).toBe(4000000n);
    expect(d.budgetLines).toHaveLength(6);
    expect(d.budgetLines.reduce((a, l) => a + l.amount, 0n)).toBe(4000000n);
  });

  it("budget détaillé dont la somme diffère : les lignes sont acceptées ici, le rejet se fait à la création (voir test d'intégration)", () => {
    const d = parseOperation(fd({ ...valide, budget_ACQUISITION: "2 000 000", budget_PARTS: "1 500 000" }));
    expect(d.budgetLines).toHaveLength(2);
    expect(d.budgetLines.reduce((a, l) => a + l.amount, 0n)).toBe(3500000n);
  });

  it("ligne de budget invalide → DomainError nommant le poste et la valeur", () => {
    expect(() => parseOperation(fd({ ...valide, budget_TRANSPORT: "abc" }))).toThrowError(/Budget « Transport »/);
    expect(() => parseOperation(fd({ ...valide, budget_TRANSPORT: "0" }))).not.toThrow(); // zéro : ligne ignorée
  });
});
