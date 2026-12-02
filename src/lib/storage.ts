// Stockage des photos de véhicules et des preuves de dépôt.
// Deux modes :
//  - Supabase Storage (par défaut si SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY sont définies) ;
//  - disque local du serveur (VPS) si PHOTOS_DIR est défini et Supabase non configuré :
//    les fichiers publics sont servis par /api/photos/…, les preuves privées par /api/fichiers/….
import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { DomainError } from "./errors";

export const PHOTO_BUCKET = "vehicle-photos";
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_PHOTOS = 12;

const TYPES = {
  "image/jpeg": { ext: "jpg", magic: (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/png": { ext: "png", magic: (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  "image/webp": {
    ext: "webp",
    magic: (b: Uint8Array) =>
      String.fromCharCode(b[0], b[1], b[2], b[3]) === "RIFF" && String.fromCharCode(b[8], b[9], b[10], b[11]) === "WEBP",
  },
} as const;

type ImageType = keyof typeof TYPES;

type Mode = { kind: "supabase"; url: string; key: string } | { kind: "local"; dir: string } | null;

/** Supabase prioritaire (comportement historique) ; sinon PHOTOS_DIR opte pour le disque local. */
function mode(): Mode {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) return { kind: "supabase", url, key };
  const dir = process.env.PHOTOS_DIR?.trim();
  if (dir) return { kind: "local", dir: path.resolve(dir) };
  return null;
}

export function storageConfigured(): boolean {
  return mode() !== null;
}

/** Vérifie le type réel du fichier (octets d'en-tête), pas seulement l'extension annoncée. */
export function detectImageType(bytes: Uint8Array): ImageType | null {
  if (bytes.length < 12) return null;
  for (const [type, t] of Object.entries(TYPES)) if (t.magic(bytes)) return type as ImageType;
  return null;
}

export function validatePhoto(bytes: Uint8Array): ImageType {
  if (bytes.length === 0) throw new DomainError("EMPTY", "Fichier vide.");
  if (bytes.length > MAX_PHOTO_BYTES) throw new DomainError("TOO_LARGE", "Image trop lourde (5 Mo maximum).");
  const type = detectImageType(bytes);
  if (!type) throw new DomainError("BAD_TYPE", "Format non accepté : JPEG, PNG ou WebP uniquement.");
  return type;
}

const headers = (key: string) => ({ apikey: key, Authorization: `Bearer ${key}` });

/** Envoie une photo et renvoie son URL publique (Supabase) ou son chemin servi par l'application (local). */
export async function uploadVehiclePhoto(operationId: string, bytes: Uint8Array): Promise<string> {
  const m = mode();
  if (!m)
    throw new DomainError(
      "STORAGE_OFF",
      "Le stockage des photos n'est pas configuré (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY, ou PHOTOS_DIR pour un stockage local).",
    );
  const type = validatePhoto(bytes);
  if (m.kind === "supabase") {
    const storagePath = `operations/${operationId}/${randomUUID()}.${TYPES[type].ext}`;
    const res = await fetch(`${m.url}/storage/v1/object/${PHOTO_BUCKET}/${storagePath}`, {
      method: "POST",
      headers: { ...headers(m.key), "Content-Type": type, "Cache-Control": "31536000", "x-upsert": "false" },
      body: Buffer.from(bytes),
    });
    if (!res.ok) {
      console.error("[storage] upload", res.status, await res.text().catch(() => ""));
      throw new DomainError("UPLOAD_FAILED", "L'envoi de la photo a échoué. Réessayez.");
    }
    return `${m.url}/storage/v1/object/public/${PHOTO_BUCKET}/${storagePath}`;
  }
  const name = `${randomUUID()}.${TYPES[type].ext}`;
  await writeFileToDisk(path.join(m.dir, "public", name), bytes);
  return `/api/photos/${name}`;
}

/** Nom de fichier sûr : un seul segment, sans traversée de répertoire. */
function safeName(segment: string): string | null {
  const name = path.basename(segment);
  return name && name !== "." && name !== ".." && !name.startsWith(".") && !name.includes("/") && !name.includes("\\")
    ? name
    : null;
}

async function writeFileToDisk(abs: string, bytes: Uint8Array): Promise<void> {
  try {
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, bytes);
  } catch (e) {
    console.error("[storage] écriture disque", abs, e);
    throw new DomainError("UPLOAD_FAILED", "L'écriture de la photo sur le disque a échoué. Réessayez.");
  }
}

/** Chemin interne (fichiers publics locaux) d'une URL `/api/photos/…`, sinon null. */
function localPhotoPath(url: string): string | null {
  const prefix = "/api/photos/";
  if (!url.startsWith(prefix)) return null;
  return safeName(url.slice(prefix.length));
}

/** Supprime une photo hébergée (sans effet pour un lien externe). Une erreur n'est pas bloquante. */
export async function deleteStoredPhoto(url: string): Promise<void> {
  const m = mode();
  if (!m) return;
  if (m.kind === "supabase") {
    const prefix = `${m.url}/storage/v1/object/public/${PHOTO_BUCKET}/`;
    const storagePath = url.startsWith(prefix) ? url.slice(prefix.length) : null;
    if (!storagePath) return;
    const res = await fetch(`${m.url}/storage/v1/object/${PHOTO_BUCKET}/${storagePath}`, { method: "DELETE", headers: headers(m.key) });
    if (!res.ok) console.error("[storage] delete", res.status, await res.text().catch(() => ""));
    return;
  }
  const name = localPhotoPath(url);
  if (!name) return;
  try {
    await unlink(path.join(m.dir, "public", name));
  } catch (e) {
    console.error("[storage] suppression disque", name, e);
  }
}

// ─────────────── Stockage privé (preuves de paiement) : lecture contrôlée ───────────────

export const PROOF_BUCKET = "deposit-proofs";

export async function uploadPrivateImage(bucket: string, prefix: string, bytes: Uint8Array): Promise<string> {
  const m = mode();
  if (!m) throw new DomainError("STORAGE_OFF", "Le stockage des fichiers n'est pas configuré.");
  const type = validatePhoto(bytes);
  const logicalPath = `${prefix}/${randomUUID()}.${TYPES[type].ext}`;
  if (m.kind === "supabase") {
    const res = await fetch(`${m.url}/storage/v1/object/${bucket}/${logicalPath}`, {
      method: "POST",
      headers: { ...headers(m.key), "Content-Type": type, "x-upsert": "false" },
      body: Buffer.from(bytes),
    });
    if (!res.ok) {
      console.error("[storage] upload privé", res.status, await res.text().catch(() => ""));
      throw new DomainError("UPLOAD_FAILED", "L'envoi du fichier a échoué. Réessayez.");
    }
    return logicalPath;
  }
  await writeFileToDisk(path.join(m.dir, "private", logicalPath), bytes);
  return logicalPath;
}

/** Lien de lecture : signé temporaire (Supabase) ou route locale contrôlée par session (VPS). */
export async function signedUrl(bucket: string, filePath: string, expiresIn = 300): Promise<string | null> {
  const m = mode();
  if (!m) return null;
  if (m.kind === "local") return `/api/fichiers/${filePath}`;
  const res = await fetch(`${m.url}/storage/v1/object/sign/${bucket}/${filePath}`, {
    method: "POST",
    headers: { ...headers(m.key), "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn }),
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as { signedURL?: string } | null;
  return data?.signedURL ? `${m.url}/storage/v1${data.signedURL}` : null;
}
