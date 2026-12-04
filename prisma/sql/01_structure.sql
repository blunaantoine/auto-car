-- INTERGLOBE — création de la structure de la base (PostgreSQL 16 ou 17).
--
-- Exécution (une seule transaction, depuis la racine du dépôt) :
--   psql -1 -v ON_ERROR_STOP=1 -d interglobe -f prisma/sql/01_structure.sql
--
-- Ce script inclut, dans l'ordre, toutes les migrations Prisma du dépôt :
-- le résultat est identique à « npx prisma migrate deploy ». Les migrations
-- sont ensuite enregistrées dans _prisma_migrations avec leurs checksums
-- officiels, afin que les déploiements suivants (prisma migrate deploy)
-- n'appliquent que les migrations nouvelles.
--
-- RLS : les migrations « lockdown » (héritage Supabase) l'activent sans politique
-- pour fermer l'API REST publique ; la migration vps_no_rls la désactive ensuite
-- sur toutes les tables — l'architecture VPS (PgBouncer TLS + rôles) n'expose
-- aucune API publique PostgreSQL, et le rôle applicatif n'est pas propriétaire.
\set ON_ERROR_STOP on

\ir ../migrations/20261124224857_init/migration.sql
\ir ../migrations/20261124225038_ledger_entry_memo/migration.sql
\ir ../migrations/20261124235900_ledger_immutability/migration.sql
\ir ../migrations/20261125000000_supabase_lockdown/migration.sql
\ir ../migrations/20261125152225_agents_deposits/migration.sql
\ir ../migrations/20261125152300_agents_lockdown/migration.sql
\ir ../migrations/20261125153353_deposit_reference_index/migration.sql
\ir ../migrations/20261202120000_withdrawals/migration.sql
\ir ../migrations/20261204120000_files_in_db/migration.sql
\ir ../migrations/20261204120100_vps_no_rls/migration.sql

CREATE TABLE "_prisma_migrations" (
  id character varying(36) NOT NULL PRIMARY KEY,
  checksum character varying(64) NOT NULL,
  finished_at timestamp with time zone,
  migration_name character varying(255) NOT NULL,
  logs text,
  rolled_back_at timestamp with time zone,
  started_at timestamp with time zone NOT NULL DEFAULT now(),
  applied_steps_count integer NOT NULL DEFAULT 0
);

INSERT INTO "_prisma_migrations" (id, checksum, migration_name, finished_at, applied_steps_count) VALUES
  ('654e57f7-3479-4068-bfd0-50756c9bf3af', 'f62c47bb70be30ac22fbaadc55c44a77035c9516d22ded2ac3e9a50bb92861b4', '20261124224857_init', now(), 1),
  ('396c3940-0ffc-4037-8c40-49ecfbd1be6e', '0ea573d9d4684a5f682662f27db63478b77d8401e19e5ad55b411021d6a9cc7b', '20261124225038_ledger_entry_memo', now(), 1),
  ('b06f7aa3-55ae-4064-b412-c1f74edbf9f6', '329235cdac22d55d7a8a70a6b8fd8af08c35484cff441bafbfe0eaf62feedaea', '20261124235900_ledger_immutability', now(), 1),
  ('7483fba9-c79a-4188-9ff8-252341fc2237', 'c7dc918183754cebb2b43af6b1d4095c3f1bc130909dd298b16e1b1444929cd5', '20261125000000_supabase_lockdown', now(), 1),
  ('6a976340-cac5-41c8-90c0-5929733c43ea', '9daabfda8c5a1a6c0dbb19c4aa2fb2e9bb873813abb264d98f6784cd2a77b2be', '20261125152225_agents_deposits', now(), 1),
  ('4ab83978-09e2-45e2-9bf5-ab1250972937', 'bb451c9e4e316183ba58f710d6b59fe41a7ce106ab3bf464a58412e7c85347ee', '20261125152300_agents_lockdown', now(), 1),
  ('00aed39f-8d59-4ec9-bcf4-6b08cfb180e0', '8498ec7b3358e82efb1c3cfebae9cd8479a58ce37458bd065ad247b9e5332c8a', '20261125153353_deposit_reference_index', now(), 1),
  ('1edb155f-50d0-4f0a-92e5-8f4648e18379', 'a853e472c94683fb7f274764e985301cea574cda386e1f6691bc093f4c112a19', '20261202120000_withdrawals', now(), 1),
  ('55a17043-2137-429c-82db-3264215d13c5', 'd1256fd7a65730477f188c7499e3dd1078ce36bc180508746038ffc055c89dea', '20261204120000_files_in_db', now(), 1),
  ('5d57a2b9-893d-40c6-8b21-b30923bf4923', '6a8661b8777bfbfdb16c7dcc740493ef7b38a715476aa0c0f4a8b83cdd15c60c', '20261204120100_vps_no_rls', now(), 1);
