-- INTERGLOBE — pays de départ (miroir de prisma/seed.ts, sans les données de démonstration).
-- Idempotent : ajoute uniquement les lignes manquantes, ne modifie jamais l'existant.
-- Exécution depuis la racine du dépôt (rôle propriétaire « interglobe ») :
--   psql -1 -v ON_ERROR_STOP=1 -d interglobe -f prisma/sql/03_pays.sql
INSERT INTO "Country" ("code", "name", "flag", "dialCode", "currency", "timezone", "active", "createdAt", "updatedAt") VALUES
  ('TG', 'Togo',           '🇹🇬', '+228', 'XOF', 'Africa/Lome',        true,  now(), now()),
  ('BJ', 'Bénin',          '🇧🇯', '+229', 'XOF', 'Africa/Porto-Novo',  true,  now(), now()),
  ('CI', 'Côte d''Ivoire', '🇨🇮', '+225', 'XOF', 'Africa/Abidjan',     true,  now(), now()),
  ('SN', 'Sénégal',        '🇸🇳', '+221', 'XOF', 'Africa/Dakar',       true,  now(), now()),
  ('BF', 'Burkina Faso',   '🇧🇫', '+226', 'XOF', 'Africa/Ouagadougou', true,  now(), now()),
  ('GH', 'Ghana',          '🇬🇭', '+233', 'GHS', 'Africa/Accra',       true,  now(), now()),
  ('CM', 'Cameroun',       '🇨🇲', '+237', 'XAF', 'Africa/Douala',      true,  now(), now()),
  ('FR', 'France',         '🇫🇷', '+33',  'EUR', 'Europe/Paris',       false, now(), now())
ON CONFLICT ("code") DO NOTHING;
