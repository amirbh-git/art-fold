/** Copy ArtPoolEntry to a migrated database or schema specified by ART_POOL_BACKUP_DATABASE_URL. */
import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { config as loadEnv } from "dotenv";
import { poolTransaction } from "./art-pool-write";

loadEnv();
loadEnv({ path: ".env.local" });

const BATCH = 3_000;

async function lockIdentity(tx: Prisma.TransactionClient, nonce: string) {
  // Advisory locks share a namespace across connections to the same database,
  // even if their URLs use different endpoints. Include the schema in the key.
  const [result] = await tx.$queryRaw<Array<{ acquired: boolean }>>`
    SELECT pg_try_advisory_xact_lock(hashtextextended(${nonce} || current_schema(), 0)) AS acquired
  `;
  return result?.acquired === true;
}

async function main() {
  const url = process.env.ART_POOL_BACKUP_DATABASE_URL?.trim();
  if (!url) throw new Error("Set ART_POOL_BACKUP_DATABASE_URL to a migrated backup database.");

  const source = new PrismaClient();
  const backup = new PrismaClient({ datasources: { db: { url } } });
  const nonce = randomUUID();

  try {
    const copied = await source.$transaction(async (from) => {
      if (!await lockIdentity(from, nonce)) throw new Error("Could not lock the source identity.");
      if (await from.artPoolEntry.count() === 0) {
        throw new Error("The source artwork pool is empty. The backup was preserved.");
      }

      return backup.$transaction(async (to) => {
        if (!await lockIdentity(to, nonce)) {
          throw new Error("Source and backup resolve to the same database and schema.");
        }

        await to.$executeRaw`LOCK TABLE "ArtPoolEntry" IN SHARE ROW EXCLUSIVE MODE`;
        await to.artPoolEntry.deleteMany();
        let cursor: string | undefined;
        let total = 0;
        for (;;) {
          const rows = await from.artPoolEntry.findMany({
            where: cursor ? { id: { gt: cursor } } : undefined,
            orderBy: { id: "asc" },
            take: BATCH,
          });
          if (rows.length === 0) break;
          await to.artPoolEntry.createMany({
            data: rows.map((row) => ({ ...row, metadata: row.metadata ?? Prisma.DbNull })),
          });
          total += rows.length;
          cursor = rows.at(-1)!.id;
        }
        return total;
      }, poolTransaction);
    }, { ...poolTransaction, isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    console.log(`Backup committed with ${copied.toLocaleString()} artwork rows.`);
  } finally {
    await Promise.all([source.$disconnect(), backup.$disconnect()]);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
