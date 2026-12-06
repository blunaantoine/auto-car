import { execSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

export default function setup() {
  if (existsSync(".env")) {
    for (const line of readFileSync(".env", "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*"?([^"]*)"?\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  }
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL manquant");
  // SQLite : la structure de la base de test est créée avec « prisma db push »
  // (les triggers d'immuabilité sont posés par le fichier triggers.ts des tests).
  execSync("npx prisma db push --skip-generate", { env: { ...process.env, DATABASE_URL: url }, stdio: "ignore" });
}
