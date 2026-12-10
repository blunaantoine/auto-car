// Saisie intelligente — point d'entrée unique.
//
// Le composant client (src/components/saisie-intelligente.tsx) appelle
// `analyserAvecProfil` avec un simple identifiant de profil : les profils
// sont des objets sérialisables, le dispatch reste côté client, et le moteur
// reste utilisable côté serveur ou dans les tests.
import type { ResultatAnalyse } from "./types";
import { analyserTexte } from "./moteur";
import { analyserOperation } from "./operation";
import { PROFILS } from "./profils";

/** Analyse un texte avec un profil enregistré (par son identifiant). */
export function analyserAvecProfil(idProfil: string, texte: string): ResultatAnalyse | null {
  if (idProfil === "operation") return analyserOperation(texte);
  const profil = PROFILS[idProfil];
  return profil ? analyserTexte(texte, profil) : null;
}

export { analyserTexte } from "./moteur";
export { analyserOperation, analyserOperation as analyserPourOperation } from "./operation";
export { PROFILS, PROFIL_OPERATION } from "./profils";
export * from "./types";
