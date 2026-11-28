/** Import an artwork pool CSV, optionally replacing the selected scope atomically. */
import { createReadStream } from "node:fs";
import { parseArgs } from "node:util";
import readline from "node:readline";
import { PrismaClient, type Prisma } from "@prisma/client";
import { config as loadEnv } from "dotenv";
import { isArtSourceId, parseMuseumObjectKey } from "@/lib/art-sources/types";
import { parseCsvLine } from "./art-pool-csv";
import { writePoolRows, type PoolRow } from "./art-pool-write";

loadEnv();
loadEnv({ path: ".env.local" });

const prisma = new PrismaClient();
const BATCH = 2_000;

async function* readPoolCsv(file: string, only?: string): AsyncGenerator<PoolRow[]> {
  const stream = createReadStream(file, { encoding: "utf8" });
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let header: string[] | undefined;
  let batch: PoolRow[] = [];
  let lineNo = 0;

  try {
    for await (const line of lines) {
      lineNo++;
      if (!line.trim()) continue;
      try {
        const cells = parseCsvLine(line.replace(/^\uFEFF/, ""));
        if (!header) {
          header = cells.map((field) => field.trim().toLowerCase());
          if (!header.includes("source") || !header.includes("objectid") ||
              new Set(header).size !== header.length) {
            throw new Error("CSV header must include unique source and objectId columns.");
          }
          continue;
        }
        const columns = header;
        if (cells.length !== columns.length) throw new Error("Unexpected number of columns.");
        const get = (field: string) => cells[columns.indexOf(field)]?.trim() ?? "";
        const source = get("source");
        const objectId = get("objectid");
        if (!isArtSourceId(source) || !objectId || (source === "popular" && !parseMuseumObjectKey(objectId))) {
          throw new Error("Invalid artwork source or object ID.");
        }
        if (only && source !== only) throw new Error(`Expected rows for ${only} only.`);
        const rawDate = get("createdat");
        const createdAt = rawDate ? new Date(rawDate) : undefined;
        if (createdAt && Number.isNaN(createdAt.getTime())) throw new Error("Invalid createdAt value.");
        const rawMetadata = get("metadata");
        const metadata: Prisma.JsonValue | undefined = columns.includes("metadata")
          ? rawMetadata ? JSON.parse(rawMetadata) as Prisma.JsonValue : null
          : undefined;
        batch.push({ source, objectId, poolArtist: get("poolartist") || null, createdAt, metadata });
      } catch (error) {
        throw new Error(`CSV line ${lineNo}: ${error instanceof Error ? error.message : String(error)}`);
      }

      if (batch.length === BATCH) {
        yield batch;
        batch = [];
      }
    }
    if (batch.length) yield batch;
  } finally {
    lines.close();
    stream.destroy();
  }
}

async function main() {
  const { values } = parseArgs({
    options: { file: { type: "string" }, replace: { type: "boolean" }, only: { type: "string" } },
  });
  const { file, replace, only } = values;
  if (!file) throw new Error("Missing --file <path.csv>.");
  if (only && !isArtSourceId(only)) throw new Error("Invalid --only source.");

  const { staged, inserted, removed } = await writePoolRows(prisma, readPoolCsv(file, only), {
    mode: replace ? "restore" : "append",
    sources: only ? [only] : undefined,
  });
  console.log(`Import finished: ${staged} unique input rows, ${inserted} added, ${removed} removed.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
