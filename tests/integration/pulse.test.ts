// Webhook Chariow (« Pulse ») — réception des ventes et automatisation des dépôts en ligne.
// Contrat : chariow.dev/en/guides/pulses (signature HMAC-SHA256, idempotence par
// x-pulse-delivery-id, événement successful.sale).
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { processPulse, verifyPulseSignature } from "@/lib/services/pulse";
import { addPaymentMethod, createAgent } from "@/lib/services/agents";
import { submitDeposit } from "@/lib/services/deposits";
import { updateSetting } from "@/lib/services/settings";
import type { Actor } from "@/lib/services/types";
import { makeUser, resetDb, walletBalance } from "./helpers";

const SECRET = "whsec_test_0123456789abcdef";
const code = async (p: Promise<unknown>) => {
  try { await p; return "OK"; } catch { return "THROW"; }
};

let admin: Actor, investor: Actor, agentId: string, methodId: string;
const EMAIL_INVESTISSEUR = "investeur@test.local";

async function pulsePayload(over: Record<string, unknown> = {}) {
  return JSON.stringify({
    event: "successful.sale",
    sale: { id: "sal_ABC123", status: "completed", amount: { value: "101000.00", currency: "XOF", formatted: "101 000 FCFA" } },
    product: { id: "prd_gjqvkfct" },
    customer: { email: EMAIL_INVESTISSEUR, country: "BJ" },
    ...over,
  });
}

async function envoyer(body: string, over: { signature?: string | null; deliveryId?: string } = {}) {
  return processPulse({
    rawBody: body,
    signature: over.signature === undefined ? `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}` : over.signature,
    deliveryId: over.deliveryId ?? `dlv_${Math.random().toString(36).slice(2, 12)}`,
    event: "successful.sale",
  });
}

beforeEach(async () => {
  await resetDb();
  // L'agent système Chariow est rattaché au Bénin (comme en production, hors Togo).
  await prisma.country.create({ data: { code: "BJ", name: "Bénin", flag: "🇧🇯", dialCode: "+229", currency: "XOF", timezone: "Africa/Porto-Novo" } });
  admin = await makeUser("ADMIN");
  // Investisseur avec un email connu : le Pulse le retrouve par customer.email.
  investor = await prisma.user.create({
    data: { email: EMAIL_INVESTISSEUR, firstName: "Awa", lastName: "Test", passwordHash: "x", countryCode: "BJ", role: "INVESTOR", status: "ACTIVE", emailVerifiedAt: new Date() },
  }).then(async (u) => {
    const { getUserWallet } = await import("@/lib/ledger/ledger");
    await prisma.$transaction((tx) => getUserWallet(tx, u.id));
    return { id: u.id, role: u.role } as Actor;
  });
  await updateSetting(await makeUser("SUPER_ADMIN"), "CHARIOW_PULSE_SECRET", SECRET, "test");
  // Agent système Chariow, comme créé par init-sqlite (en ligne, hors Togo).
  const { agentId: id } = await createAgent(admin, {
    email: "agent-enligne@test.local", firstName: "Paiement en ligne", lastName: "Chariow", displayName: "Paiement en ligne — Chariow",
    countryCode: "TG", city: "En ligne", zone: null, hours: "24 h/7 j", instructions: null, supportContact: null, canDeposit: true, status: "ACTIVE",
  });
  agentId = id;
  await prisma.agent.update({ where: { id: agentId }, data: { online: true, countryCode: "BJ" } });
  await addPaymentMethod(admin, agentId, { provider: "Chariow — paiement en ligne", accountName: "INTERGLOBE", accountNumber: "axxoyunr.mychariow.com", currency: "XOF", minAmount: 2_500n, maxAmount: null, feeFixed: 0n, feeBps: 0, delay: null });
  methodId = (await prisma.agentPaymentMethod.findFirstOrThrow({ where: { agentId } })).id;
});

describe("signature HMAC", () => {
  it("accepte une signature valide et rejette les autres", () => {
    const corps = "{}";
    expect(verifyPulseSignature(corps, `sha256=${createHmac("sha256", SECRET).update(corps).digest("hex")}`, SECRET)).toBe(true);
    expect(verifyPulseSignature(corps, null, SECRET)).toBe(false);
    expect(verifyPulseSignature(corps, "sha256=deadbeef", SECRET)).toBe(false);
    expect(verifyPulseSignature(corps, "sha256=" + "a".repeat(64), SECRET)).toBe(false);
  });

  it("sans secret configuré, le webhook refuse tout (503)", async () => {
    await updateSetting(await makeUser("SUPER_ADMIN"), "CHARIOW_PULSE_SECRET", "", "test");
    const r = await envoyer(await pulsePayload());
    expect(r.status).toBe(503);
  });

  it("une signature invalide est rejetée (401) sans rien mémoriser", async () => {
    const r = await envoyer(await pulsePayload(), { signature: "sha256=" + "0".repeat(64) });
    expect(r.status).toBe(401);
    expect(await prisma.pulseDelivery.count()).toBe(0);
  });
});

describe("rattachement des ventes Chariow", () => {
  it("confirmé et crédité automatiquement quand la référence déclarée correspond", async () => {
    const d = await submitDeposit({ userId: investor.id, methodId, amountLocal: 101_000n, payerReference: "sal_ABC123" });
    const r = await envoyer(await pulsePayload());
    expect(r.status).toBe(200);
    expect(r.message).toContain("CREDITED");
    expect((await prisma.depositRequest.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("CREDITED");
    expect(await walletBalance(investor.id)).toBe(101_000n);
  });

  it("la référence déclarée est rapprochée sans tenir compte de la casse", async () => {
    const d = await submitDeposit({ userId: investor.id, methodId, amountLocal: 101_000n, payerReference: "SAL_abc123" });
    const r = await envoyer(await pulsePayload());
    expect(r.message).toContain("CREDITED");
    expect((await prisma.depositRequest.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("CREDITED");
  });

  it("repli : sans référence déclarée, la vente rattache le dernier dépôt en attente", async () => {
    const d = await submitDeposit({ userId: investor.id, methodId, amountLocal: 101_000n, payerReference: "commande oubliée" });
    const r = await envoyer(await pulsePayload());
    expect(r.message).toContain("CREDITED");
    expect((await prisma.depositRequest.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("CREDITED");
  });

  it("un montant différent du dépôt attendu passe en litige (jamais de crédit aveugle)", async () => {
    const d = await submitDeposit({ userId: investor.id, methodId, amountLocal: 101_000n, payerReference: "sal_ABC123" });
    const r = await envoyer(await pulsePayload({ sale: { id: "sal_ABC123", amount: { value: "50000.00", currency: "XOF" } } }));
    expect(r.status).toBe(200);
    const après = await prisma.depositRequest.findUniqueOrThrow({ where: { id: d.id } });
    expect(après.status).toBe("DISPUTED");
    expect(await walletBalance(investor.id)).toBe(0n);
  });

  it("une vente sans dépôt en attente est acquittée sans action (200)", async () => {
    const r = await envoyer(await pulsePayload({ sale: { id: "sal_AUTRE", amount: { value: "101000.00", currency: "XOF" } } }));
    expect(r.status).toBe(200);
    expect(r.message).toContain("ignoré");
    expect(await prisma.pulseDelivery.count()).toBe(1);
  });

  it("une même livraison (x-pulse-delivery-id) n'est jamais traitée deux fois", async () => {
    const d = await submitDeposit({ userId: investor.id, methodId, amountLocal: 101_000n, payerReference: "sal_ABC123" });
    const corps = await pulsePayload();
    const r1 = await envoyer(corps, { deliveryId: "dlv_fixed_1" });
    const r2 = await envoyer(corps, { deliveryId: "dlv_fixed_1" });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r2.message).toBe(r1.message);
    expect(await prisma.pulseDelivery.count()).toBe(1);
    expect((await prisma.depositRequest.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("CREDITED");
    expect(await walletBalance(investor.id)).toBe(101_000n); // un seul crédit
  });

  it("un événement autre que successful.sale est ignoré", async () => {
    // L'événement est lu depuis l'en-tête x-pulse-event (prioritaire) ou le corps.
    const corps = await pulsePayload({ event: "abandoned.sale" });
    const r = await processPulse({
      rawBody: corps,
      signature: `sha256=${createHmac("sha256", SECRET).update(corps).digest("hex")}`,
      deliveryId: `dlv_${Math.random().toString(36).slice(2, 12)}`,
      event: "abandoned.sale",
    });
    expect(r.status).toBe(200);
    expect(r.message).toContain("abandoned.sale");
  });
});
