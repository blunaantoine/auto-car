"use client";

// Analyse IA d'une photo de véhicule pour pré-remplir le formulaire d'ajout
// d'opération. L'utilisateur choisit 1 à 3 photos, l'API /api/ai/analyze-vehicle
// renvoie les champs reconnus (marque, modèle, année, état, dommages, textes)
// et seuls les champs encore vides sont complétés — jamais écrasés.

import { useRef, useState } from "react";

const CHAMPS = ["make", "model", "year", "condition", "damageDescription", "title", "description", "risks"] as const;
const MAX_PHOTOS = 3;
const TAILLE_MAX = 1280; // dimension maximale envoyée au modèle (redimensionnée)

async function reduireImage(fichier: File): Promise<string> {
  const bitmap = await createImageBitmap(fichier);
  const echelle = Math.min(1, TAILLE_MAX / Math.max(bitmap.width, bitmap.height));
  const l = Math.round(bitmap.width * echelle);
  const h = Math.round(bitmap.height * echelle);
  const canevas = document.createElement("canvas");
  canevas.width = l;
  canevas.height = h;
  canevas.getContext("2d")!.drawImage(bitmap, 0, 0, l, h);
  return canevas.toDataURL("image/jpeg", 0.85);
}

export function AiVehicleAnalyzer() {
  const racine = useRef<HTMLDivElement | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [message, setMessage] = useState<{ ton: "ok" | "erreur"; texte: string } | null>(null);
  const [nbPhotos, setNbPhotos] = useState(0);

  async function analyser() {
    const entree = racine.current?.querySelector<HTMLInputElement>('input[type="file"]');
    const fichiers = Array.from(entree?.files ?? []).slice(0, MAX_PHOTOS);
    if (!fichiers.length) {
      setMessage({ ton: "erreur", texte: "Choisissez d'abord une photo du véhicule." });
      return;
    }
    setEnCours(true);
    setMessage(null);
    try {
      const images = await Promise.all(fichiers.map(reduireImage));
      const reponse = await fetch("/api/ai/analyze-vehicle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images }),
      });
      const donnees = (await reponse.json().catch(() => null)) as { fields?: Record<string, string>; error?: string } | null;
      if (!reponse.ok || !donnees) {
        setMessage({ ton: "erreur", texte: donnees?.error ?? "L'analyse a échoué — remplissez le formulaire manuellement." });
        return;
      }
      const formulaire = racine.current?.closest("form");
      if (!formulaire) {
        setMessage({ ton: "erreur", texte: "Formulaire introuvable." });
        return;
      }
      let remplis = 0;
      for (const nom of CHAMPS) {
        const valeur = donnees.fields?.[nom];
        if (!valeur) continue;
        const champ = formulaire.elements.namedItem(nom);
        if (!(champ instanceof HTMLInputElement || champ instanceof HTMLTextAreaElement)) continue;
        if (champ.value.trim()) continue; // jamais écraser une saisie existante
        champ.value = valeur;
        champ.dispatchEvent(new Event("input", { bubbles: true })); // sauvegarde du brouillon
        remplis += 1;
      }
      setMessage(
        remplis > 0
          ? { ton: "ok", texte: `${remplis} champ${remplis > 1 ? "s" : ""} pré-rempli${remplis > 1 ? "s" : ""} par l'IA — vérifiez et ajustez avant de créer le brouillon.` }
          : { ton: "ok", texte: "L'IA n'a rien ajouté : les champs concernés sont déjà renseignés." },
      );
    } catch {
      setMessage({ ton: "erreur", texte: "L'analyse a échoué (réseau) — réessayez ou remplissez manuellement." });
    } finally {
      setEnCours(false);
    }
  }

  return (
    <div ref={racine} className="rounded-xl border border-dashed border-line bg-paper p-4">
      <p className="text-sm font-semibold text-ink">Pré-remplir avec l&apos;IA</p>
      <p className="mt-1 text-xs text-muted">
        Choisissez 1 à 3 photos du véhicule : la marque, le modèle, l&apos;état et les textes seront proposés automatiquement. Les champs déjà remplis ne sont jamais écrasés.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="block max-w-full text-sm"
          onChange={(e) => setNbPhotos(e.target.files?.length ?? 0)}
        />
        <button type="button" className="btn-accent" onClick={analyser} disabled={enCours || nbPhotos === 0}>
          {enCours ? "Analyse en cours…" : "Analyser et pré-remplir"}
        </button>
      </div>
      {message && (
        <p role="status" className={`mt-2 text-sm ${message.ton === "ok" ? "text-emerald-800" : "text-red-700"}`}>
          {message.texte}
        </p>
      )}
    </div>
  );
}
