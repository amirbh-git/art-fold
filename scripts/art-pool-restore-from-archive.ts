/**
 * Replaces ArtPoolEntry with the snapshot in ArtPoolArchive.
 * `npm run art-pool:restore-from-archive`
 */

import { config as loadEnv } from "dotenv";
loadEnv();
loadEnv({ path: ".env.local" });

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const restored = await prisma.$transaction(async (tx) => {
    // Acquire the archive lock first, matching the lock order of the archive command.
    await tx.$executeRaw`LOCK TABLE "ArtPoolArchive" IN ACCESS SHARE MODE`;
    await tx.$executeRaw`TRUNCATE TABLE "ArtPoolEntry"`;
    const copied = await tx.$executeRaw`
      INSERT INTO "ArtPoolEntry" ("id", "source", "objectId", "poolArtist", "metadata", "createdAt")
      SELECT "id", "source", "objectId", "poolArtist", "metadata", "createdAt" FROM "ArtPoolArchive"
    `;
    if (copied === 0) {
      throw new Error("ArtPoolArchive is empty. Run npm run art-pool:archive-full first.");
    }
    return copied;
  }, { timeout: 120_000 });
  console.log(`ArtPoolEntry now has ${restored.toLocaleString()} rows.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
