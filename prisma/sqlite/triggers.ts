// Grand livre et journal d'audit immuables (CDC §6.2 et §12) — version SQLite.
//
// Aucune modification ni suppression n'est possible au niveau de la base :
// tout UPDATE/DELETE sur ces tables est rejeté par ces triggers.
// Les corrections passent exclusivement par une écriture inverse (REVERSAL).
//
// Déployés par vps/app/init-sqlite.ts (VPS) et reposés par le reset des tests.
// Contrainte d'équilibre (somme des écritures = 0, au moins deux écritures) :
// PostgreSQL la vérifiait par un trigger différé en fin de transaction ; SQLite
// ne connaît pas les triggers différés, la vérification est faite par le code
// applicatif (postTransaction) qui est l'unique voie d'écriture — voir
// src/lib/ledger/ledger.ts.

export const SQLITE_TRIGGER_STATEMENTS: string[] = [
  `CREATE TRIGGER IF NOT EXISTS ledger_entry_immutable_u
   BEFORE UPDATE ON "LedgerEntry"
   FOR EACH ROW
   BEGIN
     SELECT RAISE(ABORT, 'Table LedgerEntry immuable : UPDATE interdit (utiliser une écriture inverse)');
   END;`,
  `CREATE TRIGGER IF NOT EXISTS ledger_entry_immutable_d
   BEFORE DELETE ON "LedgerEntry"
   FOR EACH ROW
   BEGIN
     SELECT RAISE(ABORT, 'Table LedgerEntry immuable : DELETE interdit (utiliser une écriture inverse)');
   END;`,
  `CREATE TRIGGER IF NOT EXISTS ledger_transaction_immutable_u
   BEFORE UPDATE ON "LedgerTransaction"
   FOR EACH ROW
   BEGIN
     SELECT RAISE(ABORT, 'Table LedgerTransaction immuable : UPDATE interdit (utiliser une écriture inverse)');
   END;`,
  `CREATE TRIGGER IF NOT EXISTS ledger_transaction_immutable_d
   BEFORE DELETE ON "LedgerTransaction"
   FOR EACH ROW
   BEGIN
     SELECT RAISE(ABORT, 'Table LedgerTransaction immuable : DELETE interdit (utiliser une écriture inverse)');
   END;`,
  `CREATE TRIGGER IF NOT EXISTS audit_log_immutable_u
   BEFORE UPDATE ON "AuditLog"
   FOR EACH ROW
   BEGIN
     SELECT RAISE(ABORT, 'Table AuditLog immuable : UPDATE interdit');
   END;`,
  `CREATE TRIGGER IF NOT EXISTS audit_log_immutable_d
   BEFORE DELETE ON "AuditLog"
   FOR EACH ROW
   BEGIN
     SELECT RAISE(ABORT, 'Table AuditLog immuable : DELETE interdit');
   END;`,
  // Taux de change historisés : on ajoute un nouveau taux, on ne modifie jamais
  // l'ancien (CDC §16, portage du trigger PostgreSQL « exchange_rate_immutable »).
  `CREATE TRIGGER IF NOT EXISTS exchange_rate_immutable_u
   BEFORE UPDATE ON "ExchangeRate"
   FOR EACH ROW
   BEGIN
     SELECT RAISE(ABORT, 'Table ExchangeRate immuable : UPDATE interdit (ajouter un nouveau taux)');
   END;`,
  `CREATE TRIGGER IF NOT EXISTS exchange_rate_immutable_d
   BEFORE DELETE ON "ExchangeRate"
   FOR EACH ROW
   BEGIN
     SELECT RAISE(ABORT, 'Table ExchangeRate immuable : DELETE interdit (ajouter un nouveau taux)');
   END;`,
];
