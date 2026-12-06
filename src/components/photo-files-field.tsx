"use client";
import { useRef, useState } from "react";
import { MAX_UPLOAD, prepare } from "@/lib/prepare-image";

/**
 * Champ de téléversement du formulaire de création d'opération : les images
 * choisies depuis l'ordinateur ou le téléphone sont réduites dans le navigateur
 * puis replacées dans l'input (DataTransfer) pour partir avec le formulaire —
 * le serveur les enregistre dans la base dès la création du brouillon.
 * L'ajout par lien reste possible à côté (champ « Liens des photos »).
 */
export function PhotoFilesField({ max = 12 }: { max?: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<{ url: string; name: string }[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onChange(files: FileList | null) {
    setMessage(null);
    if (!files?.length) {
      setItems((prev) => {
        for (const p of prev) URL.revokeObjectURL(p.url);
        return [];
      });
      return;
    }
    setBusy(true);
    const list = Array.from(files).slice(0, max);
    const dt = new DataTransfer();
    const kept: { url: string; name: string }[] = [];
    const errs: string[] = [];
    for (const f of list) {
      try {
        const blob = await prepare(f);
        if (blob.size > MAX_UPLOAD) {
          errs.push(`${f.name} : image trop lourde même après réduction.`);
          continue;
        }
        dt.items.add(new File([blob], f.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }));
        kept.push({ url: URL.createObjectURL(blob), name: f.name });
      } catch {
        errs.push(`${f.name} : format non pris en charge.`);
      }
    }
    if (input.current) input.current.files = dt.files;
    setItems((prev) => {
      for (const p of prev) URL.revokeObjectURL(p.url);
      return kept;
    });
    if (list.length < files.length) errs.push(`${max} photos maximum : ${files.length - list.length} image(s) ignorée(s).`);
    setMessage(errs.length ? errs.join(" ") : null);
    setBusy(false);
  }

  return (
    <div>
      <span className="label">Téléverser des photos (facultatif)</span>
      <label className="btn-primary cursor-pointer" aria-disabled={busy}>
        {busy ? "Préparation…" : items.length > 0 ? `Photos prêtes (${items.length}) — changer` : "Choisir des photos"}
        <input
          ref={input}
          type="file"
          name="photoFiles"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="sr-only"
          disabled={busy}
          onChange={(e) => onChange(e.target.files)}
        />
      </label>
      <p className="mt-1 text-xs text-muted">
        JPEG, PNG ou WebP, depuis l&apos;ordinateur ou le téléphone. Réduites automatiquement avant l&apos;envoi.
      </p>
      {items.length > 0 && (
        <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {items.map((it, i) => (
            <li key={it.url} className="overflow-hidden rounded-lg border border-line bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={it.url} alt={`Photo ${i + 1} prête à envoyer`} className="aspect-[4/3] w-full object-cover" />
            </li>
          ))}
        </ul>
      )}
      {message && (
        <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {message}
        </p>
      )}
    </div>
  );
}
