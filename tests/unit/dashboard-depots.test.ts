// Visibilité back-office des dépôts et retraits lancés chez un agent local ou sur Chariow :
// le tableau de bord met en avant les dépôts en attente (« À traiter » + statistique),
// /admin/depots permet de les confirmer / valider (crédit idempotent du portefeuille) et
// /admin/retraits de traiter les transferts sortants. Contrats vérifiés contre le code
// de production, même convention que admin-refonte.test.ts.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { can } from "@/lib/auth/permissions";

const src = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

describe("tableau de bord — les dépôts en attente sont visibles dès l'accueil admin", () => {
  it("la page interroge les dépôts AWAITING_AGENT et CONFIRMED_BY_AGENT, avec l'agent (local ou Chariow)", () => {
    const s = src("src/app/admin/page.tsx");
    expect(s).toContain('status: { in: ["AWAITING_AGENT", "CONFIRMED_BY_AGENT"] }');
    expect(s).toContain("include: { user: true, agent: true }");
    // Le compteur global couvre les deux statuts (au-delà des 10 affichés).
    expect(s).toContain('groupBy({ by: ["status"], _count: true, _sum: { amountCredited: true }');
    expect(s).toContain("Dépôts à traiter");
  });

  it("chaque dépôt en attente apparaît dans « À traiter » avec le bon libellé et le bon filtre de /admin/depots", () => {
    const s = src("src/app/admin/page.tsx");
    // Libellés distincts : en ligne (Chariow), chez l'agent local, confirmé au-delà du seuil.
    expect(s).toContain('"Dépôt en ligne (Chariow) à confirmer :"');
    expect(s).toContain("\"Dépôt à valider chez l'agent :\"");
    expect(s).toContain('"Dépôt confirmé à valider :"');
    // AWAITING_AGENT → filtre « Chez l'agent », CONFIRMED_BY_AGENT → filtre « À valider ».
    expect(s).toContain('`/admin/depots?filtre=${d.status === "AWAITING_AGENT" ? "attente" : "a-valider"}`');
    // L'état vide « Rien en attente » tient compte des dépôts.
    expect(s).toContain("!pendingDeposits.length");
  });

  it("le libellé distingue l'agent système Chariow (online) d'un agent local", () => {
    const s = src("src/app/admin/page.tsx");
    // La branche AWAITING_AGENT teste d.agent.online — c'est le marqueur Chariow du schéma.
    expect(s).toContain("d.agent.online");
  });
});

describe("les back-offices peuvent valider et créditer (agents locaux + Chariow)", () => {
  it("permissions : ADMIN valide sans l'agent, FINANCE passe la revue, SUPER_ADMIN fait tout", () => {
    expect(can("ADMIN", "deposits.validate")).toBe(true);
    expect(can("SUPER_ADMIN", "deposits.validate")).toBe(true);
    expect(can("FINANCE", "deposits.review")).toBe(true);
    expect(can("SUPER_ADMIN", "deposits.review")).toBe(true);
    // Retraits : tout le back-office traite les demandes.
    for (const r of ["ADMIN", "FINANCE", "SUPER_ADMIN"] as const) {
      expect(can(r, "withdrawals.review")).toBe(true);
    }
    // Un investisseur ou un agent ne peut jamais valider.
    expect(can("INVESTOR", "deposits.validate")).toBe(false);
    expect(can("INVESTOR", "withdrawals.review")).toBe(false);
    expect(can("AGENT", "deposits.review")).toBe(false);
  });

  it("régression /admin/depots : tous les statuts visibles, confirmation Chariow et validation sans l'agent", () => {
    const s = src("src/app/admin/depots/page.tsx");
    // Filtres couvrant tout le cycle, y compris les dépôts encore chez l'agent.
    expect(s).toContain('"a-valider": { label: "À valider", statuses: ["CONFIRMED_BY_AGENT", "DISPUTED"] }');
    expect(s).toContain('attente: { label: "Chez l\'agent", statuses: ["AWAITING_AGENT"] }');
    expect(s).toContain('credites: { label: "Crédités", statuses: ["CREDITED"] }');
    // Confirmation de la réception en ligne (Chariow) par l'équipe financière.
    expect(s).toContain("financeConfirmDepositAction");
    expect(s).toContain("Confirmer la réception (paiement en ligne)");
    // Contournement back-office : crédit direct sans attendre l'agent.
    expect(s).toContain("adminValidateDepositAction");
    expect(s).toContain("Valider sans l");
    // La validation crédite le portefeuille une seule fois.
    expect(s).toContain("crédité");
  });

  it("régression /admin/retraits : approuver, marquer payé, échec et refus sont proposés", () => {
    const s = src("src/app/admin/retraits/page.tsx");
    expect(s).toContain('value="APPROVE"');
    expect(s).toContain('value="COMPLETED"');
    expect(s).toContain('value="FAILED"');
    expect(s).toContain('value="REJECTED"');
    // Le service refuse tout double traitement (machine à états côté serveur).
    const w = src("src/lib/services/withdrawals.ts");
    expect(w).toContain("canTransit(r.status, to)");
  });

  it("le crédit d'un dépôt validé reste idempotent et tracé (aucun double crédit possible)", () => {
    const s = src("src/lib/services/deposits.ts");
    expect(s).toContain('idempotencyKey: `deposit-request:${d.id}`');
    expect(s).toContain('"deposit.admin_validate"');
    expect(s).toContain('"deposit.finance_validate"');
    expect(s).toContain('"deposit.online_confirm"');
  });
});
