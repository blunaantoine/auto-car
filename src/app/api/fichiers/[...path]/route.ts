// Preuves de paiement des dépôts — stockées dans la base PostgreSQL du VPS.
// Contrôle d'accès par session (aucun lien signé, aucun accès anonyme) :
//   - personnel back-office (ADMIN, FINANCE, SUPER_ADMIN) ;
//   - agent en charge du dépôt ;
//   - investisseur émetteur du dépôt.
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/session";
import { PROOF_BUCKET, safePath } from "@/lib/storage";

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const STAFF = new Set(["ADMIN", "FINANCE", "SUPER_ADMIN"]);

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Non authentifié", { status: 401 });

  // Chemin logique sûr : deposits/<userId>/<fichier>.
  const { path: segments } = await params;
  const path = safePath(segments ?? []);
  const ext = path?.split(".").pop()?.toLowerCase() ?? "";
  const type = path && CONTENT_TYPES[ext];
  if (!path || !type) return new Response("Not found", { status: 404 });

  if (!STAFF.has(user.role)) {
    const deposit = await prisma.depositRequest.findFirst({
      where: { proofPath: path },
      include: { agent: { select: { userId: true } } },
    });
    const allowed = deposit && (deposit.userId === user.id || deposit.agent.userId === user.id);
    if (!allowed) return new Response("Accès refusé", { status: 403 });
  }

  const file = await prisma.storedFile.findUnique({
    where: { bucket_path: { bucket: PROOF_BUCKET, path } },
    select: { data: true, mime: true },
  });
  if (!file || file.mime !== type) return new Response("Not found", { status: 404 });

  // Contenu privé : jamais mis en cache par un navigateur ni un intermédiaire.
  return new Response(new Uint8Array(file.data), {
    headers: { "Content-Type": type, "Cache-Control": "no-store" },
  });
}
