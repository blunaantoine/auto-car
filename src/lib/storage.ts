// Stockage des fichiers (photos de véhicules, preuves de dépôt) dans la base
// PostgreSQL du VPS — plus aucune dépendance à un service externe :
//  - une seule sauvegarde pg_dump couvre les données ET les fichiers ;
//  - le contenu survit aux redémarrages du VPS et aux redéploiements Vercel
//    (rien n'est écrit sur le disque éphémère des fonctions) ;
//  - lecture publique des photos par /api/photos/… (cache long) ;
//  - lecture contrôlée des preuves par /api/fichiers/… (session + permissions).
import { randomUUID } from "node:crypto";
import { prisma } from "./db";
import { DomainError } from "./errors";

export const PHOTO_BUCKET = "vehicle-photos";
export const PROOF_BUCKET = "deposit-proofs";
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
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

/** Le stockage est la base elle-même : disponible dès que l'application tourne. */
export function storageConfigured(): boolean {
  return true;
}

/** Vérifie le type réel du fichier (octets d'en-tête), pas seulement l'extension annoncée. */
export function detectImageType(bytes: Uint8Array): ImageType | null {
  if (bytes.length < 12) return null;
  for (const [type, t] of Object.entries(TYPES)) if (t.magic(bytes)) return type as ImageType;
  return null;
}

export function validatePhoto(bytes: Uint8Array): ImageType {
  if (bytes.length === 0) throw new DomainError("EMPTY", "Fichier vide.");
  if (bytes.length > MAX_PHOTO_BYTES) throw new DomainError("TOO_LARGE", "Image trop lourde (4 Mo maximum).");
  const type = detectImageType(bytes);
  if (!type) throw new DomainError("BAD_TYPE", "Format non accepté : JPEG, PNG ou WebP uniquement.");
  return type;
}

/** Segment de chemin sûr : alphanumérique en tête, sans traversée de répertoire. */
export function safeSegment(segment: string): string | null {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(segment) && segment.length <= 200 ? segment : null;
}

/** Chemin logique sûr (segments simples), sinon null. */
export function safePath(segments: string[]): string | null {
  if (!segments.length || segments.length > 8) return null;
  const clean = segments.map(safeSegment);
  if (clean.some((s) => s === null)) return null;
  return clean.join("/");
}

async function insertFile(bucket: string, path: string, type: ImageType, bytes: Uint8Array): Promise<void> {
  try {
    await prisma.storedFile.create({
      data: { bucket, path, mime: type, size: bytes.length, data: Buffer.from(bytes) },
    });
  } catch (e) {
    console.error("[storage] écriture base", bucket, path, e);
    throw new DomainError("UPLOAD_FAILED", "L'enregistrement du fichier a échoué. Réessayez.");
  }
}

/** Enregistre une photo de véhicule et renvoie son URL publique (/api/photos/…). */
export async function uploadVehiclePhoto(operationId: string, bytes: Uint8Array): Promise<string> {
  const type = validatePhoto(bytes);
  const path = safePath(["operations", operationId, `${randomUUID()}.${TYPES[type].ext}`]);
  if (!path) throw new DomainError("BAD_REQUEST", "Identifiant d'opération invalide.");
  await insertFile(PHOTO_BUCKET, path, type, bytes);
  return `/api/photos/${path}`;
}

/** Chemin logique d'une URL /api/photos/…, sinon null (lien externe : rien à supprimer). */
function photoPathFromUrl(url: string): string | null {
  const prefix = "/api/photos/";
  if (!url.startsWith(prefix)) return null;
  return safePath(url.slice(prefix.length).split("/").filter(Boolean));
}

/** Supprime une photo enregistrée (sans effet pour un lien externe). Une erreur n'est pas bloquante. */
export async function deleteStoredPhoto(url: string): Promise<void> {
  const path = photoPathFromUrl(url);
  if (!path) return;
  await deleteStoredFile(PHOTO_BUCKET, path);
}

/** Supprime un fichier privé enregistré (preuve de dépôt). Une erreur n'est pas bloquante. */
export async function deleteStoredPrivateImage(path: string): Promise<void> {
  const clean = safePath(path.split("/").filter(Boolean));
  if (!clean) return;
  await deleteStoredFile(PROOF_BUCKET, clean);
}

async function deleteStoredFile(bucket: string, path: string): Promise<void> {
  try {
    await prisma.storedFile.delete({ where: { bucket_path: { bucket, path } } });
  } catch (e) {
    console.error("[storage] suppression", bucket, path, e);
  }
}

/** Enregistre une image privée (preuve de dépôt) et renvoie son chemin logique. */
export async function uploadPrivateImage(bucket: string, prefix: string, bytes: Uint8Array): Promise<string> {
  const type = validatePhoto(bytes);
  const path = safePath([...prefix.split("/").filter(Boolean), `${randomUUID()}.${TYPES[type].ext}`]);
  if (!path) throw new DomainError("BAD_REQUEST", "Chemin de stockage invalide.");
  await insertFile(bucket, path, type, bytes);
  return path;
}

/** Lien de lecture d'une preuve : route /api/fichiers/…, contrôlée par session et permissions. */
export async function signedUrl(_bucket: string, filePath: string): Promise<string | null> {
  const clean = safePath(filePath.split("/").filter(Boolean));
  return clean ? `/api/fichiers/${clean}` : null;
}
