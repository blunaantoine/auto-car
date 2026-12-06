// Photos du véhicule — SQLite : la liste est stockée en JSON dans le champ
// Vehicle.photos (TEXT). Ces helpers centralisent la sérialisation/désérialisation
// afin que le reste de l'application continue de manipuler de simples listes.
import type { Vehicle } from "@prisma/client";

/** Lit la liste JSON des photos d'un véhicule (résiste à un champ vide ou corrompu). */
export function photosOf(vehicle: Pick<Vehicle, "photos">): string[] {
  try {
    const v = JSON.parse(vehicle.photos) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Sérialise la liste des photos pour le stockage (JSON compact). */
export function serializePhotos(list: string[]): string {
  return JSON.stringify(list);
}
