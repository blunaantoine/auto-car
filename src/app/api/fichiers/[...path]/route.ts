// Preuves de paiement des dépôts — mode stockage local (PHOTOS_DIR), sans Supabase.
// Remplace le lien signé Supabase par un contrôle d'accès par session :
//   - personnel back-office (ADMIN, FINANCE, SUPER_ADMIN) ;
//   - agent en charge du dépôt ;
//   - investisseur émetteur du dépôt.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/session";

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const STAFF = new Set(["ADMIN", "FINANCE", "SUPER_ADMIN"]);

/** Chemin logique sûr (segments simples, sans traversée) : deposits/<userId>/<fichier>. */
function safeRelative(segments: string[]): string | null {
  if (!segments?.length) return null;
  for (const s of segments) {
    if (!s || s === "." || s === ".." || s.startsWith(".") || s.includes("/") || s.includes("\\")) return null;
  }
  return segments.join("/");
}

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Non authentifié", { status: 401 });

  const { path: segments } = await params;
  const relative = safeRelative(segments ?? []);
  const root = process.env.PHOTOS_DIR?.trim();
  if (!relative || !root) return new Response("Not found", { status: 404 });

  if (!STAFF.has(user.role)) {
    const deposit = await prisma.depositRequest.findFirst({
      where: { proofPath: relative },
      include: { agent: { select: { userId: true } } },
    });
    const allowed = deposit && (deposit.userId === user.id || deposit.agent.userId === user.id);
    if (!allowed) return new Response("Accès refusé", { status: 403 });
  }

  const base = path.resolve(root, "private");
  const abs = path.resolve(base, relative);
  if (!abs.startsWith(base + path.sep)) return new Response("Not found", { status: 404 });

  const ext = abs.split(".").pop()?.toLowerCase() ?? "";
  const type = CONTENT_TYPES[ext];
  if (!type) return new Response("Not found", { status: 404 });

  try {
    const data = await readFile(abs);
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": type, "Cache-Control": "no-store" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
