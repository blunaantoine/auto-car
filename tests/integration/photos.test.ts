// Photos et fichiers : validation, enregistrement en base (StoredFile),
// couverture, suppression, service public /api/photos.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { addOperationPhoto, addOperationPhotoUrl, createOperation, removeOperationPhoto, setCoverPhoto } from "@/lib/services/operations";
import { detectImageType, PROOF_BUCKET, safePath, signedUrl, uploadPrivateImage } from "@/lib/storage";
import type { Actor } from "@/lib/services/types";
import { baseOperation, makeUser, openOperation, resetDb } from "./helpers";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const HTML = new TextEncoder().encode("<html><script>alert(1)</script></html>");

const code = async (p: Promise<unknown>) => {
  try { await p; return "OK"; } catch (e) { if (e instanceof DomainError) return e.code; throw e; }
};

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

  it("ajoute, met en couverture et supprime ; le fichier suit en base", async () => {
    const op = await openOperation(admin);
    const a = await addOperationPhoto(admin, op.id, JPEG);
    const b = await addOperationPhoto(admin, op.id, PNG);
    expect(a).toMatch(/^\/api\/photos\/operations\/.+\/.+\.jpg$/);
    expect(b).toMatch(/^\/api\/photos\/operations\/.+\/.+\.png$/);
    const photos = async () => (await prisma.vehicle.findUniqueOrThrow({ where: { id: op.vehicleId } })).photos;
    expect(await photos()).toEqual([a, b]);
    expect(await prisma.storedFile.count()).toBe(2);
    await setCoverPhoto(admin, op.id, b);
    expect(await photos()).toEqual([b, a]);
    await removeOperationPhoto(admin, op.id, b);
    expect(await photos()).toEqual([a]);
    expect(await prisma.storedFile.count()).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: { startsWith: "operation.photo" } } })).toBe(4);
  });

  it("refuse un fichier qui n'est pas une image, sans rien enregistrer", async () => {
    const op = await openOperation(admin);
    expect(await code(addOperationPhoto(admin, op.id, HTML))).toBe("BAD_TYPE");
    expect(await prisma.storedFile.count()).toBe(0);
  });

  it("réservé aux administrateurs", async () => {
    const op = await openOperation(admin);
    const finance = await makeUser("FINANCE");
    expect(await code(addOperationPhoto(finance, op.id, JPEG))).toBe("FORBIDDEN");
  });

  it("ajout par lien, mélangé aux fichiers ; supprimer un lien n'efface pas la base", async () => {
    const op = await openOperation(admin);
    const file = await addOperationPhoto(admin, op.id, JPEG);
    const link = await addOperationPhotoUrl(admin, op.id, "  https://exemple.com/voiture.jpg ");
    expect(link).toBe("https://exemple.com/voiture.jpg");
    expect((await prisma.vehicle.findUniqueOrThrow({ where: { id: op.vehicleId } })).photos).toEqual([file, link]);
    expect(await code(addOperationPhotoUrl(admin, op.id, "https://exemple.com/voiture.jpg"))).toBe("DUPLICATE");
    expect(await code(addOperationPhotoUrl(admin, op.id, "javascript:alert(1)"))).toBe("BAD_URL");
    expect(await code(addOperationPhotoUrl(admin, op.id, "pas un lien"))).toBe("BAD_URL");
    await removeOperationPhoto(admin, op.id, link);
    expect(await prisma.storedFile.count()).toBe(1);
  });

  it("liens fournis à la création, sans fichier joint", async () => {
    const op = await createOperation(admin, baseOperation({ photos: ["https://exemple.com/a.jpg"] }));
    await addOperationPhotoUrl(admin, op.id, "https://exemple.com/b.jpg");
    expect((await prisma.vehicle.findUniqueOrThrow({ where: { id: op.vehicleId } })).photos).toEqual(["https://exemple.com/a.jpg", "https://exemple.com/b.jpg"]);
    expect(await prisma.storedFile.count()).toBe(0);
  });

  it("enregistre une preuve de dépôt privée et produit un lien contrôlé", async () => {
    const user = await makeUser("INVESTOR");
    const path = await uploadPrivateImage(PROOF_BUCKET, `deposits/${user.id}`, JPEG);
    expect(path).toMatch(new RegExp(`^deposits/${user.id}/[0-9a-f-]+\\.jpg$`));
    const row = await prisma.storedFile.findUnique({ where: { bucket_path: { bucket: PROOF_BUCKET, path } } });
    expect(row?.mime).toBe("image/jpeg");
    expect(row?.size).toBe(JPEG.length);
    expect(new Uint8Array(row?.data ?? [])).toEqual(JPEG);
    expect(await signedUrl(PROOF_BUCKET, path)).toBe(`/api/fichiers/${path}`);
  });

  it("chemins logiques : traversées et segments suspects refusés", () => {
    expect(safePath(["operations", "abc123", "x.jpg"])).toBe("operations/abc123/x.jpg");
    expect(safePath(["..", "etc", "passwd"])).toBeNull();
    expect(safePath([".cache", "x"])).toBeNull();
    expect(safePath(["a/../b"])).toBeNull();
    expect(safePath(["operations/../../etc"])).toBeNull();
    expect(safePath([])).toBeNull();
  });
});

describe("service public /api/photos", async () => {
  const { GET } = await import("@/app/api/photos/[...path]/route");
  const hit = async (segments: string[]) =>
    GET(new Request("http://localhost/api/photos"), { params: Promise.resolve({ path: segments }) });

  it("sert une photo enregistrée, avec son type réel et un cache long", async () => {
    const op = await openOperation(admin);
    const url = await addOperationPhoto(admin, op.id, JPEG);
    const res = await hit(url.slice("/api/photos/".length).split("/"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Cache-Control")).toContain("immutable");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
  });

  it("refuse les chemins inexistants, les traversées et les extensions inconnues", async () => {
    const op = await openOperation(admin);
    const url = await addOperationPhoto(admin, op.id, JPEG);
    const segments = url.slice("/api/photos/".length).split("/");
    expect((await hit(segments.slice(0, -1).concat("introuvable.jpg"))).status).toBe(404);
    expect((await hit(["..", "etc", "passwd"])).status).toBe(404);
    expect((await hit(["operations", op.id, "photo.html"])).status).toBe(404);
    expect((await hit([])).status).toBe(404);
  });
});
