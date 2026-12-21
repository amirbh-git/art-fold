import type { ArtSourceId, WallSlotPayload } from "./types";
import { slotCompositeKey } from "./types";

/**
 * Loads one card from `source`, skipping keys in `exclude`. Resolves `null` when the source has
 * nothing suitable; throws when the upstream request fails or times out. Must honour `signal`.
 */
export type DeckCardLoader = (
  source: ArtSourceId,
  exclude: Set<string>,
  timeoutMs: number,
  signal: AbortSignal,
) => Promise<WallSlotPayload | null>;

export type DeckScheduleOptions = {
  order: ArtSourceId[];
  /** Global position in the round-robin; slot `i` uses `order[(startIndex + i) % order.length]`. */
  startIndex: number;
  count: number;
  exclude: Iterable<string>;
  load: DeckCardLoader;
  /** Longest a single museum request may take. */
  museumTimeoutMs: number;
  /**
   * Once this much time has passed and at least one card is ready, stop waiting for slower
   * museums and return what is ready. If the first card arrives later than this, cards that
   * arrive within a fifth of this period after it are still included. The client tops up its buffer with another request, so a
   * short batch is better than holding every card back for the slowest collection.
   */
  softDeadlineMs: number;
  /** Absolute limit for the whole batch, even when no card is ready yet. */
  hardDeadlineMs: number;
  onUpstreamError?: (source: ArtSourceId, error: unknown) => void;
};

export type DeckScheduleResult = {
  slots: WallSlotPayload[];
  /** Cursor for the next request: positions consumed, including skipped slow or empty sources. */
  nextStartIndex: number;
  /** True when no card was found and at least one museum request failed. */
  upstreamFailed: boolean;
};

export async function scheduleDeck(opts: DeckScheduleOptions): Promise<DeckScheduleResult> {
  const { order, count, load } = opts;
  const n = order.length;
  const startIndex = Math.max(0, Math.floor(opts.startIndex)) || 0;
  if (count <= 0 || n === 0) {
    return { slots: [], nextStartIndex: n === 0 ? 0 : startIndex % n, upstreamFailed: false };
  }

  const startedAt = performance.now();
  /** Moves later when the first card arrives after it, so near-simultaneous cards are kept. */
  let softAt = startedAt + opts.softDeadlineMs;
  const lateGraceMs = opts.softDeadlineMs / 5;
  const hardAt = startedAt + opts.hardDeadlineMs;
  const exclude = new Set(opts.exclude);
  const out: WallSlotPayload[] = [];
  const unavailable = new Set<ArtSourceId>();
  const batch = new AbortController();
  let upstreamFailed = false;

  /** `capAtSoft`: a card is already in hand, so do not wait past the soft deadline for another. */
  async function loadCard(
    source: ArtSourceId,
    excluded: Set<string>,
    capAtSoft: boolean,
  ): Promise<WallSlotPayload | null> {
    const now = performance.now();
    const timeoutMs = Math.min(
      opts.museumTimeoutMs,
      hardAt - now,
      capAtSoft ? softAt - now : Number.POSITIVE_INFINITY,
    );
    if (unavailable.has(source) || timeoutMs <= 0 || batch.signal.aborted) return null;

    try {
      const card = await load(source, excluded, timeoutMs, batch.signal);
      if (card && !excluded.has(slotCompositeKey(card))) return card;
    } catch (error) {
      // Requests abandoned after the batch returned are not upstream failures.
      if (batch.signal.aborted) return null;
      upstreamFailed = true;
      opts.onUpstreamError?.(source, error);
    }
    unavailable.add(source);
    return null;
  }

  /**
   * Process at most `n` slots per chunk. Within a chunk each museum appears once (consecutive
   * indices mod n), so primary requests run in parallel against the same `exclude` snapshot.
   * Fallbacks run one at a time so `exclude` stays consistent.
   */
  let idx = 0;
  try {
    while (
      idx < count &&
      unavailable.size < n &&
      performance.now() < hardAt &&
      !(out.length > 0 && performance.now() >= softAt)
    ) {
      const chunkLen = Math.min(n, count - idx);
      /** `undefined` while a request is still in flight. */
      const results: Array<WallSlotPayload | null | undefined> = new Array(chunkLen).fill(undefined);
      const haveCard = () => out.length > 0 || results.some(Boolean);
      const pastSoft = () => haveCard() && performance.now() >= softAt;

      let release!: () => void;
      const softGate = new Promise<void>((resolve) => (release = resolve));
      let softTimer: ReturnType<typeof setTimeout> | undefined;
      const checkSoft = () => {
        clearTimeout(softTimer);
        if (!haveCard()) return; // re-checked when a card arrives
        const wait = softAt - performance.now();
        // Timers can fire slightly early, so re-arm until the deadline has really passed.
        if (wait > 0) softTimer = setTimeout(checkSoft, Math.ceil(wait) + 1);
        else release();
      };
      const primaries = Promise.all(
        results.map((_, j) =>
          loadCard(order[(startIndex + idx + j) % n]!, exclude, false).then((card) => {
            const first = card && !haveCard();
            results[j] = card;
            if (first) softAt = Math.max(softAt, performance.now() + lateGraceMs);
            checkSoft();
          }),
        ),
      );
      checkSoft();
      await Promise.race([primaries, softGate]);
      clearTimeout(softTimer);

      const fallbackExclude = new Set(exclude);
      for (const card of results) {
        if (card) fallbackExclude.add(slotCompositeKey(card));
      }

      for (let j = 0; j < chunkLen; j++) {
        const i = idx + j;
        const source = order[(startIndex + i) % n]!;
        if (results[j] === undefined) {
          // Still loading after the soft deadline: leave this museum out of the batch.
          unavailable.add(source);
          continue;
        }
        let card: WallSlotPayload | null = results[j] ?? null;
        if (card && exclude.has(slotCompositeKey(card))) {
          // Parallel popular and museum picks can refer to the same artwork.
          card = pastSoft() ? null : await loadCard(source, fallbackExclude, haveCard());
        }
        for (let offset = 1; !card && offset < n && !pastSoft(); offset++) {
          card = await loadCard(order[(startIndex + i + offset) % n]!, fallbackExclude, haveCard());
        }
        if (!card) continue;

        const key = slotCompositeKey(card);
        exclude.add(key);
        fallbackExclude.add(key);
        out.push(card);
      }

      idx += chunkLen;
    }
  } finally {
    // Cancel requests that are still running for slots we gave up on.
    batch.abort();
  }

  return {
    slots: out,
    nextStartIndex: (startIndex + idx) % n,
    upstreamFailed: out.length === 0 && upstreamFailed,
  };
}
