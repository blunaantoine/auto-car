-- Architecture VPS : PostgreSQL n'est jamais exposé publiquement (localhost
-- uniquement ; l'accès distant passe par PgBouncer TLS + mot de passe, rôle
-- applicatif sans DDL). Le verrouillage RLS hérité de Supabase — conçu pour
-- fermer l'API REST publique anon/authenticated — n'a donc plus d'objet ici :
-- pire, il masquait toutes les lignes au rôle applicatif (non propriétaire).
-- On le retire sur toutes les tables publiques, y compris StoredFile.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT c.oid::regclass AS tbl
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
  LOOP
    EXECUTE format('ALTER TABLE %s DISABLE ROW LEVEL SECURITY', t.tbl);
    EXECUTE format('ALTER TABLE %s NO FORCE ROW LEVEL SECURITY', t.tbl);
  END LOOP;
END $$;
