/**
 * INTERGLOBE — création du compte SUPER_ADMIN (à exécuter une seule fois).
 *
 * Depuis /opt/interglobe/app (après le build) :
 *   sudo -u interglobe -H npx tsx vps/app/creer-superadmin.ts \
 *     "admin@exemple.com" "Prénom" "Nom" "TG" 'MotDePasseFort12'
 *
 * Le script crée le compte UNIQUEMENT s'il n'existe pas déjà — il ne modifie
 * jamais un compte existant. Règle de mot de passe identique à l'application
 * (10 caractères minimum, lettres et chiffres), hachage bcrypt coût 12.
 * Le pays doit exister et être actif (prisma/sql/03_pays.sql joué au préalable).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { getUserWallet } from "../../src/lib/ledger/ledger";

// Charge le .env de l'application si les variables ne sont pas déjà présentes.
if (!process.env.DATABASE_URL) {
  try {
    for (const line of readFileSync(path.join(process.cwd(), ".env"), "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
      if (m && m[1] && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  } catch {
    // pas de .env lisible : Prisma signalera lui-même l'absence de DATABASE_URL
  }
}

const [emailArg, firstName, lastName, countryCode, password] = process.argv.slice(2);

function fail(msg: string): never {
  console.error(`✗ ${msg}`);
  console.error("  Usage : npx tsx vps/app/creer-superadmin.ts <email> <prénom> <nom> <code-pays> <mot-de-passe>");
  process.exit(1);
}

async function main() {
  const email = (emailArg ?? "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Adresse e-mail invalide.");
  if (!firstName?.trim() || !lastName?.trim()) fail("Prénom et nom obligatoires.");
  if (!password || password.length < 10 || !/[a-zA-Z]/.test(password) || !/\d/.test(password))
    fail("Mot de passe trop faible : 10 caractères minimum, lettres et chiffres.");

  const prisma = new PrismaClient();
  try {
    const code = (countryCode ?? "TG").trim().toUpperCase();
    const country = await prisma.country.findUnique({ where: { code } });
    if (!country) fail(`Pays « ${code} » absent : lancez d'abord prisma/sql/03_pays.sql.`);
    if (!country.active) fail(`Le pays « ${code} » n'est pas ouvert à l'inscription.`);

    const exists = await prisma.user.findUnique({ where: { email } });
    if (exists) fail(`Un compte existe déjà pour ${email} (${exists.role}) — rien n'a été créé.`);

    const passwordHash = await bcrypt.hash(password, 12);
    const created = await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: {
          email,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          passwordHash,
          countryCode: country.code,
          role: "SUPER_ADMIN",
          status: "ACTIVE",
          emailVerifiedAt: new Date(),
        },
      });
      await getUserWallet(tx, u.id);
      await tx.auditLog.create({
        data: {
          actorId: u.id,
          actorRole: "SUPER_ADMIN",
          action: "user.register",
          entityType: "User",
          entityId: u.id,
          after: { email, country: country.code, creation: "script vps/app/creer-superadmin.ts" },
        },
      });
      return u;
    });

    console.log(`✓ SUPER_ADMIN créé : ${created.email} — ${created.firstName} ${created.lastName} (${created.countryCode}).`);
    console.log("  Connectez-vous sur /connexion : vous serez dirigé vers /admin.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error("✗ Échec :", e instanceof Error ? e.message : e);
  process.exit(1);
});
