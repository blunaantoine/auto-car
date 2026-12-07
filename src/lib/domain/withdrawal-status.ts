// Cycle de vie d'une demande de retrait — source unique des libellés et des
// transitions autorisées. La machine à états est pure et testée indépendamment
// de la base (tests/unit/admin-refonte.test.ts).
//
// PENDING    : demandée par l'investisseur — montant RÉSERVÉ (débité) sur son portefeuille.
// APPROVED   : approuvée par l'administration — transfert en préparation, montant toujours réservé.
// COMPLETED  : paiement effectué — définitif, la réservation est consommée.
// FAILED     : échec de paiement — montant recrédité (écriture inverse au grand livre).
// REJECTED   : refusée par l'administration — montant recrédité (écriture inverse).
// CANCELLED  : annulée par l'investisseur — montant recrédité (écriture inverse).

import type { WithdrawalStatus } from "./enums";

export const WITHDRAWAL_STATUS_LABELS: Record<WithdrawalStatus, string> = {
  PENDING: "En attente",
  APPROVED: "Approuvé — transfert en cours",
  COMPLETED: "Paiement effectué",
  FAILED: "Échec de paiement",
  REJECTED: "Refusé",
  CANCELLED: "Annulé",
};

/** Libellé court (pastilles, onglets). */
export const WITHDRAWAL_STATUS_SHORT: Record<WithdrawalStatus, string> = {
  PENDING: "En attente",
  APPROVED: "Approuvé",
  COMPLETED: "Payé",
  FAILED: "Échec",
  REJECTED: "Refusé",
  CANCELLED: "Annulé",
};

/** Transitions autorisées : clé = statut courant, valeurs = statuts cibles. */
export const WITHDRAWAL_TRANSITIONS: Record<WithdrawalStatus, readonly WithdrawalStatus[]> = {
  PENDING: ["APPROVED", "COMPLETED", "REJECTED", "CANCELLED"],
  APPROVED: ["COMPLETED", "FAILED"],
  // statuts finaux : aucune transition
  COMPLETED: [],
  FAILED: [],
  REJECTED: [],
  CANCELLED: [],
};

/** Une demande déjà payée ne peut jamais être payée ni modifiée une seconde fois. */
export function canTransit(from: string, to: WithdrawalStatus): boolean {
  const allowed = WITHDRAWAL_TRANSITIONS[from as WithdrawalStatus];
  return Array.isArray(allowed) && allowed.includes(to);
}

/** Statuts pour lesquels le montant est réservé (débité) sur le portefeuille. */
export const RESERVING_STATUSES: readonly WithdrawalStatus[] = ["PENDING", "APPROVED"];

/** Statuts dont la réservation a été libérée par écriture inverse. */
export const RELEASED_STATUSES: readonly WithdrawalStatus[] = ["REJECTED", "CANCELLED", "FAILED"];

export function isReserving(status: string): boolean {
  return (RESERVING_STATUSES as readonly string[]).includes(status);
}

export function isReleased(status: string): boolean {
  return (RELEASED_STATUSES as readonly string[]).includes(status);
}

const FINAL_STATUSES: readonly WithdrawalStatus[] = ["COMPLETED", "FAILED", "REJECTED", "CANCELLED"];

/** True si la demande est définitivement terminée (payée ou sortie sans paiement). */
export function isFinal(status: string): boolean {
  return (FINAL_STATUSES as readonly string[]).includes(status);
}
