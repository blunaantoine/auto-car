import { NextResponse } from "next/server";
import { processPulse } from "@/lib/services/pulse";

export const dynamic = "force-dynamic";

// Webhook Chariow « Pulse » — URL à coller dans le tableau de bord Chariow
// (Automation → Pulses → Add Pulse). Chaque livraison est signée HMAC-SHA256
// (x-chariow-signature) avec le secret configuré dans les paramètres
// (CHARIOW_PULSE_SECRET) et dédupliquée par x-pulse-delivery-id ; voir
// src/lib/services/pulse.ts pour le contrat complet.
// La réponse est volontairement courte : Chariow expire chaque tentative au
// bout de 30 secondes et retente 5 fois (backoff exponentiel) en cas d'échec.
export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-chariow-signature");
  const deliveryId = request.headers.get("x-pulse-delivery-id") ?? "";
  const event = request.headers.get("x-pulse-event") ?? "";
  if (!deliveryId) return NextResponse.json({ error: "x-pulse-delivery-id manquant" }, { status: 400 });

  try {
    const r = await processPulse({ rawBody, signature, deliveryId, event });
    return NextResponse.json({ message: r.message }, { status: r.status });
  } catch (e) {
    // Erreur inattendue (base indisponible…) : 500 pour que Chariow retente
    // selon sa politique (5 tentatives) plutôt que de perdre la livraison.
    console.error("[chariow-pulse]", e);
    return NextResponse.json({ error: "Erreur interne" }, { status: 500 });
  }
}

// Les livraisons en attente de configuration (secret absent → 503) sont aussi
// retentées par Chariow : rien à faire côté GET.
export async function GET() {
  return NextResponse.json({ error: "Méthode non autorisée" }, { status: 405 });
}
