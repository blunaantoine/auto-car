// Photos : validation du fichier, enregistrement dans la base (StoredFile),
// couverture, suppression. SQLite : la liste est un JSON texte et le stockage
// est la base elle-même — aucune dépendance à un service externe.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { addOperationPhoto, addOperationPhotoUrl, createOperation, removeOperationPhoto, setCoverPhoto } from "@/lib/services/operations";
import { detectImageType, PHOTO_BUCKET, storageConfigured } from "@/lib/storage";
import type { Actor } from "@/lib/services/types";
import { baseOperation, makeUser, openOperation, resetDb } from "./helpers";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const HTML = new TextEncoder().encode("<html><script>alert(1)</script></html>");

const code = async (p: Promise<unknown>) => {
  try { await p; return "OK"; } catch (e) { if (e instanceof DomainError) return e.code; throw e; }
};

/** Liste des photos du véhicule (champ SQLite = JSON texte). */
const photos = async (vehicleId: string) =>
  JSON.parse((await prisma.vehicle.findUniqueOrThrow({ where: { id: vehicleId } })).photos) as string[];

/** Nombre de fichiers de photos réellement stockés dans la base. */
const storedCount = async () => prisma.storedFile.count({ where: { bucket: PHOTO_BUCKET } });

let admin: Actor;

beforeEach(async () => {
  await resetDb();
  admin = await makeUser("ADMIN");
});

describe("photos", () => {
  it("détecte le vrai format du fichier", () => {
    expect(detectImageType(JPEG)).toBe("image/jpeg");
    expect(detectImageType(PNG)).toBe("image/png");
    expect(detectImageType(HTML)).toBeNull();
  });

  it("ajoute, met en couverture et supprime ; le fichier est effacé de la base", async () => {
    const op = await openOperation(admin);
    const a = await addOperationPhoto(admin, op.id, JPEG);
    const b = await addOperationPhoto(admin, op.id, PNG);
    expect(a).toMatch(/^\/api\/photos\/operations\/.+\.jpg$/);
    expect(b).toMatch(/\.png$/);
    expect(await photos(op.vehicleId)).toEqual([a, b]);
    expect(await storedCount()).toBe(2);
    await setCoverPhoto(admin, op.id, b);
    expect(await photos(op.vehicleId)).toEqual([b, a]);
    await removeOperationPhoto(admin, op.id, b);
    expect(await photos(op.vehicleId)).toEqual([a]);
    expect(await storedCount()).toBe(1); // le fichier de b n'existe plus dans la base
    expect(await prisma.auditLog.count({ where: { action: { startsWith: "operation.photo" } } })).toBe(4);
  });

  it("refuse un fichier qui n'est pas une image, sans rien enregistrer", async () => {
    const op = await openOperation(admin);
    expect(await code(addOperationPhoto(admin, op.id, HTML))).toBe("BAD_TYPE");
    expect(await storedCount()).toBe(0);
  });

  it("réservé aux administrateurs", async () => {
    const op = await openOperation(admin);
    const finance = await makeUser("FINANCE");
    expect(await code(addOperationPhoto(finance, op.id, JPEG))).toBe("FORBIDDEN");
  });

  it("le stockage est la base elle-même : aucune configuration externe requise", async () => {
    expect(storageConfigured()).toBe(true);
    const op = await openOperation(admin);
    expect(await code(addOperationPhoto(admin, op.id, JPEG))).toBe("OK");
    expect(await storedCount()).toBe(1);
  });

  it("ajout par lien, mélangé aux fichiers ; supprimer un lien ne touche à aucun fichier", async () => {
    const op = await openOperation(admin);
    const file = await addOperationPhoto(admin, op.id, JPEG);
    const link = await addOperationPhotoUrl(admin, op.id, "  https://exemple.com/voiture.jpg ");
    expect(link).toBe("https://exemple.com/voiture.jpg");
    expect(await photos(op.vehicleId)).toEqual([file, link]);
    expect(await code(addOperationPhotoUrl(admin, op.id, "https://exemple.com/voiture.jpg"))).toBe("DUPLICATE");
    expect(await code(addOperationPhotoUrl(admin, op.id, "javascript:alert(1)"))).toBe("BAD_URL");
    expect(await code(addOperationPhotoUrl(admin, op.id, "pas un lien"))).toBe("BAD_URL");
    const before = await storedCount();
    await removeOperationPhoto(admin, op.id, link);
    expect(await storedCount()).toBe(before); // un lien externe n'a pas de fichier stocké
  });

  it("liens fournis à la création", async () => {
    const op = await createOperation(admin, baseOperation({ photos: ["https://exemple.com/a.jpg"] }));
    await addOperationPhotoUrl(admin, op.id, "https://exemple.com/b.jpg");
    expect(await photos(op.vehicleId)).toEqual(["https://exemple.com/a.jpg", "https://exemple.com/b.jpg"]);
  });
});
