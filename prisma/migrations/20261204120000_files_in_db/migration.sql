-- Stockage des fichiers (photos de véhicules, preuves de dépôt) dans la base
-- PostgreSQL du VPS — remplace Supabase Storage.
-- Les fichiers sont servis par l'application : /api/photos/… (public, cache long)
-- et /api/fichiers/… (privé, contrôle par session).
CREATE TABLE "StoredFile" (
    "id" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoredFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE INDEX "StoredFile_bucket_idx" ON "StoredFile"("bucket");

-- CreateIndex
CREATE UNIQUE INDEX "StoredFile_bucket_path_key" ON "StoredFile"("bucket", "path");

-- Le rôle applicatif (Vercel → PgBouncer TLS) peut lire, ajouter et supprimer
-- des fichiers ; il n'en modifie jamais le contenu (un fichier = une ligne).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'interglobe_app') THEN
    GRANT SELECT, INSERT, DELETE ON "StoredFile" TO interglobe_app;
  END IF;
END $$;
