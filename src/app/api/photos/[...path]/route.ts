// Photos publiques des véhicules — mode stockage local (PHOTOS_DIR), sans Supabase.
// Équivalent du bucket public Supabase : lecture seule, cache long, contenu typé.
import { readFile } from "node:fs/promises";
import path from "node:path";

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await params;
  const root = process.env.PHOTOS_DIR?.trim();
  if (!root || !segments?.length) return new Response("Not found", { status: 404 });

  // Un seul segment plat : uuid.ext (jamais de traversée de répertoire).
  const name = path.basename(segments[segments.length - 1]);
  if (!name || name === "." || name === ".." || name.startsWith(".") || name.includes("/") || name.includes("\\"))
    return new Response("Not found", { status: 404 });
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const type = CONTENT_TYPES[ext];
  if (!type) return new Response("Not found", { status: 404 });

  const base = path.resolve(root, "public");
  const abs = path.resolve(base, name);
  if (!abs.startsWith(base + path.sep)) return new Response("Not found", { status: 404 });

  try {
    const data = await readFile(abs);
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": type, "Cache-Control": "public, max-age=31536000, immutable" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
