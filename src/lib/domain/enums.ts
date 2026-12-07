// Énumérations du domaine — SQLite ne connaît pas les types énumérés PostgreSQL :
// les valeurs sont stockées en TEXT et typées ici côté TypeScript (voir prisma/schema.prisma).
// Ces unions reproduisent EXACTEMENT les anciennes énumérations Prisma : aucun comportement
// métier n'est modifié, les valeurs restent les mêmes partout dans l'application.

export type Role = "INVESTOR" | "AGENT" | "ADMIN" | "FINANCE" | "SUPER_ADMIN";

export type UserStatus = "PENDING_VERIFICATION" | "ACTIVE" | "SUSPENDED" | "DISABLED";

export type VerificationPurpose = "EMAIL" | "PASSWORD_RESET";

export type OperationStatus =
  | "DRAFT"
  | "IN_REVIEW"
  | "PUBLISHED"
  | "FUNDING_OPEN"
  | "FUNDED"
  | "ACQUISITION"
  | "REPAIR"
  | "READY_FOR_SALE"
  | "ON_SALE"
  | "SOLD"
  | "CLOSING_PENDING"
  | "CLOSED"
  | "SUSPENDED"
  | "CANCELLED"
  | "ARCHIVED";

export type ExpenseCategory =
  | "ACQUISITION"
  | "TRANSPORT"
  | "STORAGE"
  | "PARTS"
  | "LABOR"
  | "ADMIN_FEES"
  | "TAXES"
  | "SALE_FEES"
  | "COMMISSIONS"
  | "OTHER";

export type ExpenseStatus = "PENDING" | "APPROVED" | "REJECTED";

export type InvestmentStatus = "ACTIVE" | "SETTLED" | "REFUNDED";

export type ClosureStatus = "DRAFT" | "VALIDATED";

export type SettlementStatus = "PENDING_VALIDATION" | "CLAIMABLE" | "CLAIMED";

export type LedgerAccountType = "USER_WALLET" | "OPERATION_POOL" | "COMPANY" | "EXTERNAL";

export type LedgerTransactionType =
  | "DEPOSIT"
  | "WITHDRAWAL"
  | "INVESTMENT"
  | "REFUND"
  | "CLOSURE_FUNDING"
  | "CLAIM"
  | "ADJUSTMENT"
  | "REVERSAL";

export type AgentStatus = "PENDING" | "ACTIVE" | "UNAVAILABLE" | "SUSPENDED";

export type DepositStatus =
  | "AWAITING_AGENT"
  | "CONFIRMED_BY_AGENT"
  | "CREDITED"
  | "REJECTED"
  | "EXPIRED"
  | "CANCELLED"
  | "DISPUTED";

export type WithdrawalStatus = "PENDING" | "APPROVED" | "COMPLETED" | "FAILED" | "REJECTED" | "CANCELLED";
