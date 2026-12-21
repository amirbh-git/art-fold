import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { readArtworkMetadata, slotCompositeKey } from "@/lib/art-sources/types";
import { verifyArtworkReceipt } from "@/lib/art-sources/artwork-receipt";
import { SLOT_COUNT } from "@/lib/wall-layout";
import { containsLink, LINKS_NOT_ALLOWED_MESSAGE } from "@/lib/exhibit-text";
import { enforceRateLimit, PUBLISH_RATE_LIMITS } from "@/lib/rate-limit";

function saveErrorMessage(error: unknown): string {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2022") {
      return (
        "Database is missing columns (migrations not applied). In the project folder run: npx prisma migrate deploy"
      );
    }
    if (error.code === "P1001") {
      return "Could not connect to the database. Check DATABASE_URL and that the server is reachable.";
    }
  }
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return "Could not open a database connection. Check DATABASE_URL.";
  }
  return "Could not save exhibit.";
}

const THEME_MAX = 280;
const NAME_MAX = 120;

export async function POST(req: Request) {
  const limited = await enforceRateLimit(req, PUBLISH_RATE_LIMITS);
  if (limited) return limited;

  let body: {
    theme?: unknown;
    exhibitTitle?: unknown;
    curatorName?: unknown;
    featureOnHomepage?: unknown;
    slots?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid body");
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const rawTheme = typeof body.theme === "string" ? body.theme.trim() : "";
  const rawExhibitTitle =
    typeof body.exhibitTitle === "string" ? body.exhibitTitle.trim() : "";
  const rawCuratorName =
    typeof body.curatorName === "string" ? body.curatorName.trim() : "";
  const featureOnHomepage =
    typeof body.featureOnHomepage === "boolean"
      ? body.featureOnHomepage
      : true;

  if (rawTheme.length > THEME_MAX) {
    return NextResponse.json(
      { error: `Description must be at most ${THEME_MAX} characters.` },
      { status: 400 },
    );
  }
  if (rawExhibitTitle.length > NAME_MAX) {
    return NextResponse.json(
      { error: `Exhibit name must be at most ${NAME_MAX} characters.` },
      { status: 400 },
    );
  }
  if (rawCuratorName.length > NAME_MAX) {
    return NextResponse.json(
      { error: `Name must be at most ${NAME_MAX} characters.` },
      { status: 400 },
    );
  }

  if ([rawTheme, rawExhibitTitle, rawCuratorName].some(containsLink)) {
    return NextResponse.json({ error: LINKS_NOT_ALLOWED_MESSAGE }, { status: 400 });
  }

  if (!Array.isArray(body.slots) || body.slots.length !== SLOT_COUNT) {
    return NextResponse.json(
      { error: `Exactly ${SLOT_COUNT} slots are required.` },
      { status: 400 },
    );
  }

  try {
    const ordered = body.slots.map(verifyArtworkReceipt);
    if (!ordered.every((slot) => slot !== null)) {
      return NextResponse.json(
        { error: "Could not verify one or more artworks. Reload the artwork deck and try again." },
        { status: 400 },
      );
    }
    if (new Set(ordered.map(slotCompositeKey)).size !== SLOT_COUNT) {
      return NextResponse.json({ error: "Choose six different artworks." }, { status: 400 });
    }

    // Reserve the exhibit number first so a default title can use it. A sequence never hands
    // out the same value twice, unlike count() + 1 under concurrent publishes.
    let number: number | undefined;
    if (!rawExhibitTitle) {
      const [row] = await prisma.$queryRaw<Array<{ n: bigint }>>(
        Prisma.sql`SELECT nextval(pg_get_serial_sequence('"Exhibit"', 'number')) AS n`,
      );
      number = Number(row!.n);
    }
    const exhibitTitle = rawExhibitTitle || `Untitled Exhibit #${number}`;
    const curatorName = rawCuratorName || "Anonymous";

    const exhibit = await prisma.exhibit.create({
      data: {
        ...(number === undefined ? {} : { number }),
        theme: rawTheme,
        exhibitTitle,
        curatorName,
        featureOnHomepage,
        slots: {
          create: ordered.map((s, i) => ({
            position: i + 1,
            source: s.source,
            objectId: s.objectId,
            title: s.title,
            artist: s.artist,
            imageUrl: s.imageUrl,
            objectUrl: s.objectUrl,
            metadata: readArtworkMetadata(s),
          })),
        },
      },
    });

    return NextResponse.json({
      id: exhibit.id,
      exhibitTitle,
      theme: rawTheme,
      curatorName,
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: saveErrorMessage(e) }, { status: 500 });
  }
}
