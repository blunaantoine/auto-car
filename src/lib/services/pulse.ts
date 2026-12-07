// Réception des événements Chariow (« Pulse ») — automatisation des dépôts en ligne.
//
// Chariow pousse chaque vente réussie vers l'URL du Pulse configurée dans son
// tableau de bord (Automation → Pulses). Contrat documenté sur
// chariow.dev/en/guides/pulses :
//   • chaque livraison porte x-chariow-signature = « sha256=<HMAC-SHA256 du
//     corps brut calculé avec le secret du Pulse> » : toute livraison non signée
//     ou mal signée est rejetée (401) avant le moindre accès à la base ;
//   • x-pulse-delivery-id est stable entre les tentatives d'une même livraison
//     (5 essais, backoff exponentiel) : c'est la clé d'idempotence. Chaque
//     livraison est mémorisée dans PulseDelivery ; un doublon est acquitté avec
//     le même statut que la première réponse, sans retraiter ;
//   • l'événement utile est successful.sale : payload { event, sale, product,
//     customer, store, checkout } avec sale.id (référence de commande
//     « sal_… » ou « test_sale_… »), sale.amount.value/.currency,
//     customer.email et product.id.
//
// Rattachement à une déclaration DEP-… : l'investisseur déclare la référence de
// sa commande Chariow (payerReference). Le Pulse rattache la vente au dépôt le
// plus récent de ce client dont la référence correspond (insensible à la casse),
// pour un agent Chariow (en ligne) ; à défaut, au dernier dépôt en ligne en
// attente du client. Un montant inattendu marque le dépôt DISPUTED — jamais de
// crédit aveugle : la finance tranche dans le back-office.
import { createHmac, timingSafeEqual } from "node:crypto";
import { inTransaction, prisma } from "../db";
import { formatMoney } from "../money";
import { currentRate } from "./agents";
import { notify, audit } from "./audit";
import { getSetting } from "./settings";
import { confirmOnlineDeposit } from "./deposits";

/** Vérifie la signature HMAC-SHA256 « sha256=… » du corps brut avec le secret du Pulse. */
export function verifyPulseSignature(rawBody: string, signatureHeader: string | null, secret: string): boolean {
  if (!signatureHeader) return false;
  const hex = signatureHeader.trim().replace(/^sha256=/, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) return false;
  const attendu = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  try {
    return timingSafeEqual(Buffer.from(hex, "utf8"), Buffer.from(attendu, "utf8"));
  } catch {
    return false;
  }
}

/** Montant Chariow (décimal « 50.00 ») → entier dans la plus petite unité (centimes). */
export function parseChariowAmount(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value)) return null;
  const [entier, décimales = ""] = value.split(".");
  return BigInt(entier) * 100n + BigInt(décimales.padEnd(2, "0").slice(0, 2));
}

interface ChariowPulsePayload {
  event?: string;
  sale?: { id?: string; amount?: { value?: string; currency?: string } };
  product?: { id?: string };
  customer?: { email?: string };
}

const FINANCE_ROLES = ["FINANCE", "SUPER_ADMIN"] as const;

/** Traite une livraison Pulse. Répond toujours 200 quand Chariow ne doit pas retenter
 *  (livraison dupliquée, vente sans rattachement) ; 401 (signature) et 400 (JSON)
 *  sont les seuls cas où l'appel est refusé sans mémorisation. */
export async function processPulse(input: { rawBody: string; signature: string | null; deliveryId: string; event: string }): Promise<{ status: number; message: string }> {
  const secret = await getSetting("CHARIOW_PULSE_SECRET");
  if (!secret) return { status: 503, message: "Pulse non configuré : renseignez le paramètre CHARIOW_PULSE_SECRET." };
  if (!verifyPulseSignature(input.rawBody, input.signature, secret)) return { status: 401, message: "Signature invalide." };

  // Idempotence par livraison : un doublon est acquitté sans retraiter.
  const deliveryId = input.deliveryId.slice(0, 64);
  const déjà = await prisma.pulseDelivery.findUnique({ where: { deliveryId } });
  if (déjà) return { status: déjà.status, message: déjà.message };

  let payload: ChariowPulsePayload;
  try {
    payload = JSON.parse(input.rawBody) as ChariowPulsePayload;
  } catch {
    return { status: 400, message: "JSON invalide." };
  }
  const événement = input.event || payload.event || "";
  if (événement !== "successful.sale")
    return { status: 200, message: `Événement ${événement || "?"} ignoré.` };

  const refCommande = payload.sale?.id?.trim() ?? "";
  const email = payload.customer?.email?.trim().toLowerCase() ?? "";
  if (!email || !refCommande)
    return { status: 200, message: "Vente sans référence ou sans email client : ignorée." };

  const resultat = await inTransaction(async (tx) => {
    const client = await tx.user.findFirst({ where: { email } });
    if (!client) return { action: "ignoré" as const, detail: `aucun compte pour ${email}` };

    // 1) Référence exacte déclarée par l'investisseur (comparaison en majuscules :
    //    SQLite ne supporte pas mode:"insensitive").
    const refMaj = refCommande.toUpperCase();
    let d = await tx.depositRequest.findFirst({
      where: { userId: client.id, agent: { online: true }, OR: [{ payerReference: refMaj }, { payerReference: refCommande }] },
      orderBy: { createdAt: "desc" },
      include: { agent: true },
    });
    let rattachement = "référence déclarée";
    // 2) Repli : dernier dépôt en ligne en attente du client (référence non saisie).
    if (!d) {
      d = await tx.depositRequest.findFirst({
        where: { userId: client.id, status: "AWAITING_AGENT", agent: { online: true } },
        orderBy: { createdAt: "desc" },
        include: { agent: true },
      });
      rattachement = "dernier dépôt en attente";
    }
    if (!d) return { action: "ignoré" as const, detail: `aucun dépôt en ligne en attente pour ${email}` };

    // Montant attendu en devise locale du dépôt : la vente Chariow est libellée
    // dans la devise du pays ; si elle diffère, on convertit via le taux courant.
    const deviseVente = payload.sale?.amount?.currency ?? "";
    const montantVente = parseChariowAmount(payload.sale?.amount?.value);
    let attendu: bigint | null = null;
    if (montantVente !== null) {
      if (deviseVente === d.currency) attendu = d.amountLocal * 100n;
      else {
        const taux = await currentRate(deviseVente, tx);
        if (taux) {
          // amountCredited (XOF) ÷ taux → attendu en devise locale, aux centimes près.
          const t = BigInt(taux.rate.replace(".", "").padEnd(9, "0").slice(0, 9)); // taux × 10^8
          attendu = (d.amountCredited * 100n * 100_000_000n) / t;
        }
      }
    }
    if (montantVente === null || attendu === null || montantVente !== attendu) {
      const détail =
        montantVente === null
          ? "montant illisible"
          : `vente de ${deviseVente || "?"} ${(montantVente / 100n).toLocaleString("fr-FR")} pour un dépôt déclaré à ${d.currency} ${d.amountLocal.toLocaleString("fr-FR")}`;
      if (d.status === "AWAITING_AGENT" || d.status === "CONFIRMED_BY_AGENT") {
        await tx.depositRequest.update({
          where: { id: d.id },
          data: { status: "DISPUTED", reviewNote: `Pulse Chariow (${refCommande}) : ${détail}. Vérification manuelle requise.` },
        });
        const finance = await tx.user.findMany({ where: { role: { in: [...FINANCE_ROLES] }, status: "ACTIVE" }, select: { id: true } });
        for (const f of finance)
          await notify(tx, f.id, "Dépôt Chariow en litige", `${d.reference} : ${détail}.`, "/admin/depots?filtre=a-valider");
        await audit(tx, { id: d.agent.userId, role: "AGENT" }, { action: "pulse.chariow.dispute", entityType: "DepositRequest", entityId: d.id, after: { refCommande, deviseVente } });
      }
      return { action: "litige" as const, detail: `montant inattendu pour ${d.reference} (${détail})` };
    }

    // Montant conforme : confirmation au nom de l'agent système Chariow.
    const statut = await confirmOnlineDeposit(tx, d.id, refCommande, `Pulse Chariow — ${rattachement} · vente ${refCommande}`);
    return { action: statut === "ALREADY_PROCESSED" ? ("déjà traité" as const) : ("confirmé" as const), detail: `${d.reference} → ${statut} (${rattachement})` };
  });

  const message = `Pulse Chariow : ${resultat.action} — ${resultat.detail}`;
  // Toujours mémorisé et acquitté 200 : les cas ci-dessus ne justifient pas de
  // nouvelle tentative (une correction se fait par le back-office, pas par un retry).
  await prisma.pulseDelivery.create({
    data: { deliveryId, event: événement, saleId: refCommande, email, product: payload.product?.id ?? null, status: 200, message },
  });
  return { status: 200, message };
}
