// Inscription, connexion et sessions — CDC §5.
// La vérification d'adresse e-mail a été retirée : les comptes sont actifs dès l'inscription.
import { createHash, randomBytes, randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import type { VerificationPurpose } from "../domain/enums";
import { inTransaction, prisma } from "../db";
import { DomainError } from "../errors";
import { getUserWallet } from "../ledger/ledger";
import { audit } from "./audit";
import { requirePermission, type Actor } from "./types";
import { can } from "../auth/permissions";
import { isSettableStatus, type SettableStatus } from "../domain/account-status";
import type { Role } from "../domain/enums";

let dummyHash: string | null = null;
const getDummyHash = () => (dummyHash ??= bcrypt.hashSync("interglobe-dummy-password", 12));

export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 jours
const CODE_TTL_MS = 1000 * 60 * 15;
const LOGIN_WINDOW_MS = 1000 * 60 * 15;
const MAX_LOGIN_FAILURES = 5;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function validatePassword(pw: string): string | null {
  if (pw.length < 10) return "Le mot de passe doit contenir au moins 10 caractères.";
  if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) return "Le mot de passe doit contenir des lettres et des chiffres.";
  return null;
}

export interface RegisterInput {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  password: string;
  countryCode: string;
  city?: string;
}

export async function register(input: RegisterInput) {
  const email = input.email.trim().toLowerCase();
  const pwError = validatePassword(input.password);
  if (pwError) throw new DomainError("WEAK_PASSWORD", pwError);
  const country = await prisma.country.findUnique({ where: { code: input.countryCode } });
  if (!country || !country.active) throw new DomainError("COUNTRY_UNAVAILABLE", "Ce pays n'est pas encore ouvert.");
  const exists = await prisma.user.findUnique({ where: { email } });
  if (exists) throw new DomainError("EMAIL_TAKEN", "Un compte existe déjà avec cette adresse e-mail.");
  const passwordHash = await bcrypt.hash(input.password, 12);
  const user = await inTransaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        email,
        phone: input.phone?.trim() || null,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        passwordHash,
        countryCode: country.code,
        city: input.city?.trim() || null,
        // Compte actif dès l'inscription (plus de vérification par e-mail).
        status: "ACTIVE",
        emailVerifiedAt: new Date(),
      },
    });
    await getUserWallet(tx, u.id);
    await audit(tx, { id: u.id, role: u.role as Role }, { action: "user.register", entityType: "User", entityId: u.id, after: { email, country: country.code } });
    return u;
  });
  return { user };
}

/**
 * Génère un code à usage unique (6 chiffres). Seul son hachage est conservé en base.
 * Le code n'est jamais renvoyé à l'application : sans fournisseur e-mail/SMS branché,
 * il est uniquement journalisé dans la console du serveur.
 */
export async function issueCode(userId: string, purpose: VerificationPurpose): Promise<void> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await prisma.verificationCode.updateMany({ where: { userId, purpose, usedAt: null }, data: { usedAt: new Date() } });
  await prisma.verificationCode.create({
    data: { userId, purpose, codeHash: sha256(`${userId}:${code}`), expiresAt: new Date(Date.now() + CODE_TTL_MS) },
  });
  if (process.env.NODE_ENV !== "test") console.info(`[verification] ${purpose} code pour ${userId} : ${code}`);
}

export async function login(emailRaw: string, password: string, meta: { ip?: string | null; userAgent?: string | null }) {
  const email = emailRaw.trim().toLowerCase();
  const since = new Date(Date.now() - LOGIN_WINDOW_MS);
  const failures = await prisma.loginEvent.count({ where: { email, success: false, createdAt: { gte: since } } });
  if (failures >= MAX_LOGIN_FAILURES)
    throw new DomainError("RATE_LIMITED", "Trop de tentatives. Réessayez dans quelques minutes.");

  const user = await prisma.user.findUnique({ where: { email } });
  // hachage factice pour un temps de réponse homogène si le compte n'existe pas
  const ok = await bcrypt.compare(password, user?.passwordHash ?? getDummyHash());
  await prisma.loginEvent.create({ data: { email, userId: user?.id, success: ok && !!user, ip: meta.ip, userAgent: meta.userAgent } });
  if (!user || !ok) throw new DomainError("BAD_CREDENTIALS", "Adresse e-mail ou mot de passe incorrect.");
  // L'absence de vérification d'e-mail n'empêche JAMAIS la connexion : seuls les
  // comptes suspendus ou désactivés sont refusés, avec un message explicite.
  if (user.status === "SUSPENDED")
    throw new DomainError("SUSPENDED", `Ce compte est suspendu${user.suspendedReason ? ` — motif : ${user.suspendedReason}` : ""}. Contactez l'assistance pour le réactiver.`);
  if (user.status === "DISABLED")
    throw new DomainError("DISABLED", `Ce compte est désactivé${user.suspendedReason ? ` — motif : ${user.suspendedReason}` : ""}. Contactez l'assistance.`);

  // Anciens comptes restés « en attente de vérification » : la vérification par
  // e-mail ayant été retirée, la connexion les active automatiquement (une seule fois).
  let effective = user;
  if (user.status === "PENDING_VERIFICATION") {
    effective = await inTransaction(async (tx) => {
      const u = await tx.user.update({ where: { id: user.id }, data: { status: "ACTIVE" } });
      await audit(tx, { id: user.id, role: user.role as Role }, { action: "user.auto_activate", entityType: "User", entityId: user.id, before: { status: user.status }, after: { status: "ACTIVE" } });
      return u;
    });
  }

  const token = randomBytes(32).toString("base64url");
  await prisma.session.create({
    data: { tokenHash: sha256(token), userId: user.id, expiresAt: new Date(Date.now() + SESSION_TTL_MS), ip: meta.ip, userAgent: meta.userAgent },
  });
  return { user: effective, token };
}

export async function getUserBySessionToken(token: string) {
  const session = await prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  if (!session || session.expiresAt < new Date()) return null;
  // Seuls les comptes suspendus ou désactivés perdent l'accès — jamais un
  // compte dont l'adresse e-mail n'est pas vérifiée.
  if (session.user.status === "SUSPENDED" || session.user.status === "DISABLED") return null;
  return session.user;
}

export async function logout(token: string) {
  await prisma.session.deleteMany({ where: { tokenHash: sha256(token) } });
}

export async function logoutAll(userId: string) {
  await prisma.session.deleteMany({ where: { userId } });
}

export async function setUserStatus(
  actor: Actor,
  userId: string,
  status: SettableStatus,
  reason: string,
) {
  requirePermission(actor, "users.manage");
  if (!isSettableStatus(status)) throw new DomainError("INVALID", "Statut inconnu.");
  // Motif facultatif : une valeur par défaut est journalisée quand il est absent.
  const motif = reason.trim() || "Décision de l'équipe";
  if (actor.id === userId) throw new DomainError("SELF", "Vous ne pouvez pas modifier votre propre statut.");
  await inTransaction(async (tx) => {
    const u = await tx.user.findUnique({ where: { id: userId } });
    if (!u) throw new DomainError("NOT_FOUND", "Utilisateur introuvable.");
    assertCanManage(actor, u.role as Role);
    // La vérification de l'adresse e-mail n'intervient JAMAIS dans cette
    // décision : un compte à e-mail non vérifié peut être actif, suspendu ou
    // désactivé indépendamment.
    await tx.user.update({
      where: { id: userId },
      data: { status, suspendedReason: status === "ACTIVE" ? null : motif },
    });
    // Suspendu ou désactivé : toutes les sessions du compte sont fermées.
    if (status !== "ACTIVE") await tx.session.deleteMany({ where: { userId } });
    const action = status === "ACTIVE" ? "user.activate" : status === "SUSPENDED" ? "user.suspend" : "user.disable";
    await audit(tx, actor, { action, entityType: "User", entityId: userId, before: { status: u.status }, after: { status }, reason: motif });
  });
}

// ─────────────────────────── Gestion des comptes par l'administration ───────────────────────────

/** Un administrateur gère les investisseurs ; seuls les super administrateurs gèrent le personnel. */
function assertCanManage(actor: Actor, targetRole: Role) {
  if (targetRole !== "INVESTOR" && !can(actor.role, "staff.manage"))
    throw new DomainError("FORBIDDEN", "Seul un super administrateur peut gérer un compte du personnel.");
}

export interface ProfileInput {
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  countryCode: string;
  city: string | null;
}

export async function updateUserProfile(actor: Actor, userId: string, input: ProfileInput, reason: string) {
  requirePermission(actor, "users.manage");
  const motif = reason.trim() || "Mise à jour du profil par l'équipe";
  const email = input.email.trim().toLowerCase();
  await inTransaction(async (tx) => {
    const u = await tx.user.findUnique({ where: { id: userId } });
    if (!u) throw new DomainError("NOT_FOUND", "Utilisateur introuvable.");
    if (u.id !== actor.id) assertCanManage(actor, u.role as Role);
    const country = await tx.country.findUnique({ where: { code: input.countryCode } });
    if (!country) throw new DomainError("INVALID", "Pays inconnu.");
    if (email !== u.email && (await tx.user.findUnique({ where: { email } })))
      throw new DomainError("EMAIL_TAKEN", "Cette adresse e-mail est déjà utilisée par un autre compte.");
    const data = { firstName: input.firstName.trim(), lastName: input.lastName.trim(), email, phone: input.phone?.trim() || null, countryCode: country.code, city: input.city?.trim() || null };
    await tx.user.update({ where: { id: userId }, data });
    await audit(tx, actor, {
      action: "user.profile.update",
      entityType: "User",
      entityId: userId,
      before: { firstName: u.firstName, lastName: u.lastName, email: u.email, phone: u.phone, countryCode: u.countryCode, city: u.city },
      after: data,
      reason: motif,
    });
  });
}

/** Réinitialisation du mot de passe par un super administrateur : génère un mot de passe
 * temporaire (affiché une seule fois), ferme toutes les sessions du compte.
 */
export async function adminResetPassword(actor: Actor, userId: string, reason: string): Promise<string> {
  requirePermission(actor, "staff.manage");
  const motif = reason.trim() || "Réinitialisation demandée par l'administrateur";
  if (actor.id === userId) throw new DomainError("SELF", "Utilisez votre propre espace pour changer votre mot de passe.");
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const temp = Array.from({ length: 14 }, () => alphabet[randomInt(alphabet.length)]).join("") + String(randomInt(10));
  const passwordHash = await bcrypt.hash(temp, 12);
  await inTransaction(async (tx) => {
    const u = await tx.user.findUnique({ where: { id: userId } });
    if (!u) throw new DomainError("NOT_FOUND", "Utilisateur introuvable.");
    await tx.user.update({ where: { id: userId }, data: { passwordHash } });
    await tx.session.deleteMany({ where: { userId } });
    await audit(tx, actor, { action: "user.password.reset", entityType: "User", entityId: userId, reason: motif });
  });
  return temp;
}

/** Changement de son propre mot de passe (tout utilisateur connecté). */
export async function changeOwnPassword(userId: string, current: string, next: string) {
  const err = validatePassword(next);
  if (err) throw new DomainError("WEAK_PASSWORD", err);
  const u = await prisma.user.findUnique({ where: { id: userId } });
  if (!u || !(await bcrypt.compare(current, u.passwordHash))) throw new DomainError("BAD_CREDENTIALS", "Mot de passe actuel incorrect.");
  const passwordHash = await bcrypt.hash(next, 12);
  await inTransaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash } });
    await audit(tx, { id: userId, role: u.role as Role }, { action: "user.password.change", entityType: "User", entityId: userId });
  });
}
