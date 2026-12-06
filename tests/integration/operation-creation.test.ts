// Recette complète du parcours « création d'opération » : validation du
// formulaire (formats réels saisis par l'utilisateur) puis création par le
// service sur une vraie base SQLite, comme sur le VPS. Prouve que les valeurs
// acceptées sont correctement persistées et que les échecs ne créent rien.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { photosOf } from "@/lib/domain/photos";
import { parseOperation } from "@/lib/operation-schema";
import { createOperation } from "@/lib/services/operations";
import { makeUser, resetDb } from "./helpers";

function fd(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.append(k, v);
  return f;
}

const formulaireComplet = {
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

let admin: Awaited<ReturnType<typeof makeUser>>;

beforeEach(async () => {
  await resetDb();
  admin = await makeUser("ADMIN");
});

describe("création d'opération — bout en bout (formulaire → base)", () => {
  it("montants entiers sans séparateurs : l'opération est créée et persistée à l'identique", async () => {
    const input = parseOperation(fd(formulaireComplet));
    const op = await createOperation(admin, input);
    const lu = await prisma.operation.findUniqueOrThrow({ where: { id: op.id }, include: { vehicle: true, budgetLines: true } });
    expect(lu.companyContribution).toBe(2400000n);
    expect(lu.investorTarget).toBe(1600000n);
    expect(lu.minInvestment).toBe(5000n);
    expect(lu.acquisitionBudget).toBe(4000000n);
    expect(lu.estimatedDurationDays).toBe(30);
    expect(lu.status).toBe("DRAFT");
    expect(lu.vehicle.make).toBe("Toyota");
    expect(photosOf(lu.vehicle)).toEqual([]);
    expect(lu.budgetLines).toHaveLength(0);
  });

  it("montants avec espaces et virgules de milliers, suffixe FCFA, durée « 45 jours » : valeurs exactes en base", async () => {
    const input = parseOperation(
      fd({
        ...formulaireComplet,
        companyContribution: "2 400 000 FCFA",
        investorTarget: "1,600,000",
        minInvestment: "5 000",
        estimatedDurationDays: "45 jours",
        year: "2023",
        maxPerInvestor: "100 000",
        photos: "https://exemple.com/avant.jpg\nhttps://exemple.com/cote.jpg",
      }),
    );
    const op = await createOperation(admin, input);
    const lu = await prisma.operation.findUniqueOrThrow({ where: { id: op.id }, include: { vehicle: true } });
    expect(lu.companyContribution).toBe(2400000n);
    expect(lu.investorTarget).toBe(1600000n);
    expect(lu.minInvestment).toBe(5000n);
    expect(lu.maxPerInvestor).toBe(100000n);
    expect(lu.estimatedDurationDays).toBe(45);
    expect(lu.vehicle.year).toBe(2023);
    expect(photosOf(lu.vehicle)).toEqual(["https://exemple.com/avant.jpg", "https://exemple.com/cote.jpg"]);
  });

  it("budget détaillé conforme : les lignes sont persistées et la somme égale le budget", async () => {
    const input = parseOperation(
      fd({
        ...formulaireComplet,
        budget_ACQUISITION: "2 000 000",
        budget_TRANSPORT: "300 000",
        budget_PARTS: "1 000 000",
        budget_LABOR: "500 000",
        budget_ADMIN_FEES: "150 000",
        budget_OTHER: "50 000",
      }),
    );
    const op = await createOperation(admin, input);
    const lignes = await prisma.budgetLine.findMany({ where: { operationId: op.id } });
    expect(lignes).toHaveLength(6);
    expect(lignes.reduce((a, l) => a + l.amount, 0n)).toBe(4000000n);
    expect(lignes.find((l) => l.category === "TRANSPORT")?.amount).toBe(300000n);
  });

  it("budget détaillé incohérent : rien n'est créé en base", async () => {
    const avant = await prisma.operation.count();
    const input = {
      ...parseOperation(fd({ ...formulaireComplet, budget_ACQUISITION: "2 000 000", budget_PARTS: "1 500 000" })),
    };
    expect(input.budgetLines.reduce((a, l) => a + l.amount, 0n)).toBe(3500000n);
    await expect(createOperation(admin, input)).rejects.toThrowError(/somme des lignes de budget \(3 500 000 FCFA\)/);
    expect(await prisma.operation.count()).toBe(avant);
    expect(await prisma.vehicle.count()).toBe(0);
  });

  it("montant décimal refusé avant toute écriture (aucune opération ni véhicule créés)", async () => {
    expect(() => parseOperation(fd({ ...formulaireComplet, companyContribution: "2400000.00" }))).toThrowError(/entier positif en FCFA/);
    expect(await prisma.operation.count()).toBe(0);
    expect(await prisma.vehicle.count()).toBe(0);
  });

  it("double création du même formulaire : deux opérations distinctes, slugs différents, aucune erreur de contrainte", async () => {
    const op1 = await createOperation(admin, parseOperation(fd(formulaireComplet)));
    const op2 = await createOperation(admin, parseOperation(fd(formulaireComplet)));
    expect(op1.id).not.toBe(op2.id);
    expect(op1.slug).not.toBe(op2.slug);
    expect(await prisma.operation.count()).toBe(2);
  });
});
