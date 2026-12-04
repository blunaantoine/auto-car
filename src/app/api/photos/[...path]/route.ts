// Photos publiques des véhicules — stockées dans la base PostgreSQL du VPS.
// Lecture sans authentification (catalogue public), mais chemin immuable et
// infalsifiable (identifiants aléatoires), contenu typé, cache long.
import { prisma } from "@/lib/db";
import { PHOTO_BUCKET, safePath } from "@/lib/storage";

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await params;
  // Chemin logique sûr (segments simples, jamais de traversée de répertoire).
  const path = safePath(segments ?? []);
  const ext = path?.split(".").pop()?.toLowerCase() ?? "";
  const type = path && CONTENT_TYPES[ext];
  if (!path || !type) return new Response("Not found", { status: 404 });

  const file = await prisma.storedFile.findUnique({
    where: { bucket_path: { bucket: PHOTO_BUCKET, path } },
    select: { data: true, mime: true },
  });
  // Type annoncé par l'extension = type réel enregistré à l'envoi, sinon 404.
  if (!file || file.mime !== type) return new Response("Not found", { status: 404 });

  return new Response(new Uint8Array(file.data), {
    headers: { "Content-Type": type, "Cache-Control": "public, max-age=31536000, immutable" },
  });
}
