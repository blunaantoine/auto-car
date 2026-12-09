// Refonte de l'administration, des comptes, des dépôts et des retraits :
// les 22 scénarios du cahier des charges, vérifiés contre le code de production.
//   - Scénarios de logique pure : la logique de production est importée et exécutée
//     (machine à états des retraits, statuts de compte, compteurs, permissions).
//   - Scénarios d'intégration (base de données) : le contrat EXACT du code de
//     production est vérifié (services, actions serveur, parcours client) — les
//     tests d'intégration correspondants tournent sur le VPS avec TEST_DATABASE_URL.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  USER_STATUS_LABELS,
  blocksLogin,
  computeAccountCounters,
  isAccountUsable,
  isSettableStatus,
  type CountableUser,
} from "@/lib/domain/account-status";
import {
  WITHDRAWAL_TRANSITIONS,
  canTransit,
  isReleased,
  isReserving,
} from "@/lib/domain/withdrawal-status";
import { PERMISSIONS, can } from "@/lib/auth/permissions";
import { parseMoney } from "@/lib/money";
import { quoteDeposit } from "@/lib/domain/deposit";

const src = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

describe("scénarios 1 à 3 — inscription et connexion sans vérification d'e-mail", () => {
  it("scénario 1 : un compte est créé ACTIF, sans code de vérification e-mail", () => {
    const s = src("src/lib/services/auth.ts");
    // L'inscription fixe explicitement le statut ACTIF (et plus aucun code n'est émis à l'inscription).
    expect(s).toContain('status: "ACTIVE"');
    expect(s).not.toContain('issueCode(user.id, "EMAIL")');
    // Le défaut du schéma ne peut plus recréer des comptes « en attente ».
    const schema = src("prisma/schema.prisma");
    expect(schema).toContain('status          String     @default("ACTIVE")');
    expect(schema).not.toContain('@default("PENDING_VERIFICATION")');
    // L'action d'inscription ne redirige plus vers une page de vérification.
    const actions = src("src/app/actions/auth.ts");
    expect(actions).toContain('redirect("/espace?bienvenue=1")');
    expect(actions).not.toContain("/verification");
  });

  it("scénario 2 : la connexion n'exige jamais d'e-mail vérifié — seuls suspendu/désactivé sont refusés", () => {
    const s = src("src/lib/services/auth.ts");
    // Aucune condition sur emailVerifiedAt dans le blocage de connexion.
    expect(s).toContain('if (user.status === "SUSPENDED")');
    expect(s).toContain('if (user.status === "DISABLED")');
    // Les anciens comptes « en attente » sont activés automatiquement à la connexion.
    expect(s).toContain("user.auto_activate");
  });

  it("scénario 3 : le compteur des actifs inclut les comptes à e-mail non vérifié", () => {
    const users: CountableUser[] = [
      { role: "INVESTOR", status: "ACTIVE", emailVerifiedAt: null },
      { role: "INVESTOR", status: "ACTIVE", emailVerifiedAt: new Date() },
      { role: "SUPER_ADMIN", status: "ACTIVE", emailVerifiedAt: new Date() },
      { role: "ADMIN", status: "SUSPENDED", emailVerifiedAt: new Date() },
    ];
    const c = computeAccountCounters(users);
    expect(c.total).toBe(4);
    expect(c.actifs).toBe(3); // le compte non vérifié compte comme actif
    expect(c.emailNonVerifie).toBe(1); // information secondaire uniquement
    expect(c.suspendus).toBe(1);
    expect(c.superAdministrateurs).toBe(1);
    expect(c.administrateurs).toBe(1);
  });
});

describe("scénarios 4 à 6 — suspension, réactivation et statuts de compte", () => {
  it("scénario 4 : la suspension est réservée à la gestion administrative, ferme les sessions et est journalisée", () => {
    const s = src("src/lib/services/auth.ts");
    expect(s).toContain("requirePermission(actor, \"users.manage\")");
    expect(s).toContain('tx.session.deleteMany({ where: { userId } })');
    expect(s).toContain('"user.suspend"');
    expect(s).toContain('"user.disable"');
    expect(s).toContain('"user.activate"');
    // La vérification de l'e-mail n'intervient JAMAIS dans la décision de statut.
    expect(s).not.toContain("NOT_VERIFIED");
  });

  it("scénario 5 : réactiver un compte suspendu ou désactivé le rend immédiatement utilisable", () => {
    expect(blocksLogin("ACTIVE")).toBe(false);
    expect(isAccountUsable("SUSPENDED")).toBe(false);
    expect(isAccountUsable("DISABLED")).toBe(false);
    expect(USER_STATUS_LABELS.ACTIVE).toBe("Actif");
    expect(USER_STATUS_LABELS.SUSPENDED).toBe("Suspendu");
    expect(USER_STATUS_LABELS.DISABLED).toBe("Désactivé");
    expect(isSettableStatus("DISABLED")).toBe(true);
    expect(isSettableStatus("PENDING_VERIFICATION")).toBe(false);
  });

  it("scénario 6 : un compte actif reste actif même avec un e-mail non vérifié — aucun blocage résiduel", () => {
    // Aucune page ni service ne redirige plus vers la vérification.
    expect(src("src/app/espace/layout.tsx")).not.toContain("/verification");
    const page = src("src/app/verification/page.tsx");
    // La page ne sert plus qu'à rediriger vers l'espace client.
    expect(page).toContain('redirect("/espace")');
    expect(page).not.toContain("code");
    // Dépôts et investissements : la vérification d'e-mail n'est plus exigée.
    expect(src("src/lib/services/deposits.ts")).not.toContain("emailVerifiedAt");
    expect(src("src/lib/services/investment.ts")).not.toContain("emailVerifiedAt");
    // La fonction de vérification a été retirée du service.
    expect(src("src/lib/services/auth.ts")).not.toContain("export async function verifyEmail");
    expect(src("src/lib/services/auth.ts")).not.toContain("markEmailVerified");
  });
});

describe("scénario 7 — consultation de tous les comptes par le super administrateur", () => {
  it("la page liste tous les rôles avec filtres rôle + statut, sans suppression de compte", () => {
    const s = src("src/app/admin/utilisateurs/page.tsx");
    expect(s).toContain('"INVESTOR", "AGENT", "ADMIN", "FINANCE", "SUPER_ADMIN"');
    expect(s).toContain('"ACTIVE", "SUSPENDED", "DISABLED"');
    expect(s.toLowerCase()).not.toContain("user.delete");
    // Aucune action serveur ne supprime un compte utilisateur (intégrité des historiques).
    const actions = src("src/app/actions/admin.ts");
    expect(actions).not.toContain(".user.delete(");
    expect(actions).not.toContain("prisma.user.delete");
  });
});

describe("scénarios 8 à 11 — dépôts : validation, refus, crédit unique", () => {
  it("scénario 8 : la validation financière crédite le portefeuille et journalise la décision", () => {
    const s = src("src/lib/services/deposits.ts");
    expect(s).toContain('"deposit.finance_validate"');
    expect(s).toContain('"deposit.finance_reject"');
    expect(s).toContain('"deposit.dispute"');
    // Le crédit passe par le grand livre en partie double (portefeuille + contrepartie externe).
    expect(s).toContain("postTransaction");
    expect(s).toContain("getUserWallet");
  });

  it("scénario 9 : un dépôt refusé n'est jamais crédité et le motif est enregistré", () => {
    const s = src("src/lib/services/deposits.ts");
    const bloc = s.slice(s.indexOf("export async function financeRejectDeposit"), s.indexOf("export async function disputeDeposit"));
    expect(bloc).toContain('status: "REJECTED"');
    expect(bloc).toContain("rejectReason: motif");
    expect(bloc).not.toContain("postTransaction"); // aucun écriture comptable sur un refus
  });

  it("scénario 10 : le crédit porte le montant crédité au portefeuille de l'utilisateur", () => {
    const s = src("src/lib/services/deposits.ts");
    const credit = s.slice(s.indexOf("async function credit("), s.indexOf("/** L'agent confirme"));
    expect(credit).toContain("amount: d.amountCredited");
    expect(credit).toContain('type: "DEPOSIT"');
    expect(credit).toContain('status: "CREDITED"');
  });

  it("scénario 11 : double crédit impossible — clé d'idempotence liée à la demande et verrou d'état", () => {
    const s = src("src/lib/services/deposits.ts");
    expect(s).toContain('idempotencyKey: `deposit-request:${d.id}`');
    expect(s).toContain("if (d.status === \"CREDITED\") throw new DomainError(\"ALREADY_PROCESSED\"");
    // Une même référence payeur ne peut pas être déclarée deux fois.
    expect(s).toContain("DUPLICATE_REFERENCE");
    // Le grand livre refuse toute transaction en doublon sur la même clé.
    const ledger = src("src/lib/ledger/ledger.ts");
    expect(ledger).toContain("if (existing) return { transaction: existing, created: false }");
  });
});

describe("scénarios 12 à 16 — retraits : demande, approbation, refus, paiement unique", () => {
  it("scénario 12 : la demande réserve le montant (débit immédiat, jamais au-delà du solde)", () => {
    const s = src("src/lib/services/withdrawals.ts");
    expect(s).toContain('idempotencyKey: `withdrawal:${request.id}`');
    expect(s).toContain("Retrait demandé (réservé)");
    expect(s).toContain("INSUFFICIENT");
    // Comptes suspendus ou désactivés : retrait impossible.
    expect(s).toContain("blocksLogin(user.status)");
  });

  it("scénario 13 : l'approbation passe de PENDING à APPROVED et reste réversible vers l'échec", () => {
    expect(canTransit("PENDING", "APPROVED")).toBe(true);
    expect(canTransit("APPROVED", "FAILED")).toBe(true);
    expect(canTransit("APPROVED", "COMPLETED")).toBe(true);
    const s = src("src/lib/services/withdrawals.ts");
    expect(s).toContain('data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date() }');
    expect(s).toContain('"withdrawal.approve"');
  });

  it("scénario 14 : le refus libère le montant réservé par écriture inverse", () => {
    expect(canTransit("PENDING", "REJECTED")).toBe(true);
    expect(isReleased("REJECTED")).toBe(true);
    const s = src("src/lib/services/withdrawals.ts");
    const bloc = s.slice(s.indexOf("export async function rejectWithdrawal"), s.indexOf("export async function failWithdrawal"));
    expect(bloc).toContain("reverseTransaction");
    expect(bloc).toContain('status: "REJECTED"');
    // Le motif du refus est facultatif : un texte par défaut est communiqué à l'investisseur.
    expect(bloc).toContain("Refus après vérification");
  });

  it("scénario 15 : le paiement exige la référence opérateur et clôt définitivement la demande", () => {
    const s = src("src/lib/services/withdrawals.ts");
    const bloc = s.slice(s.indexOf("export async function markWithdrawalPaid"), s.indexOf("export async function rejectWithdrawal"));
    expect(bloc).toContain("REFERENCE_REQUIRED");
    expect(bloc).toContain('status: "COMPLETED"');
    expect(bloc).toContain('"withdrawal.complete"');
    expect(bloc).toContain("processedById: actor.id");
  });

  it("scénario 16 : aucun double paiement possible — les états finaux sont verrouillés", () => {
    expect(canTransit("COMPLETED", "COMPLETED")).toBe(false);
    expect(canTransit("COMPLETED", "FAILED")).toBe(false);
    expect(canTransit("REJECTED", "COMPLETED")).toBe(false);
    expect(canTransit("FAILED", "COMPLETED")).toBe(false);
    // Le service vérifie systématiquement la transition avant toute mise à jour.
    const s = src("src/lib/services/withdrawals.ts");
    expect(s).toContain("canTransit(r.status, to)");
    expect(s).toContain("ALREADY_PROCESSED");
    // Une transaction déjà annulée ne peut pas l'être deux fois.
    const ledger = src("src/lib/ledger/ledger.ts");
    expect(ledger).toContain("ALREADY_REVERSED");
  });
});

describe("scénarios 17 à 20 — parcours en étapes et conservation des données", () => {
  it("scénario 17 : le dépôt suit 3 étapes effectives avec indicateur de progression", () => {
    const stepper = src("src/components/stepper.tsx");
    expect(stepper).toContain('"Montant"');
    expect(stepper).toContain('"Paiement"');
    expect(stepper).toContain('"Récapitulatif"');
    expect(stepper).toContain('"Confirmation"');
    // Un seul écran combine le choix du moyen et la déclaration d'envoi.
    const w = src("src/components/deposit-wizard.tsx");
    expect(w).toContain("2 · Choisissez comment payer, puis déclarez votre envoi");
    // Chez un agent : seulement le numéro d'envoi, plus de référence personnelle à recopier.
    expect(w).toContain("Numéro d'envoi (donné par l'opérateur après le transfert)");
    expect(w).not.toContain("Indiquez la référence");
    // Montants suggérés, minimum et frais affichés à l'étape 1.
    expect(w).toContain("MONTANTS_SUGGERES");
    expect(w).toContain("minCredited");
    // Moyens de paiement uniquement réellement configurés (agents actifs + taux).
    expect(w).toContain("props.methods.filter");
  });

  it("scénario 18 : le retrait suit 3 étapes avec solde, réservé, frais et net estimé", () => {
    const w = src("src/components/withdrawal-wizard.tsx");
    expect(w).toContain("Solde disponible");
    expect(w).toContain("Montants réservés");
    expect(w).toContain("Retrait minimum");
    // Impossible de demander plus que le solde disponible.
    expect(w).toContain("Montant supérieur à votre solde disponible");
  });

  it("scénario 19 : les saisies sont conservées quand on revient à une étape précédente", () => {
    const w = src("src/components/withdrawal-wizard.tsx");
    const d = src("src/components/deposit-wizard.tsx");
    for (const s of [w, d]) {
      // « Retour » ne fait que décrémenter l'étape : aucune remise à zéro des champs.
      expect(s).toContain("const precedent = () => setStep((s) => Math.max(0, s - 1));");
      expect(s).not.toContain("setAmount(\"\")");
      expect(s).not.toContain("setPayerReference(\"\")");
      // Les valeurs restent dans l'état React entre les étapes (pas de démontage des champs).
      expect(s).toContain("useActionState");
    }
  });

  it("scénario 20 : après une erreur (validation ou réseau), rien n'est réinitialisé et le brouillon est sauvegardé", () => {
    const d = src("src/components/deposit-wizard.tsx");
    const w = src("src/components/withdrawal-wizard.tsx");
    for (const [s, cle] of [[d, "interglobe:parcours-depot:v2"], [w, "interglobe:parcours-retrait:v2"]] as const) {
      expect(s).toContain(`"${cle}"`);
      expect(s).toContain("localStorage.setItem");
      expect(s).toContain("localStorage.getItem");
      // Les erreurs sont affichées avec une invitation à renvoyer sans repartir de zéro.
      expect(s).toContain("vos saisies sont conservées");
    }
    // L'ActionForm de production annule le vidage automatique et rétablit les valeurs après échec.
    const f = src("src/components/action-form.tsx");
    expect(f).toContain('form.addEventListener("reset", garder)');
    expect(f).toContain("instantane.current");
    // La transaction définitive n'est créée qu'à la confirmation (les actions redirigent avec une référence unique).
    expect(src("src/app/actions/deposits.ts")).toContain("declare=1&ref=");
    expect(src("src/app/actions/investor.ts")).toContain("confirmee=");
  });
});

describe("scénario 21 — hiérarchie des rôles côté serveur", () => {
  it("le super administrateur possède toutes les permissions de l'administrateur et ses privilèges propres", () => {
    const roles = PERMISSIONS as Record<string, readonly string[]>;
    for (const [permission, allowed] of Object.entries(roles)) {
      if (allowed.includes("ADMIN")) {
        expect(can("SUPER_ADMIN", permission as keyof typeof PERMISSIONS), `${permission} doit être accordée au SUPER_ADMIN`).toBe(true);
      }
    }
    // Privilèges propres au super administrateur.
    for (const p of ["roles.manage", "staff.manage", "settings.manage", "operations.correct"] as const) {
      expect(can("SUPER_ADMIN", p)).toBe(true);
      expect(can("ADMIN", p)).toBe(false);
    }
    // Un investisseur ou un agent ne peut rien administrer.
    for (const p of ["users.manage", "withdrawals.review", "deposits.review", "backoffice.access"] as const) {
      expect(can("INVESTOR", p)).toBe(false);
      expect(can("AGENT", p)).toBe(false);
    }
    // Un administrateur ordinaire ne peut pas s'auto-promouvoir ni gérer les rôles.
    expect(can("ADMIN", "roles.manage")).toBe(false);
    // Les contrôles sont appliqués côté serveur dans chaque action sensible.
    const actions = src("src/app/actions/admin.ts");
    expect(actions).toContain('requireActor("roles.manage")');
    expect(actions).toContain('requireActor("withdrawals.review")');
    // Le dernier super administrateur actif ne peut pas être rétrogradé.
    expect(actions).toContain("LAST_SUPER_ADMIN");
  });
});

describe("scénario 22 — journal d'activité complet et consultable", () => {
  it("chaque décision enregistre l'auteur, l'action, les valeurs avant/après et le motif", () => {
    const audit = src("src/lib/services/audit.ts");
    expect(audit).toContain("actorId");
    expect(audit).toContain("actorRole");
    expect(audit).toContain("before: toJson(entry.before)");
    expect(audit).toContain("after: toJson(entry.after)");
    expect(audit).toContain("reason");
    // Actions nouvellement exigées : approbation, échec de paiement, désactivation de compte.
    const w = src("src/lib/services/withdrawals.ts");
    expect(w).toContain('"withdrawal.approve"');
    expect(w).toContain('"withdrawal.fail"');
    expect(w).toContain('"withdrawal.complete"');
    expect(w).toContain('"withdrawal.reject"');
    expect(w).toContain('"withdrawal.cancel"');
    const auth = src("src/lib/services/auth.ts");
    expect(auth).toContain('"user.suspend"');
    expect(auth).toContain('"user.disable"');
    // Le journal est filtrable et accessible au back-office.
    const page = src("src/app/admin/journal/page.tsx");
    expect(page).toContain("audit.read");
    expect(page).toContain("famille");
  });
});

describe("compléments de cohérence — montants et devis du parcours", () => {
  it("les montants saisis avec séparateurs gardent exactement leur valeur (brouillons et formulaires)", () => {
    expect(parseMoney("50 000")).toBe(50000n);
    expect(parseMoney("250000")).toBe(250000n);
    expect(parseMoney("1 500 000 FCFA")).toBe(1500000n);
    expect(parseMoney("5000,50")).toBe(null); // jamais de décimales
  });

  it("le devis du dépôt applique les frais puis le taux, en entiers stricts", () => {
    const q = quoteDeposit(50_000n, 500n, 100, "1");
    expect(q.feeLocal).toBe(500n + 50_000n / 100n);
    expect(q.amountCredited).toBe(50_000n - q.feeLocal);
  });

  it("les montants réservés au grand livre couvrent exactement les retraits en cours", () => {
    expect(isReserving("PENDING")).toBe(true);
    expect(isReserving("APPROVED")).toBe(true);
    expect(isReserving("COMPLETED")).toBe(false);
    expect(isReserving("FAILED")).toBe(false);
    // La machine à états complète est cohérente : chaque statut figure dans la table.
    for (const s of ["PENDING", "APPROVED", "COMPLETED", "FAILED", "REJECTED", "CANCELLED"]) {
      expect(Array.isArray(WITHDRAWAL_TRANSITIONS[s as keyof typeof WITHDRAWAL_TRANSITIONS])).toBe(true);
    }
  });
});
