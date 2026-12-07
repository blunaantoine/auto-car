/**
 * INTERGLOBE — initialisation de la base SQLite (VPS, à exécuter après « prisma db push »).
 *
 * Depuis /opt/interglobe/app (utilisateur interglobe) :
 *   npx tsx vps/app/init-sqlite.ts
 *
 * Idempotent : réexécutable sans risque — aucune donnée n'est jamais détruite.
 *  1. Active le mode WAL (persistant, robuste en lecture/écriture concurrente) ;
 *  2. Pose les triggers d'immuabilité du grand livre et du journal d'audit ;
 *  3. Insère les pays de départ (ajoute uniquement les lignes manquantes).
 *
 * Pré-requis : la structure des tables doit exister (prisma db push ou le SQL
 * prisma/sql/sqlite/01_structure.sql joué au premier déploiement).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { SQLITE_TRIGGER_STATEMENTS } from "../../prisma/sqlite/triggers";

// Charge le .env de l'application si les variables ne sont pas déjà présentes.
if (!process.env.DATABASE_URL) {
  try {
    for (const line of readFileSync(path.join(process.cwd(), ".env"), "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
      if (m && m[1] && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  } catch {
    // pas de .env lisible : Prisma signalera lui-même l'absence de DATABASE_URL
  }
}

const PAYS = [
  { code: "TG", name: "Togo", flag: "🇹🇬", dialCode: "+228", currency: "XOF", timezone: "Africa/Lome", active: true },
  { code: "BJ", name: "Bénin", flag: "🇧🇯", dialCode: "+229", currency: "XOF", timezone: "Africa/Porto-Novo", active: true },
  { code: "CI", name: "Côte d'Ivoire", flag: "🇨🇮", dialCode: "+225", currency: "XOF", timezone: "Africa/Abidjan", active: true },
  { code: "SN", name: "Sénégal", flag: "🇸🇳", dialCode: "+221", currency: "XOF", timezone: "Africa/Dakar", active: true },
  { code: "BF", name: "Burkina Faso", flag: "🇧🇫", dialCode: "+226", currency: "XOF", timezone: "Africa/Ouagadougou", active: true },
  { code: "GH", name: "Ghana", flag: "🇬🇭", dialCode: "+233", currency: "GHS", timezone: "Africa/Accra", active: true },
  { code: "CM", name: "Cameroun", flag: "🇨🇲", dialCode: "+237", currency: "XAF", timezone: "Africa/Douala", active: true },
  { code: "FR", name: "France", flag: "🇫🇷", dialCode: "+33", currency: "EUR", timezone: "Europe/Paris", active: false },
];

async function main() {
  const prisma = new PrismaClient();
  try {
    // 0) Vérification : la structure doit exister.
    const tables = await prisma.$queryRaw<{ name: string }[]>`SELECT name FROM sqlite_master WHERE type='table' AND name='User'`;
    if (tables.length === 0) {
      console.error("✗ La structure de la base est absente : lancez d'abord « npx prisma db push --skip-generate ».");
      process.exit(1);
    }

    // 1) Mode WAL — persistant au niveau du fichier de base.
    await prisma.$queryRawUnsafe("PRAGMA journal_mode=WAL;");

    // 2) Triggers d'immuabilité du grand livre et du journal d'audit.
    for (const sql of SQLITE_TRIGGER_STATEMENTS) await prisma.$executeRawUnsafe(sql);

    // 3) Migrations additives idempotentes — n'ajoute JAMAIS de colonne existante,
    //    ne modifie ni ne supprime aucune donnée.
    let migrations = 0;
    const colonnes = async (table: string) =>
      (await prisma.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${table}")`)).map((c) => c.name);
    // 3.a — suivi de l'approbation des retraits (décision distincte du paiement).
    if (!(await colonnes("WithdrawalRequest")).includes("approvedById")) {
      await prisma.$executeRawUnsafe(`ALTER TABLE "WithdrawalRequest" ADD COLUMN "approvedById" TEXT`);
      migrations++;
    }
    if (!(await colonnes("WithdrawalRequest")).includes("approvedAt")) {
      await prisma.$executeRawUnsafe(`ALTER TABLE "WithdrawalRequest" ADD COLUMN "approvedAt" DATETIME`);
      migrations++;
    }

    // 4) Activation des comptes restés « en attente de vérification » : la
    //    vérification d'adresse e-mail a été retirée, aucun compte ne doit en
    //    rester bloqué. Uniquement la colonne status : l'historique, les
    //    transactions et les montants ne sont pas touchés.
    const activés = await prisma.$executeRawUnsafe(
      `UPDATE "User" SET "status" = 'ACTIVE' WHERE "status" = 'PENDING_VERIFICATION'`,
    );

    // 5) Pays de départ (ajout uniquement — jamais de modification ni de suppression).
    let ajoutés = 0;
    for (const p of PAYS) {
      const r = await prisma.country.upsert({ where: { code: p.code }, update: {}, create: p });
      if (r.createdAt.getTime() === r.updatedAt.getTime()) ajoutés++;
    }

    const [wal] = await prisma.$queryRaw<{ journal_mode: string }[]>`PRAGMA journal_mode`;
    const triggers = await prisma.$queryRaw<{ name: string }[]>`SELECT name FROM sqlite_master WHERE type='trigger'`;
    const pays = await prisma.country.count();
    console.log(
      `✓ Base SQLite prête : journal_mode=${wal?.journal_mode ?? "?"} · ${triggers.length} trigger(s) d'immuabilité · ${pays} pays (${ajoutés} ajouté(s)) · ` +
        `${migrations} colonne(s) ajoutée(s) · ${activés} compte(s) activé(s) (anciens « en attente »).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error("✗ Échec :", e instanceof Error ? e.message : e);
  process.exit(1);
});
