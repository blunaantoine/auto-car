// Préparation des images dans le navigateur avant l'envoi (composants clients) :
// réduction à 1920 px maximum et conversion JPEG (~0,5 Mo pour une photo de
// téléphone de 5 à 12 Mo) afin de respecter la limite de taille des actions serveur.
export const MAX_SIDE = 1920;
export const MAX_UPLOAD = 4 * 1024 * 1024;

/** Réduit l'image à 1920 px max et la convertit en JPEG. */
export async function prepare(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    if (blob) return blob;
  } catch {
    /* format non décodable par le navigateur : on tente l'envoi tel quel */
  }
  return file;
}
