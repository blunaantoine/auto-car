import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import type { Role } from "@/lib/domain/enums";

// Analyse IA d'une photo de véhicule : pré-remplit le formulaire d'ajout
// d'opération (marque, modèle, année, état, dommages, textes de présentation).
//
// Configuration (dans .env, format OpenAI-compatible) :
//   AI_API_KEY   — clé d'API du fournisseur (obligatoire pour activer la fonction)
//   AI_API_URL   — endpoint de chat/completions compatible OpenAI
//                  (défaut : https://api.z.ai/api/paas/v4/chat/completions)
//   AI_MODEL     — modèle vision (défaut : glm-4.5v)
//   AI_TIMEOUT_MS — délai maximum d'inférence en ms (défaut : 180000 = 3 min,
//                  adapté à un modèle local Ollama sur CPU sans GPU)
// Ollama auto-hébergé sur le VPS : AI_API_URL="http://127.0.0.1:11434/v1/chat/completions",
// AI_MODEL=<modèle vision installé — voir `ollama list`>, AI_API_KEY=<valeur quelconque>.
// Sans AI_API_KEY, la route répond 503 : le formulaire reste simplement manuel.

const REQUETE = z.object({
  images: z
    .array(z.string().startsWith("data:image/"))
    .min(1, "Envoyez au moins une photo.")
    .max(3, "3 photos maximum."),
});

const REPONSE = z.object({
  make: z.string().max(80).optional(),
  model: z.string().max(120).optional(),
  year: z.string().max(10).optional(),
  condition: z.string().max(200).optional(),
  damageDescription: z.string().max(2000).optional(),
  title: z.string().max(120).optional(),
  description: z.string().max(2000).optional(),
  risks: z.string().max(2000).optional(),
});

const TAILLE_MAX_IMAGE = 6_000_000; // ~4,5 Mo par image en base64
// 3 minutes par défaut : sur un VPS sans GPU, une analyse vision locale est
// lente (chargement du modèle en RAM au premier appel + inférence CPU).
const TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS) || 180_000;

const CONSIGNE = `Tu es un expert automobile. Analyse la ou les photos de ce véhicule (projet de rachat-reconditionnement-revente en Afrique de l'Ouest).
Réponds UNIQUEMENT avec un objet JSON valide, sans texte autour, au format exact :
{"make":"","model":"","year":"","condition":"","damageDescription":"","title":"","description":"","risks":""}
- make : marque (ex. Toyota) ; model : modèle (ex. Yaris) ; year : année (4 chiffres) si identifiable.
- condition : état apparent (ex. « Accidenté avant, roulant », « Bon état apparent »).
- damageDescription : dommages visibles (carrosserie, phares, vitres, pneus, intérieur…), 1 à 3 phrases.
- title : titre d'opération attractif et factuel, en français, maximum 90 caractères.
- description : description commerciale concise (2 à 4 phrases, français).
- risks : 2 ou 3 risques spécifiques à ce véhicule (pièces, coûts de réparation, incertitudes), français.
Toute valeur inconnue reste "". N'invente pas une plaque d'immatriculation ni un kilométrage.`;

export async function POST(request: Request) {
  // Réservé aux opérations back-office (même permission que la création d'opération).
  const user = await getCurrentUser();
  if (!user || !can(user.role as Role, "operations.manage"))
    return NextResponse.json({ error: "Accès refusé." }, { status: 403 });

  const cle = process.env.AI_API_KEY;
  if (!cle)
    return NextResponse.json(
      { error: "Analyse IA non configurée : ajoutez AI_API_KEY dans le fichier .env du serveur." },
      { status: 503 },
    );

  let corps: unknown;
  try {
    corps = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }
  const parsed = REQUETE.safeParse(corps);
  if (!parsed.success)
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Requête invalide." }, { status: 400 });
  if (parsed.data.images.some((i) => i.length > TAILLE_MAX_IMAGE))
    return NextResponse.json({ error: "Image trop volumineuse (4 Mo maximum par photo)." }, { status: 413 });

  const contenu = [
    { type: "text", text: CONSIGNE },
    ...parsed.data.images.map((url) => ({ type: "image_url", image_url: { url } })),
  ];

  const url = process.env.AI_API_URL || "https://api.z.ai/api/paas/v4/chat/completions";
  const modele = process.env.AI_MODEL || "glm-4.5v";

  const controleur = new AbortController();
  const minuteur = setTimeout(() => controleur.abort(), TIMEOUT_MS);
  let reponse: Response;
  try {
    reponse = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cle}` },
      body: JSON.stringify({
        model: modele,
        messages: [{ role: "user", content: contenu }],
        temperature: 0.2,
        max_tokens: 1500,
      }),
      signal: controleur.signal,
    });
  } catch {
    clearTimeout(minuteur);
    return NextResponse.json({ error: "Le service d'analyse IA ne répond pas — réessayez dans un instant." }, { status: 502 });
  }
  clearTimeout(minuteur);

  if (!reponse.ok) {
    return NextResponse.json(
      { error: `Le service d'analyse IA a renvoyé une erreur (${reponse.status}) — vérifiez AI_API_KEY et AI_MODEL.` },
      { status: 502 },
    );
  }

  const donnees = (await reponse.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
  const brut = donnees?.choices?.[0]?.message?.content?.trim() ?? "";
  // Le modèle peut encadrer le JSON de balises markdown : on extrait le premier objet.
  const debut = brut.indexOf("{");
  const fin = brut.lastIndexOf("}");
  if (debut === -1 || fin <= debut)
    return NextResponse.json({ error: "L'analyse IA n'a pas renvoyé de résultat exploitable — remplissez le formulaire manuellement." }, { status: 502 });

  let objet: unknown;
  try {
    objet = JSON.parse(brut.slice(debut, fin + 1));
  } catch {
    return NextResponse.json({ error: "Réponse IA illisible — remplissez le formulaire manuellement." }, { status: 502 });
  }
  const champs = REPONSE.safeParse(objet);
  if (!champs.success)
    return NextResponse.json({ error: "Réponse IA incomplète — remplissez le formulaire manuellement." }, { status: 502 });

  // On ne renvoie que les champs non vides : le formulaire reste maître.
  const resultats = Object.fromEntries(Object.entries(champs.data).filter(([, v]) => v && v.trim())) as Record<string, string>;
  return NextResponse.json({ fields: resultats });
}
