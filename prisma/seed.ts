// Données de démonstration — développement uniquement.
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { readFileSync, existsSync } from "node:fs";
import type { Role } from "../src/lib/domain/enums";
import { getUserWallet } from "../src/lib/ledger/ledger";
import { creditDeposit } from "../src/lib/services/wallet";
import { invest } from "../src/lib/services/investment";
import {
  addExpense,
  createOperation,
  declareSale,
  publishUpdate,
  reviewExpense,
  transitionOperation,
  type OperationInput,
} from "../src/lib/services/operations";
import { claimSettlement, prepareClosure, validateClosure } from "../src/lib/services/closure";
import type { Actor } from "../src/lib/services/types";
import { addPaymentMethod } from "../src/lib/services/agents";
import { submitDeposit } from "../src/lib/services/deposits";

if (process.env.NODE_ENV === "production") throw new Error("Seed interdit en production.");

// tsx ne charge pas automatiquement le fichier .env (contrairement à next dev) :
// on l'lit manuellement pour que DATABASE_URL soit défini lors d'un simple `npm run db:seed`.
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const prisma = new PrismaClient();
const PASSWORD = process.env.SEED_PASSWORD || "Demo2026interglobe";

const COUNTRIES = [
  { code: "TG", name: "Togo", flag: "🇹🇬", dialCode: "+228", currency: "XOF", timezone: "Africa/Lome" },
  { code: "BJ", name: "Bénin", flag: "🇧🇯", dialCode: "+229", currency: "XOF", timezone: "Africa/Porto-Novo" },
  { code: "CI", name: "Côte d'Ivoire", flag: "🇨🇮", dialCode: "+225", currency: "XOF", timezone: "Africa/Abidjan" },
  { code: "SN", name: "Sénégal", flag: "🇸🇳", dialCode: "+221", currency: "XOF", timezone: "Africa/Dakar" },
  { code: "BF", name: "Burkina Faso", flag: "🇧🇫", dialCode: "+226", currency: "XOF", timezone: "Africa/Ouagadougou" },
  { code: "GH", name: "Ghana", flag: "🇬🇭", dialCode: "+233", currency: "GHS", timezone: "Africa/Accra" },
  { code: "CM", name: "Cameroun", flag: "🇨🇲", dialCode: "+237", currency: "XAF", timezone: "Africa/Douala" },
  { code: "FR", name: "France", flag: "🇫🇷", dialCode: "+33", currency: "EUR", timezone: "Europe/Paris", active: false },
];

async function user(email: string, firstName: string, lastName: string, role: Role, countryCode = "TG"): Promise<Actor> {
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const u = await prisma.user.upsert({
    where: { email },
    update: {},
    create: { email, firstName, lastName, role, countryCode, passwordHash, status: "ACTIVE", emailVerifiedAt: new Date(), city: "Lomé" },
  });
  await prisma.$transaction((tx) => getUserWallet(tx, u.id));
  // SQLite : le client généré type le champ en string — on rattache l'union du domaine.
  return { id: u.id, role: u.role as Role };
}

const op = (o: Partial<OperationInput> & Pick<OperationInput, "title" | "make" | "model">): OperationInput => ({
  description: "Véhicule acheté à un particulier après sinistre. Remise en état dans notre atelier partenaire, puis revente sur le marché local.",
  risks: "Dommages mécaniques cachés possibles derrière la face avant. Délai d'approvisionnement des pièces variable.",
  year: 2016,
  condition: "Accidenté — non roulant",
  damageDescription: "Choc avant : pare-chocs, capot, radiateur et optique droite à remplacer.",
  location: "Lomé",
  photos: [],
  acquisitionBudget: 1_500_000n,
  companyContribution: 1_000_000n,
  investorTarget: 500_000n,
  minInvestment: 2_500n,
  maxPerInvestor: null,
  estimatedDurationDays: 75,
  budgetLines: [
    { category: "ACQUISITION", label: "Acquisition", amount: 1_050_000n },
    { category: "PARTS", label: "Pièces", amount: 220_000n },
    { category: "LABOR", label: "Main-d'œuvre", amount: 120_000n },
    { category: "ADMIN_FEES", label: "Frais administratifs", amount: 40_000n },
    { category: "OTHER", label: "Marge de sécurité", amount: 70_000n },
  ],
  ...o,
});

async function main() {
  for (const c of COUNTRIES) await prisma.country.upsert({ where: { code: c.code }, update: {}, create: c });

  if (await prisma.operation.count()) {
    console.log("Base déjà initialisée : seed ignoré.");
    return;
  }

  const superAdmin = await user("super@interglobe.test", "Sika", "Mensah", "SUPER_ADMIN");
  const admin = await user("admin@interglobe.test", "Kodjo", "Agbeko", "ADMIN");
  const finance = await user("finance@interglobe.test", "Afi", "Lawson", "FINANCE");
  const finance2 = await user("finance2@interglobe.test", "Yao", "Kouassi", "FINANCE", "CI");
  const ama = await user("ama@interglobe.test", "Ama", "Dossou", "INVESTOR", "BJ");
  const koffi = await user("koffi@interglobe.test", "Koffi", "Adjovi", "INVESTOR");
  const awa = await user("awa@interglobe.test", "Awa", "Diallo", "INVESTOR", "SN");

  let ref = 1;
  for (const [u, amount] of [[ama, 900_000n], [koffi, 600_000n], [awa, 250_000n]] as const)
    await creditDeposit(finance, { userId: u.id, amount, externalReference: `SEED-MOMO-${ref++}`, reason: "Données de démonstration" });

  const key = () => `seed-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  const doInvest = (u: Actor, opId: string, amount: bigint) =>
    invest({ userId: u.id, operationId: opId, amount, idempotencyKey: key(), riskAccepted: true, termsVersion: "CG-2026-11-v1" });
  const open = async (id: string) => {
    for (const s of ["IN_REVIEW", "PUBLISHED", "FUNDING_OPEN"] as const) await transitionOperation(admin, id, s);
  };

  // 1. Opération clôturée reprenant l'exemple du cahier des charges (B = 600 000)
  const closed = await createOperation(admin, op({ title: "Toyota Corolla 2016 — Lomé", make: "Toyota", model: "Corolla" }));
  await open(closed.id);
  await doInvest(ama, closed.id, 300_000n);
  await doInvest(koffi, closed.id, 200_000n);
  for (const s of ["ACQUISITION", "REPAIR", "READY_FOR_SALE", "ON_SALE"] as const) await transitionOperation(admin, closed.id, s);
  for (const [category, label, amount] of [
    ["ACQUISITION", "Achat du véhicule", 1_050_000n],
    ["PARTS", "Pare-chocs, capot, radiateur, optique", 230_000n],
    ["LABOR", "Carrosserie et peinture", 120_000n],
    ["ADMIN_FEES", "Mutation et contrôle technique", 40_000n],
    ["SALE_FEES", "Annonces et commission de vente", 60_000n],
  ] as const) {
    const e = await addExpense(admin, closed.id, { category, label, amount, incurredAt: new Date(), supplier: "Fournisseur démo", documentRef: `FACT-${ref++}` });
    await reviewExpense(finance, e.id, "APPROVED");
  }
  await publishUpdate(admin, closed.id, "Réparation terminée", "Carrosserie refaite, véhicule passé au contrôle technique sans réserve.");
  await declareSale(admin, closed.id, 2_100_000n, new Date());
  await prepareClosure(finance, closed.id);
  await validateClosure(finance2, closed.id);
  const s = await prisma.investorSettlement.findFirstOrThrow({ where: { userId: koffi.id } });
  await claimSettlement(koffi.id, s.id);

  // 2. Opération en réparation
  const repair = await createOperation(admin, op({ title: "Hyundai Tucson 2017 — Cotonou", make: "Hyundai", model: "Tucson", year: 2017, location: "Cotonou", acquisitionBudget: 2_400_000n, companyContribution: 1_600_000n, investorTarget: 800_000n, budgetLines: [] }));
  await open(repair.id);
  await doInvest(ama, repair.id, 400_000n);
  await doInvest(awa, repair.id, 150_000n);
  await doInvest(koffi, repair.id, 250_000n);
  await transitionOperation(admin, repair.id, "ACQUISITION");
  const e1 = await addExpense(admin, repair.id, { category: "ACQUISITION", label: "Achat du véhicule", amount: 1_650_000n, incurredAt: new Date() });
  await reviewExpense(finance, e1.id, "APPROVED");
  await transitionOperation(admin, repair.id, "REPAIR");
  await addExpense(admin, repair.id, { category: "PARTS", label: "Kit embrayage", amount: 185_000n, incurredAt: new Date(), supplier: "Garage partenaire" });
  await publishUpdate(admin, repair.id, "Véhicule en atelier", "Le véhicule est arrivé à l'atelier. Les pièces sont commandées.");

  // 3. Opérations ouvertes au financement
  const o3 = await createOperation(admin, op({ title: "Peugeot 301 2018 — Lomé", make: "Peugeot", model: "301", year: 2018, acquisitionBudget: 1_800_000n, companyContribution: 1_200_000n, investorTarget: 600_000n, maxPerInvestor: 200_000n, budgetLines: [] }));
  await open(o3.id);
  await doInvest(awa, o3.id, 50_000n);
  const o4 = await createOperation(admin, op({ title: "Kia Rio 2015 — Kara", make: "Kia", model: "Rio", year: 2015, location: "Kara", acquisitionBudget: 950_000n, companyContribution: 650_000n, investorTarget: 300_000n, budgetLines: [] }));
  await open(o4.id);

  // 4. Brouillon
  await createOperation(admin, op({ title: "Nissan Almera 2014 — Abidjan", make: "Nissan", model: "Almera", year: 2014, location: "Abidjan", budgetLines: [] }));

  // 5. Agents locaux de dépôt (Togo, Bénin) et une demande en attente
  const agentTG = await user("agent.lome@interglobe.test", "Kossi", "Amegah", "AGENT");
  const agentBJ = await user("agent.cotonou@interglobe.test", "Rachida", "Bio", "AGENT", "BJ");
  const kossi = await prisma.agent.create({
    data: { userId: agentTG.id, displayName: "Kossi Services — Lomé", countryCode: "TG", city: "Lomé", zone: "Bè, Tokoin", hours: "Lun–Sam, 8h–19h", status: "ACTIVE",
      instructions: "Indiquez votre référence IG-… dans le motif. Les dépôts reçus après 19h sont traités le lendemain matin." },
  });
  const rachida = await prisma.agent.create({
    data: { userId: agentBJ.id, displayName: "Cotonou Cash", countryCode: "BJ", city: "Cotonou", zone: "Cadjèhoun", hours: "Lun–Ven, 9h–18h", status: "ACTIVE" },
  });
  await addPaymentMethod(admin, kossi.id, { provider: "Flooz (Moov)", accountName: "Kossi Amegah", accountNumber: "+228 99 12 34 56", currency: "XOF", minAmount: 2_500n, maxAmount: 2_000_000n, feeFixed: 0n, feeBps: 0, delay: "15 min à 2 h" });
  await addPaymentMethod(admin, kossi.id, { provider: "T-Money (Togocom)", accountName: "Kossi Amegah", accountNumber: "+228 90 12 34 56", currency: "XOF", minAmount: 2_500n, maxAmount: 1_000_000n, feeFixed: 0n, feeBps: 100, delay: "15 min à 2 h" });
  await addPaymentMethod(admin, rachida.id, { provider: "MTN Mobile Money", accountName: "Rachida Bio", accountNumber: "+229 97 00 11 22", currency: "XOF", minAmount: 5_000n, maxAmount: 1_500_000n, feeFixed: 100n, feeBps: 0, delay: "30 min" });
  const flooz = await prisma.agentPaymentMethod.findFirstOrThrow({ where: { agentId: kossi.id, provider: { startsWith: "Flooz" } } });
  await submitDeposit({ userId: awa.id, methodId: flooz.id, amountLocal: 75_000n, payerReference: "MP251125.0915.D44021" });

  // 6. Paiement en ligne — Chariow : agent système par pays actif (hors Togo),
  //    moyen de paiement par défaut du parcours de dépôt (vérification back-office).
  for (const c of await prisma.country.findMany({ where: { active: true, code: { not: "TG" } }, orderBy: { code: "asc" } })) {
    const u = await user(`paiement-chariow-${c.code.toLowerCase()}@interglobe.test`, "Paiement en ligne", "Chariow", "AGENT", c.code);
    const ag = await prisma.agent.create({
      data: {
        userId: u.id, displayName: "Paiement en ligne — Chariow", countryCode: c.code, city: "En ligne",
        hours: "24 h/7 j", status: "ACTIVE", online: true,
        instructions: "Paiement en ligne sécurisé via notre partenaire Chariow : carte bancaire ou mobile money. Après paiement, déclarez la référence de votre commande : votre portefeuille est crédité après vérification par notre équipe.",
      },
    });
    await prisma.agentPaymentMethod.create({
      data: {
        agentId: ag.id, provider: "Chariow — paiement en ligne", accountName: "INTERGLOBE — Paiement en ligne",
        accountNumber: "axxoyunr.mychariow.com · prd_gjqvkfct", currency: c.currency, minAmount: 2_500n, maxAmount: null,
        feeFixed: 0n, feeBps: 0, delay: "Paiement immédiat — vérification sous quelques heures", url: "https://axxoyunr.mychariow.com", active: true,
      },
    });
  }

  console.log("\nDonnées de démonstration créées. Mot de passe commun :", PASSWORD);
  console.log("  super@interglobe.test (super admin), admin@, finance@, finance2@, ama@, koffi@, awa@interglobe.test");
  console.log("  agents : agent.lome@interglobe.test, agent.cotonou@interglobe.test");
  void superAdmin;
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
