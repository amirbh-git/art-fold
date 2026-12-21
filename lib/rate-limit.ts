import { createHmac } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/** At most `limit` requests per client in each fixed window of `windowSeconds`. */
export type RateLimitRule = { name: string; limit: number; windowSeconds: number };

/**
 * Limits are per public address, and a classroom or office shares one. Swiping refills the deck
 * about once every eight cards, so even a fast swiper makes ten or so requests a minute; these
 * limits fit a full class swiping and publishing at once while still stopping a script from
 * using the site to hammer the museum APIs or flood the exhibit listings.
 */
export const CARD_RATE_LIMITS: RateLimitRule[] = [
  { name: "cards:minute", limit: 200, windowSeconds: 60 },
  { name: "cards:hour", limit: 6000, windowSeconds: 60 * 60 },
];

export const PUBLISH_RATE_LIMITS: RateLimitRule[] = [
  { name: "publish:10min", limit: 40, windowSeconds: 10 * 60 },
  { name: "publish:day", limit: 150, windowSeconds: 24 * 60 * 60 },
];

/**
 * Vercel sets `x-real-ip` and overwrites `x-forwarded-for`, so clients cannot spoof them there.
 * `null` when neither header is present (e.g. no proxy in front of the app).
 */
export function clientAddress(req: Request): string | null {
  return (
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    null
  );
}

/** Keyed hash so the table never holds raw IP addresses. */
function clientKey(address: string): string {
  const secret =
    process.env.ART_FOLD_CARD_SIGNING_KEY || process.env.DATABASE_URL || "art-fold";
  return createHmac("sha256", secret)
    .update("art-fold:rate-limit:v1\0")
    .update(address)
    .digest("base64url")
    .slice(0, 22);
}

export function windowStartFor(nowMs: number, windowSeconds: number): Date {
  const windowMs = windowSeconds * 1000;
  return new Date(Math.floor(nowMs / windowMs) * windowMs);
}

/** Old buckets are only dead rows; sweep them on a small share of requests. */
const SWEEP_PROBABILITY = 0.01;
const SWEEP_AGE_MS = 2 * 24 * 60 * 60 * 1000;

async function hit(key: string, windowStart: Date): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ hits: number }>>(Prisma.sql`
    INSERT INTO "RateLimitBucket" ("key", "windowStart", "hits")
    VALUES (${key}, ${windowStart}, 1)
    ON CONFLICT ("key") DO UPDATE SET
      "hits" = CASE
        WHEN "RateLimitBucket"."windowStart" >= EXCLUDED."windowStart"
          THEN "RateLimitBucket"."hits" + 1
        ELSE 1
      END,
      "windowStart" = GREATEST("RateLimitBucket"."windowStart", EXCLUDED."windowStart")
    RETURNING "hits"
  `);
  return Number(rows[0]?.hits ?? 0);
}

/**
 * Counts this request against every rule. Returns a 429 response when any limit is exceeded,
 * otherwise `null`. Fails open: a database problem must not take the site down with it.
 */
export async function enforceRateLimit(
  req: Request,
  rules: RateLimitRule[],
): Promise<NextResponse | null> {
  const address = clientAddress(req);
  // Without an address every visitor would share one bucket, turning a per-client limit into a
  // site-wide one. Skip limiting instead.
  if (!address) return null;
  const client = clientKey(address);
  const now = Date.now();
  try {
    const counts = await Promise.all(
      rules.map((rule) =>
        hit(`${rule.name}:${client}`, windowStartFor(now, rule.windowSeconds)),
      ),
    );
    if (Math.random() < SWEEP_PROBABILITY) {
      await prisma.rateLimitBucket
        .deleteMany({ where: { windowStart: { lt: new Date(now - SWEEP_AGE_MS) } } })
        .catch(() => {});
    }

    let retryAfter = 0;
    rules.forEach((rule, i) => {
      if (counts[i]! > rule.limit) {
        const reset = windowStartFor(now, rule.windowSeconds).getTime() + rule.windowSeconds * 1000;
        retryAfter = Math.max(retryAfter, Math.ceil((reset - now) / 1000));
      }
    });
    if (retryAfter === 0) return null;

    return NextResponse.json(
      { error: "Too many requests. Please wait a little and try again." },
      {
        status: 429,
        headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" },
      },
    );
  } catch (e) {
    console.warn("Rate limit check failed; allowing request.", e);
    return null;
  }
}
