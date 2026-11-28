import { artPoolCount } from "@/lib/art-pool";
import { getRandomArticSlots } from "./artic";
import { getRandomClevelandSlots } from "./cleveland";
import { getRandomHarvardSlots, isHarvardConfigured } from "./harvard";
import { getRandomMetSlots } from "./met";
import { getRandomMplusSlots } from "./mplus";
import { getRandomGettySlots } from "./getty";
import { getRandomNglSlots } from "./ngl";
import { getRandomRijksSlots } from "./rijks";
import { getRandomVamSlots } from "./vam";
import { getRandomWhitneySlots } from "./whitney";
import { getRandomNmaSlots } from "./nma";
import { getRandomCooperSlots } from "./cooper";
import { getRandomPopularSlots } from "./popular";
import { withMuseumDeadline } from "./museum-fetch";
import type { ArtSourceId, WallSlotPayload } from "./types";
import { normalizeArtworkKey, slotCompositeKey, parseMuseumObjectKey } from "./types";
import { sanitizeArtworkUrls } from "./artwork-urls";

const MUSEUM_TIMEOUT_MS = 5_000;
const DECK_TIMEOUT_MS = 10_000;

/** Continue the same museum round-robin across requests (see `/api/exhibits/cards`). */
export type RandomArtDeckSession = {
  sourceOrder: ArtSourceId[];
  /** Global position into the cycle; first card uses `sourceOrder[startIndex % n]`. */
  startIndex: number;
};

/** Museums plus optional `popular` when that pool has rows. */
export async function availableSources(): Promise<ArtSourceId[]> {
  const base: ArtSourceId[] = [
    "artic",
    "met",
    "cleveland",
    "whitney",
    "rijks",
    "ngl",
    "getty",
    "vam",
    "mplus",
    "cooper",
  ];
  if (isHarvardConfigured()) base.push("harvard");
  if ((await artPoolCount("popular")) > 0) base.push("popular");
  return base;
}

function shuffleInPlace<T>(arr: T[]): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function isPermutationOf(order: ArtSourceId[], allowed: ArtSourceId[]): boolean {
  if (order.length !== allowed.length) return false;
  const tallied = new Map<string, number>();
  for (const s of allowed) tallied.set(s, (tallied.get(s) ?? 0) + 1);
  for (const s of order) {
    const c = tallied.get(s);
    if (c == null || c < 1) return false;
    tallied.set(s, c - 1);
  }
  return true;
}

/** When `popular` is active it must lead the cycle; other sources are a random permutation. */
function buildFreshSourceOrder(allowed: ArtSourceId[]): ArtSourceId[] {
  const rest = allowed.filter((s) => s !== "popular");
  shuffleInPlace(rest);
  return allowed.includes("popular")
    ? (["popular", ...rest] as ArtSourceId[])
    : rest;
}

function isValidDeckSessionOrder(
  order: ArtSourceId[],
  allowed: ArtSourceId[],
): boolean {
  if (!isPermutationOf(order, allowed)) return false;
  if (allowed.includes("popular") && order[0] !== "popular") return false;
  return true;
}

async function slotsFromSource(
  src: ArtSourceId,
  exclude: Set<string>,
  n: number,
): Promise<WallSlotPayload[]> {
  switch (src) {
    case "artic":
      return getRandomArticSlots(n, exclude);
    case "met":
      return getRandomMetSlots(n, exclude);
    case "cleveland":
      return getRandomClevelandSlots(n, exclude);
    case "harvard":
      return getRandomHarvardSlots(n, exclude);
    case "whitney":
      return getRandomWhitneySlots(n, exclude);
    case "rijks":
      return getRandomRijksSlots(n, exclude);
    case "ngl":
      return getRandomNglSlots(n, exclude);
    case "getty":
      return getRandomGettySlots(n, exclude);
    case "vam":
      return getRandomVamSlots(n, exclude);
    case "mplus":
      return getRandomMplusSlots(n, exclude);
    case "nma":
      return getRandomNmaSlots(n, exclude);
    case "cooper":
      return getRandomCooperSlots(n, exclude);
    case "popular":
      return getRandomPopularSlots(n, exclude);
    default:
      return [];
  }
}

/**
 * Fetches random artwork cards in a round-robin through `sourceOrder`. When `popular` is in
 * {@link availableSources}, it is **always first**; the remaining sources are a fresh random
 * permutation. When `session` is provided, that order (same rules) and `startIndex` continue
 * the cycle across requests.
 *
 * `excludeIds` entries must be composite keys: `source:objectId` (e.g. `artic:23119`, `met:45734`).
 */
export async function getRandomArtSlots(
  count: number,
  excludeIds: Iterable<string>,
  session?: RandomArtDeckSession | null,
): Promise<{
  slots: WallSlotPayload[];
  sourceOrder: ArtSourceId[];
  nextStartIndex: number;
}> {
  const exclude = new Set(Array.from(excludeIds, normalizeArtworkKey));
  const allowed = await availableSources();

  let order: ArtSourceId[];
  let startIndex: number;

  if (
    session?.sourceOrder &&
    session.sourceOrder.length > 0 &&
    isValidDeckSessionOrder(session.sourceOrder, allowed)
  ) {
    order = session.sourceOrder;
    startIndex =
      Number.isFinite(session.startIndex) && session.startIndex >= 0
        ? Math.floor(session.startIndex)
        : 0;
  } else {
    order = buildFreshSourceOrder(allowed);
    startIndex = 0;
  }

  if (count <= 0 || order.length === 0) {
    return { slots: [], sourceOrder: order, nextStartIndex: 0 };
  }

  const n = order.length;
  const out: WallSlotPayload[] = [];
  const unavailable = new Set<ArtSourceId>();
  const deadline = performance.now() + DECK_TIMEOUT_MS;
  let upstreamFailed = false;

  async function loadCard(source: ArtSourceId, excluded: Set<string>) {
    const timeoutMs = Math.min(MUSEUM_TIMEOUT_MS, deadline - performance.now());
    if (unavailable.has(source) || timeoutMs <= 0) return null;

    try {
      const [card] = await withMuseumDeadline(timeoutMs, () =>
        slotsFromSource(source, excluded, 1),
      );
      if (card && !excluded.has(slotCompositeKey(card))) {
        const artwork = sanitizeArtworkUrls(card);
        if (artwork.imageUrl && artwork.objectId.length <= 512 && parseMuseumObjectKey(slotCompositeKey(artwork))) {
          return artwork;
        }
      }
    } catch {
      // Other collections can still fill the deck when an upstream request fails.
      upstreamFailed = true;
      console.warn(`Artwork request failed for museum source ${source}.`);
    }
    unavailable.add(source);
    return null;
  }

  /**
   * Process in chunks of at most `n` slots. Within a chunk, each museum appears at most once
   * (consecutive indices mod n), so primary fetches can run in parallel with the same `exclude`
   * snapshot. Fallbacks run sequentially so `exclude` stays consistent.
   */
  let idx = 0;
  while (idx < count && unavailable.size < n && performance.now() < deadline) {
    const chunkLen = Math.min(n, count - idx);
    const chunkIndices = Array.from({ length: chunkLen }, (_, j) => idx + j);

    const primaryResults = await Promise.all(
      chunkIndices.map((i) =>
        loadCard(order[(startIndex + i) % n]!, exclude),
      ),
    );
    const fallbackExclude = new Set(exclude);
    for (const card of primaryResults) {
      if (card) fallbackExclude.add(slotCompositeKey(card));
    }

    for (let j = 0; j < chunkLen; j++) {
      const i = idx + j;
      let card: WallSlotPayload | null = primaryResults[j] ?? null;
      if (card && exclude.has(slotCompositeKey(card))) {
        // The parallel popular and museum picks can refer to the same artwork.
        card = await loadCard(order[(startIndex + i) % n]!, fallbackExclude);
      }
      for (let offset = 1; !card && offset < n; offset++) {
        card = await loadCard(order[(startIndex + i + offset) % n]!, fallbackExclude);
      }
      if (!card) continue;

      const key = slotCompositeKey(card);
      exclude.add(key);
      fallbackExclude.add(key);
      out.push(card);
    }

    idx += chunkLen;
  }

  if (out.length === 0 && upstreamFailed) {
    throw new Error("No museum source returned artwork.");
  }

  return {
    slots: out,
    sourceOrder: order,
    nextStartIndex: (startIndex + out.length) % n,
  };
}
