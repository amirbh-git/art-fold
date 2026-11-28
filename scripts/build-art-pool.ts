/**
 * Fetches eligible object IDs from partner APIs and fills `ArtPoolEntry`.
 * Run from project root: `npm run art-pool:build`
 * Single source (does not delete other museums): `npm run art-pool:build -- --only whitney`
 * Popular cross-museum batch: `npm run art-pool:build -- --only popular`
 * Skip slow Met/Rijks popular passes: `--popular-skip-met` / `--popular-skip-rijks`
 * (or `POPULAR_POOL_SKIP_MET=1` / `POPULAR_POOL_SKIP_RIJK=1`).
 * Top up one source without clearing it: `--only met --append`
 * Requires DATABASE_URL, optional HARVARD_ART_API_KEY for Harvard rows,
 * optional NMA_API_KEY for higher NMA API rate limits (pool build / random cards work without it),
 * optional COOPER_POOL_MAX_PAGES / COOPER_POOL_PAGE_DELAY_MS for Cooper Hewitt (~1 req/s; ES caps offset pages ≈39 at 250/page ≈9.75k IDs).
 * Met pool logs ISO-timestamped lines (flushed) during search + enrichment; tune with
 * MET_POOL_PROGRESS_EVERY_BATCHES, MET_POOL_ARTIST_CONCURRENCY, MET_POOL_ARTIST_DELAY_MS,
 * MET_POOL_OBJECT_FETCH_ATTEMPTS, MET_HTTP_USER_AGENT (and optional MET_HTTP_ACCEPT_LANGUAGE).
 * Save id list after search (before per-object calls): `MET_POOL_SAVE_ID_LIST=./data/met-pool-ids.json`.
 * Enrich only (skip search): `--only met --met-enrich-only` (uses DB rows with empty `poolArtist` by default),
 * or `--met-id-file ./data/met-pool-ids.json` / `MET_POOL_IDS_FILE`. Set `MET_POOL_ENRICH_MISSING=0` to re-fetch artists for all Met rows.
 * Smoke test: `npm run art-pool:build:met:test` (quick search + 1% ids, `--append` so met
 * rows are not wiped). Also MET_POOL_QUICK_SEARCH, MET_POOL_TEST_FRACTION, MET_POOL_MAX_IDS.
 */

import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

import { config as loadEnv } from "dotenv";
loadEnv();
loadEnv({ path: ".env.local" });
import { PrismaClient } from "@prisma/client";
import { collectArticObjectIdsForPool } from "@/lib/art-sources/artic";
import { collectClevelandObjectIdsForPool } from "@/lib/art-sources/cleveland";
import { collectHarvardObjectIdsForPool, isHarvardConfigured } from "@/lib/art-sources/harvard";
import {
  collectMetObjectIdsForPool,
  enrichMetPoolRowsForObjectIds,
  parseMetPoolIdsFromFileContent,
} from "@/lib/art-sources/met";
import { collectMplusObjectIdsForPool } from "@/lib/art-sources/mplus";
import { collectGettyObjectIdsForPool } from "@/lib/art-sources/getty";
import { collectNglObjectIdsForPool } from "@/lib/art-sources/ngl";
import { collectRijksObjectIdsForPool } from "@/lib/art-sources/rijks";
import { collectVamObjectIdsForPool } from "@/lib/art-sources/vam";
import { collectNmaObjectIdsForPool } from "@/lib/art-sources/nma";
import { collectCooperObjectIdsForPool } from "@/lib/art-sources/cooper";
import { collectWhitneyObjectIdsForPool } from "@/lib/art-sources/whitney";
import {
  collectPopularPoolRows,
  type PopularPoolCollectOptions,
} from "@/lib/art-sources/collect-popular-pool";
import type { ArtPoolIngestRow } from "@/lib/art-sources/art-pool-ingest";
import { collectPoolForReplacement } from "@/lib/art-sources/museum-fetch";
import { writePoolRows, type PoolRow } from "./art-pool-write";

const prisma = new PrismaClient();
const BATCH = 2_000;

const POOL_SOURCES = [
  "artic",
  "met",
  "cleveland",
  "whitney",
  "rijks",
  "harvard",
  "ngl",
  "getty",
  "vam",
  "mplus",
  "nma",
  "cooper",
  "popular",
] as const;
type PoolSource = (typeof POOL_SOURCES)[number];

function isPoolSource(s: string): s is PoolSource {
  return (POOL_SOURCES as readonly string[]).includes(s);
}

/** `--only whitney` or `--only=whitney` */
function parseOnlySource(): PoolSource | null {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--only") {
      const next = argv[i + 1]?.trim();
      if (next && isPoolSource(next)) return next;
      return null;
    }
    const eq = a.match(/^--only=(.+)$/);
    const v = eq?.[1]?.trim();
    if (a.startsWith("--only=")) return v && isPoolSource(v) ? v : null;
  }
  return null;
}

function parseAppend(): boolean {
  return process.argv.includes("--append");
}

/** With `--only popular` or full build popular step; env vars are read inside `collectPopularPoolRows`. */
function parsePopularPoolCollectCli(): PopularPoolCollectOptions {
  return {
    skipMet: process.argv.includes("--popular-skip-met"),
    skipRijks: process.argv.includes("--popular-skip-rijks"),
  };
}

function parseMetEnrichOnly(): boolean {
  return (
    process.argv.includes("--met-enrich-only") ||
    process.env.MET_POOL_ENRICH_ONLY?.trim() === "1"
  );
}

/** `--met-id-file path` or `--met-id-file=path`; else `MET_POOL_IDS_FILE`. */
function parseMetIdFileArg(): string | null {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--met-id-file") {
      const next = argv[i + 1]?.trim();
      if (next && !next.startsWith("-")) return next;
      return null;
    }
    const eq = a.match(/^--met-id-file=(.+)$/);
    const v = eq?.[1]?.trim();
    if (v) return v;
  }
  const env = process.env.MET_POOL_IDS_FILE?.trim();
  return env && env.length > 0 ? env : null;
}

async function upsertMetPoolArtistRows(rows: ArtPoolIngestRow[]): Promise<number> {
  const CHUNK = 80;
  let n = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    await prisma.$transaction(
      chunk.map((r) =>
        prisma.artPoolEntry.upsert({
          where: {
            source_objectId: { source: "met", objectId: r.objectId },
          },
          create: {
            source: "met",
            objectId: r.objectId,
            poolArtist: r.poolArtist ?? null,
          },
          update: { poolArtist: r.poolArtist ?? null },
        }),
      ),
    );
    n += chunk.length;
    console.log(`  met: upserted poolArtist ${n}/${rows.length}`);
  }
  return rows.length;
}

const collectors: Record<PoolSource, () => Promise<ArtPoolIngestRow[]>> = {
  artic: collectArticObjectIdsForPool,
  met: collectMetObjectIdsForPool,
  cleveland: collectClevelandObjectIdsForPool,
  whitney: collectWhitneyObjectIdsForPool,
  rijks: collectRijksObjectIdsForPool,
  harvard: collectHarvardObjectIdsForPool,
  ngl: collectNglObjectIdsForPool,
  getty: collectGettyObjectIdsForPool,
  vam: collectVamObjectIdsForPool,
  mplus: collectMplusObjectIdsForPool,
  nma: collectNmaObjectIdsForPool,
  cooper: collectCooperObjectIdsForPool,
  popular: async () => (await collectPopularPoolRows(parsePopularPoolCollectCli())).map((row) => ({
    objectId: row.compositeObjectId,
    poolArtist: row.poolArtist,
  })),
};

function* buildBatches(collected: Map<PoolSource, ArtPoolIngestRow[]>): Iterable<PoolRow[]> {
  for (const [source, rows] of collected) {
    for (let i = 0; i < rows.length; i += BATCH) {
      yield rows.slice(i, i + BATCH).map((row) => ({
        source,
        objectId: row.objectId,
        poolArtist: row.poolArtist ?? null,
      }));
    }
  }
}

async function printCountsBySource(): Promise<void> {
  const counts = await prisma.artPoolEntry.groupBy({
    by: ["source"],
    _count: { _all: true },
  });
  console.log("Row counts by source:");
  for (const row of counts.sort((a, b) => a.source.localeCompare(b.source))) {
    console.log(`  ${row.source}: ${row._count._all}`);
  }
}

async function enrichMetPool(metIdFile: string | null) {
  let ids: number[];
  if (metIdFile) {
    const file = resolvePath(process.cwd(), metIdFile);
    ids = parseMetPoolIdsFromFileContent(readFileSync(file, "utf8"));
    console.log(`Met IDs from file: ${ids.length.toLocaleString()}`);
  } else {
    const missingOnly = process.env.MET_POOL_ENRICH_MISSING?.trim() !== "0";
    const entries = await prisma.artPoolEntry.findMany({
      where: {
        source: "met",
        ...(missingOnly ? { OR: [{ poolArtist: null }, { poolArtist: "" }] } : {}),
      },
      select: { objectId: true },
    });
    ids = entries
      .map((entry) => Number.parseInt(entry.objectId, 10))
      .filter((id) => Number.isFinite(id) && id > 0);
    console.log(`Met IDs from database: ${ids.length.toLocaleString()}`);
  }
  if (ids.length === 0) return;
  const rows = await enrichMetPoolRowsForObjectIds(ids);
  await upsertMetPoolArtistRows(rows);
}

async function main() {
  const only = parseOnlySource();
  const append = parseAppend();
  if (!only && process.argv.some((arg) => arg === "--only" || arg.startsWith("--only="))) {
    throw new Error(`--only requires one of: ${POOL_SOURCES.join(", ")}`);
  }
  if (!only && append) throw new Error("--append requires --only <source>");

  if (only === "met") {
    const metIdFile = parseMetIdFileArg();
    if (parseMetEnrichOnly() || metIdFile) {
      await enrichMetPool(metIdFile);
      await printCountsBySource();
      return;
    }
  }
  if (only === "harvard" && !isHarvardConfigured()) {
    throw new Error("Set HARVARD_ART_API_KEY to rebuild the Harvard pool.");
  }

  const collected = new Map<PoolSource, ArtPoolIngestRow[]>();
  for (const source of only ? [only] : POOL_SOURCES) {
    if (source === "harvard" && !isHarvardConfigured()) {
      console.log("Skipping Harvard because HARVARD_ART_API_KEY is unset.");
      continue;
    }
    console.log(`Collecting artwork from ${source}…`);
    const collect = collectors[source];
    const rows = await (append ? collect() : collectPoolForReplacement(collect));
    if (!rows.length) {
      if (!append) throw new Error(`No artwork collected from ${source}. The existing pool was preserved.`);
      console.log(`No new artwork collected from ${source}.`);
      return;
    }
    collected.set(source, rows);
    console.log(`  ${rows.length.toLocaleString()} artwork IDs collected.`);
  }
  const result = await writePoolRows(prisma, buildBatches(collected), {
    mode: append ? "append" : "rebuild",
    sources: [...collected.keys()],
  });
  console.log(`Pool update committed: ${result.inserted} added, ${result.removed} removed.`);
  await printCountsBySource();
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
