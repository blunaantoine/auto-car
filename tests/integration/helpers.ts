import type { Role } from "../../src/lib/domain/enums";
import { prisma } from "@/lib/db";
import { getUserWallet } from "@/lib/ledger/ledger";
import { creditDeposit } from "@/lib/services/wallet";
import { createOperation, type OperationInput } from "@/lib/services/operations";
import { SQLITE_TRIGGER_STATEMENTS } from "../../prisma/sqlite/triggers";
import type { Actor } from "@/lib/services/types";

/** Tables vidées dans un ordre sûr (enfants avant parents) pour respecter les clés étrangères. */
const TABLES_IN_DELETE_ORDER = [
  "StoredFile",
  "LedgerEntry",
  "LedgerTransaction",
  "Investment",
  "InvestorSettlement",
  "OperationClosure",
  "OperationExpense",
  "BudgetLine",
  "OperationStatusChange",
  "OperationUpdate",
  "Operation",
  "Vehicle",
  "DepositRequest",
  "PulseDelivery",
  "WithdrawalRequest",
  "AgentPaymentMethod",
  "Agent",
  "Session",
  "VerificationCode",
  "LoginEvent",
  "Notification",
  "AuditLog",
  "LedgerAccount",
  "ExchangeRate",
  "Setting",
  "Country",
  "User",
];

export async function resetDb() {
  // Les triggers d'immuabilité interdisent DELETE : on les retire le temps du
  // nettoyage, puis on les repose (idempotent) après avoir vidé toutes les tables.
  const triggers = await prisma.$queryRaw<{ name: string }[]>`SELECT name FROM sqlite_master WHERE type='trigger'`;
  for (const t of triggers) await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${t.name}"`);
  // Les clés étrangères sont désactivées le temps du vidage (références croisées
  // du grand livre : reversesId). Fiable : le pool de connexions est limité à
  // une seule connexion (connection_limit=1 dans TEST_DATABASE_URL).
  await prisma.$executeRawUnsafe("PRAGMA foreign_keys=OFF");
  for (const table of TABLES_IN_DELETE_ORDER) {
    await prisma.$executeRawUnsafe(`DELETE FROM "${table}"`);
  }
  await prisma.$executeRawUnsafe("PRAGMA foreign_keys=ON");
  for (const sql of SQLITE_TRIGGER_STATEMENTS) await prisma.$executeRawUnsafe(sql);
  await prisma.country.create({
    data: { code: "TG", name: "Togo", flag: "🇹🇬", dialCode: "+228", currency: "XOF", timezone: "Africa/Lome" },
  });
}

let n = 0;
export async function makeUser(role: Role = "INVESTOR", verified = true): Promise<Actor> {
  n++;
  const u = await prisma.user.create({
    data: {
      email: `user${n}-${Date.now()}@test.local`,
      firstName: `Prénom${n}`,
      lastName: "Test",
      passwordHash: "x",
      countryCode: "TG",
      role,
      status: verified ? "ACTIVE" : "PENDING_VERIFICATION",
      emailVerifiedAt: verified ? new Date() : null,
    },
  });
  await prisma.$transaction((tx) => getUserWallet(tx, u.id));
  return { id: u.id, role: u.role as Role };
}

export async function fund(finance: Actor, userId: string, amount: bigint) {
  return creditDeposit(finance, { userId, amount, externalReference: `REF-${userId}-${n++}`, reason: "test" });
}

export const baseOperation = (over: Partial<OperationInput> = {}): OperationInput => ({
  title: "Toyota Corolla 2015 — Lomé",
  description: "Véhicule accidenté à l'avant.",
  risks: "Surcoût de réparation, baisse du prix de revente.",
  make: "Toyota",
  model: "Corolla",
  year: 2015,
  condition: "Accidenté",
  damageDescription: "Pare-chocs et capot",
  location: "Lomé",
  photos: [],
  acquisitionBudget: 1_500_000n,
  companyContribution: 1_000_000n,
  investorTarget: 500_000n,
  minInvestment: 2_500n,
  maxPerInvestor: null,
  estimatedDurationDays: 60,
  budgetLines: [],
  ...over,
});

export async function openOperation(admin: Actor, over: Partial<OperationInput> = {}) {
  const { transitionOperation } = await import("@/lib/services/operations");
  const op = await createOperation(admin, baseOperation(over));
  for (const s of ["IN_REVIEW", "PUBLISHED", "FUNDING_OPEN"] as const) await transitionOperation(admin, op.id, s);
  return op;
}

export async function walletBalance(userId: string) {
  const w = await prisma.ledgerAccount.findUniqueOrThrow({ where: { userId } });
  const agg = await prisma.ledgerEntry.aggregate({ where: { accountId: w.id }, _sum: { amount: true } });
  return agg._sum.amount ?? 0n;
}

export const key = () => `k-${Math.random().toString(36).slice(2)}-${Date.now()}`;
