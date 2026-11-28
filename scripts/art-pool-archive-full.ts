/**
 * Copies every row from ArtPoolEntry → ArtPoolArchive (full snapshot).
 * Run before capping: `npm run art-pool:archive-full`
 * Requires migration `ArtPoolArchive` applied (`npx prisma migrate deploy`).
 */

import { config as loadEnv } from "dotenv";
loadEnv();
loadEnv({ path: ".env.local" });

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const archived = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`TRUNCATE TABLE "ArtPoolArchive"`;
    const copied = await tx.$executeRaw`
      INSERT INTO "ArtPoolArchive" ("id", "source", "objectId", "poolArtist", "metadata", "createdAt")
      SELECT "id", "source", "objectId", "poolArtist", "metadata", "createdAt" FROM "ArtPoolEntry"
    `;
    if (copied === 0) throw new Error("ArtPoolEntry is empty. The archive was preserved.");
    return copied;
  }, { timeout: 120_000 });
  console.log(`ArtPoolArchive now has ${archived.toLocaleString()} rows (full snapshot).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
