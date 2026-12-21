-- Moderation: hidden exhibits are unlisted and return 404.
ALTER TABLE "Exhibit" ADD COLUMN "hiddenAt" TIMESTAMP(3);

-- Sequential exhibit number for "Untitled Exhibit #n" (replaces count() + 1, which could repeat).
-- Existing rows are numbered in creation order.
ALTER TABLE "Exhibit" ADD COLUMN "number" INTEGER;
UPDATE "Exhibit" AS e
SET "number" = r.rn
FROM (SELECT "id", row_number() OVER (ORDER BY "createdAt", "id") AS rn FROM "Exhibit") AS r
WHERE e."id" = r."id";

CREATE SEQUENCE "Exhibit_number_seq" AS INTEGER OWNED BY "Exhibit"."number";
-- Start after both the highest number and any "Untitled Exhibit #n" title already published,
-- so new default names never repeat an existing one.
SELECT setval(
  '"Exhibit_number_seq"',
  GREATEST(
    COALESCE((SELECT MAX("number") FROM "Exhibit"), 0),
    COALESCE((
      SELECT MAX((substring("exhibitTitle" FROM '^Untitled Exhibit #([0-9]{1,9})$'))::INTEGER)
      FROM "Exhibit"
    ), 0)
  ) + 1,
  false
);
ALTER TABLE "Exhibit"
  ALTER COLUMN "number" SET DEFAULT nextval('"Exhibit_number_seq"'),
  ALTER COLUMN "number" SET NOT NULL;
CREATE UNIQUE INDEX "Exhibit_number_key" ON "Exhibit"("number");

-- Per-client request counters for API rate limits.
CREATE TABLE "RateLimitBucket" (
    "key" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "hits" INTEGER NOT NULL,

    CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "RateLimitBucket_windowStart_idx" ON "RateLimitBucket"("windowStart");
