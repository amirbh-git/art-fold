-- Existing databases may already have these columns from prisma db push.
ALTER TABLE "ArtPoolEntry" ADD COLUMN IF NOT EXISTS "metadata" JSONB;
ALTER TABLE "ArtPoolArchive" ADD COLUMN IF NOT EXISTS "metadata" JSONB;
