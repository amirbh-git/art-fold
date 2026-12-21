/**
 * Review and moderate published exhibits.
 *
 *   npm run exhibits:recent                  # newest 20 exhibits with their public text
 *   npm run exhibits:recent -- --limit 50
 *   npm run exhibit:hide -- <id or /e/ URL> [...]
 *   npm run exhibit:unhide -- <id or /e/ URL> [...]
 *
 * Hiding removes an exhibit from the home page and All Exhibits at once, and its share URL
 * returns 404. The static sitemap drops it on the next deploy. Nothing is deleted, so unhide
 * restores it exactly.
 */

import { config as loadEnv } from "dotenv";
loadEnv();
loadEnv({ path: ".env.local" });

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({ log: ["error"] });

/** Accepts a bare id or any URL ending in /e/<id>. */
function exhibitId(arg: string): string {
  const m = arg.trim().match(/\/e\/([^/?#]+)/);
  return decodeURIComponent(m ? m[1]! : arg.trim());
}

function oneLine(s: string, max = 100): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

async function recent(limit: number) {
  const rows = await prisma.exhibit.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true, number: true, exhibitTitle: true, curatorName: true, theme: true,
      featureOnHomepage: true, hiddenAt: true, createdAt: true,
    },
  });
  for (const e of rows) {
    const status = e.hiddenAt ? "HIDDEN" : e.featureOnHomepage ? "listed" : "url-only";
    console.log(`#${e.number}  ${e.id}  ${e.createdAt.toISOString().slice(0, 16)}  [${status}]`);
    console.log(`    title:   ${oneLine(e.exhibitTitle)}`);
    console.log(`    curator: ${oneLine(e.curatorName)}`);
    if (e.theme.trim()) console.log(`    text:    ${oneLine(e.theme)}`);
  }
  if (rows.length === 0) console.log("No exhibits yet.");
}

async function setHidden(args: string[], hidden: boolean) {
  if (args.length === 0) throw new Error("Give at least one exhibit id or /e/ URL.");
  let changed = 0;
  for (const arg of args) {
    const id = exhibitId(arg);
    const { count } = await prisma.exhibit.updateMany({
      where: { id },
      data: { hiddenAt: hidden ? new Date() : null },
    });
    console.log(count ? `${hidden ? "Hid" : "Unhid"} ${id}` : `No exhibit with id ${id}`);
    changed += count;
  }
  if (changed === 0) process.exitCode = 1;
  else if (hidden) console.log("The static sitemap drops hidden exhibits on the next deploy.");
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case "recent": {
      const i = rest.indexOf("--limit");
      const limit = i >= 0 ? Number.parseInt(rest[i + 1] ?? "", 10) : 20;
      if (!Number.isInteger(limit) || limit < 1) throw new Error("--limit must be a positive integer.");
      return recent(limit);
    }
    case "hide":
      return setHidden(rest, true);
    case "unhide":
      return setHidden(rest, false);
    default:
      throw new Error("Usage: exhibit-moderate.ts recent [--limit N] | hide <id>... | unhide <id>...");
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
