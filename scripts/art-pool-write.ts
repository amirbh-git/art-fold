import { Prisma, type PrismaClient } from "@prisma/client";

export const poolTransaction = { timeout: 300_000 };

export type PoolRow = {
  source: string;
  objectId: string;
  poolArtist: string | null;
  createdAt?: Date;
  /** Undefined denotes a snapshot that did not contain a metadata column. */
  metadata?: Prisma.JsonValue;
};

export async function writePoolRows(
  prisma: PrismaClient,
  batches: AsyncIterable<PoolRow[]> | Iterable<PoolRow[]>,
  options: { mode: "append" | "rebuild" | "restore"; sources?: string[] },
) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      CREATE TEMP TABLE art_pool_stage (
        source TEXT NOT NULL,
        "objectId" TEXT NOT NULL,
        "poolArtist" TEXT,
        "createdAt" TIMESTAMP(3),
        metadata JSONB,
        "hasMetadata" BOOLEAN NOT NULL,
        PRIMARY KEY (source, "objectId")
      ) ON COMMIT DROP
    `;

    let staged = 0;
    for await (const rows of batches) {
      if (rows.length === 0) continue;
      const values = rows.map((row) => Prisma.sql`(
        ${row.source}, ${row.objectId}, ${row.poolArtist},
        ${row.createdAt?.toISOString().slice(0, -1) ?? null}::timestamp(3),
        ${row.metadata == null ? null : JSON.stringify(row.metadata)}::jsonb,
        ${row.metadata !== undefined}
      )`);
      const inserted = await tx.$executeRaw`
        INSERT INTO art_pool_stage (source, "objectId", "poolArtist", "createdAt", metadata, "hasMetadata")
        VALUES ${Prisma.join(values)} ON CONFLICT DO NOTHING
      `;
      if (options.mode === "restore" && inserted !== rows.length) {
        throw new Error("The CSV contains duplicate artwork IDs.");
      }
      staged += inserted;
    }

    if (!staged) throw new Error("The input contains no artwork. The existing pool was preserved.");
    if (options.mode !== "append") {
      await tx.$executeRaw`LOCK TABLE "ArtPoolEntry" IN SHARE ROW EXCLUSIVE MODE`;
    }

    // Keep IDs stable and preserve enrichment on existing rows unless the input
    // explicitly supplies replacement metadata.
    if (options.mode === "restore") {
      await tx.$executeRaw`
        UPDATE "ArtPoolEntry" AS pool
        SET "poolArtist" = stage."poolArtist",
            "createdAt" = COALESCE(stage."createdAt", pool."createdAt"),
            metadata = CASE WHEN stage."hasMetadata" THEN stage.metadata ELSE pool.metadata END
        FROM art_pool_stage AS stage
        WHERE pool.source = stage.source AND pool."objectId" = stage."objectId"
      `;
    } else if (options.mode === "rebuild") {
      await tx.$executeRaw`
        UPDATE "ArtPoolEntry" AS pool SET "poolArtist" = stage."poolArtist"
        FROM art_pool_stage AS stage
        WHERE pool.source = stage.source AND pool."objectId" = stage."objectId"
          AND stage."poolArtist" IS NOT NULL AND pool."poolArtist" IS DISTINCT FROM stage."poolArtist"
      `;
    }

    const inserted = await tx.$executeRaw`
      INSERT INTO "ArtPoolEntry" (id, source, "objectId", "poolArtist", "createdAt", metadata)
      SELECT gen_random_uuid()::text, source, "objectId", "poolArtist",
        COALESCE("createdAt", CURRENT_TIMESTAMP), metadata
      FROM art_pool_stage
      ON CONFLICT (source, "objectId") DO NOTHING
    `;

    const removed = options.mode === "append" ? 0 : await tx.$executeRaw`
      DELETE FROM "ArtPoolEntry" AS pool
      WHERE ${options.sources ? Prisma.sql`pool.source IN (${Prisma.join(options.sources)})` : Prisma.sql`TRUE`}
        AND NOT EXISTS (
          SELECT 1 FROM art_pool_stage AS stage
          WHERE pool.source = stage.source AND pool."objectId" = stage."objectId"
        )
    `;
    return { staged, inserted, removed };
  }, poolTransaction);
}
