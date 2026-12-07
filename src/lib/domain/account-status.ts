// Statuts de compte — source unique des libellés et des règles d'accès.
// Trois notions bien distinctes (cahier des charges partie 1) :
//   1. Compte ACTIF            : utilisable normalement.
//   2. Compte SUSPENDED        : suspendu temporairement par l'administration.
//   3. Compte DISABLED         : désactivé par l'administration.
//   4. Adresse e-mail vérifiée ou non : simple information secondaire conservée
//      dans `emailVerifiedAt` — elle n'est jamais un blocage ni une influence sur le statut.
// La valeur historique PENDING_VERIFICATION ne bloque plus rien : les comptes
// encore dans cet état sont activés automatiquement à la connexion et par le
// script d'initialisation (vps/app/init-sqlite.ts).

import type { UserStatus } from "./enums";

export const USER_STATUS_LABELS: Record<UserStatus | "PENDING_VERIFICATION", string> = {
  ACTIVE: "Actif",
  SUSPENDED: "Suspendu",
  DISABLED: "Désactivé",
  PENDING_VERIFICATION: "En attente (ancien statut)",
};

/** Statuts qui interdisent la connexion et l'usage de l'application. */
const BLOCKING: readonly UserStatus[] = ["SUSPENDED", "DISABLED"];

/** Un compte bloqué est uniquement un compte suspendu ou désactivé — jamais un compte « non vérifié ». */
export function blocksLogin(status: string): boolean {
  return (BLOCKING as readonly string[]).includes(status);
}

/** Compte pleinement actif (le statut historique « en attente » reste utilisable par tolérance). */
export function isActive(status: string): boolean {
  return status === "ACTIVE";
}

/** Compte utilisable : ni suspendu ni désactivé (l'ancien « en attente » passe). */
export function isAccountUsable(status: string): boolean {
  return !blocksLogin(status);
}

export const SETTABLE_STATUSES = ["ACTIVE", "SUSPENDED", "DISABLED"] as const;
export type SettableStatus = (typeof SETTABLE_STATUSES)[number];

export function isSettableStatus(v: string): v is SettableStatus {
  return (SETTABLE_STATUSES as readonly string[]).includes(v);
}

/**
 * Changements de statut autorisés depuis l'administration :
 * tout statut peut être mis à l'un des trois statuts gérés — le changement est
 * journalisé avec l'ancienne valeur, la nouvelle et le motif.
 */
export function canSetStatus(from: string, to: SettableStatus): boolean {
  return isSettableStatus(from) || from === "PENDING_VERIFICATION" ? true : to === "ACTIVE";
}

/** Compteurs du tableau de bord — calcul pur, testé indépendamment de la base. */
export interface AccountCounters {
  total: number;
  actifs: number; // inclut les comptes actifs dont l'e-mail n'est pas vérifié
  suspendus: number; // SUSPENDED + DISABLED
  administrateurs: number;
  superAdministrateurs: number;
  investisseurs: number;
  agents: number;
  finances: number;
  emailNonVerifie: number; // information secondaire uniquement
}

export interface CountableUser {
  role: string;
  status: string;
  emailVerifiedAt: Date | string | null;
}

export function computeAccountCounters(users: CountableUser[]): AccountCounters {
  const c: AccountCounters = {
    total: users.length,
    actifs: 0,
    suspendus: 0,
    administrateurs: 0,
    superAdministrateurs: 0,
    investisseurs: 0,
    agents: 0,
    finances: 0,
    emailNonVerifie: 0,
  };
  for (const u of users) {
    // Un compte est compté « actif » dès qu'il n'est ni suspendu ni désactivé :
    // l'absence de vérification d'e-mail ne le rend jamais inactif.
    if (blocksLogin(u.status)) c.suspendus += 1;
    else c.actifs += 1;
    if (!u.emailVerifiedAt) c.emailNonVerifie += 1;
    if (u.role === "ADMIN") c.administrateurs += 1;
    else if (u.role === "SUPER_ADMIN") c.superAdministrateurs += 1;
    else if (u.role === "INVESTOR") c.investisseurs += 1;
    else if (u.role === "AGENT") c.agents += 1;
    else if (u.role === "FINANCE") c.finances += 1;
  }
  return c;
}
