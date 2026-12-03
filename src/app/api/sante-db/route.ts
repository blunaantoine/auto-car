import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

// Sonde de santé de la base — utilisée pour valider le lien Vercel → VPS.
// Désactivée tant que DB_HEALTH_TOKEN n'est pas défini dans l'environnement :
// sans token configuré, la sonde répond toujours 401 (aucune fuite d'information).
export async function GET(request: Request) {
  const attendu = process.env.DB_HEALTH_TOKEN;
  const fourni = new URL(request.url).searchParams.get("token");

  if (!attendu || !fourni || fourni !== attendu) {
    return NextResponse.json({ erreur: "Non autorisé" }, { status: 401 });
  }

  const debut = Date.now();
  try {
    const lignes = await prisma.$queryRaw<{ version: string }[]>`SELECT version() AS version`;
    const version = lignes[0]?.version ?? "";
    const majeure = /PostgreSQL (\d+)/.exec(version)?.[1];

    return NextResponse.json({
      ok: true,
      latenceMs: Date.now() - debut,
      postgresql: majeure ? `PostgreSQL ${majeure}` : "version inconnue",
    });
  } catch {
    // Détail d'erreur volontairement omis : ne rien exposer publiquement.
    return NextResponse.json({ ok: false, erreur: "Base de données inaccessible" }, { status: 503 });
  }
}
