import assert from "node:assert/strict";
import { test } from "node:test";
import { scheduleDeck, type DeckCardLoader } from "../lib/art-sources/deck-scheduler";
import type { ArtSourceId, WallSlotPayload } from "../lib/art-sources/types";

function card(source: ArtSourceId, objectId: string): WallSlotPayload {
  return { source, objectId, title: objectId, artist: "", imageUrl: "x", objectUrl: "" };
}

type Behaviour = { delayMs: number; result: "card" | "none" | "error"; objectId?: string };

/** Fake museums: each call waits `delayMs` (or until aborted), then returns per `behaviour`. */
function fakeLoader(behaviour: Partial<Record<ArtSourceId, Behaviour>>) {
  const calls: ArtSourceId[] = [];
  const aborted: ArtSourceId[] = [];
  let serial = 0;
  const load: DeckCardLoader = (source, exclude, timeoutMs, signal) => {
    calls.push(source);
    const b = behaviour[source] ?? { delayMs: 5, result: "card" };
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(done);
        clearTimeout(timeout);
        aborted.push(source);
        reject(signal.reason);
      };
      const timeout = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        reject(new DOMException("timed out", "TimeoutError"));
      }, timeoutMs);
      const done = setTimeout(() => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", onAbort);
        if (b.result === "error") return reject(new Error("upstream"));
        if (b.result === "none") return resolve(null);
        const id = b.objectId ?? `${++serial}`;
        resolve(exclude.has(`${source}:${id}`) ? null : card(source, id));
      }, b.delayMs);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  };
  return { load, calls, aborted };
}

const timing = { museumTimeoutMs: 1_000, softDeadlineMs: 150, hardDeadlineMs: 2_000 };

test("fills every slot when all museums answer quickly", async () => {
  const { load } = fakeLoader({});
  const order: ArtSourceId[] = ["met", "artic", "vam"];
  const res = await scheduleDeck({ order, startIndex: 0, count: 6, exclude: [], load, ...timing });
  assert.equal(res.slots.length, 6);
  assert.deepEqual(res.slots.map((s) => s.source), ["met", "artic", "vam", "met", "artic", "vam"]);
  assert.equal(res.nextStartIndex, 0);
  assert.equal(new Set(res.slots.map((s) => `${s.source}:${s.objectId}`)).size, 6);
});

test("returns ready cards at the soft deadline instead of waiting for a slow museum", async () => {
  const { load, aborted } = fakeLoader({ artic: { delayMs: 900, result: "card" } });
  const order: ArtSourceId[] = ["met", "artic", "vam", "getty"];
  const started = performance.now();
  const res = await scheduleDeck({ order, startIndex: 0, count: 4, exclude: [], load, ...timing });
  const elapsed = performance.now() - started;

  assert.ok(elapsed < 400, `took ${elapsed}ms`);
  assert.deepEqual(res.slots.map((s) => s.source), ["met", "vam", "getty"]);
  // The slow museum's position is consumed so the next batch moves on.
  assert.equal(res.nextStartIndex, 0);
  assert.deepEqual(aborted, ["artic"]);
});

test("keeps waiting past the soft deadline while no card is ready", async () => {
  const { load } = fakeLoader({
    met: { delayMs: 300, result: "card" },
    artic: { delayMs: 300, result: "card" },
  });
  const res = await scheduleDeck({
    order: ["met", "artic"], startIndex: 0, count: 2, exclude: [], load, ...timing,
  });
  assert.equal(res.slots.length, 2);
});

test("falls back to the next museum when one fails before the soft deadline", async () => {
  const { load, calls } = fakeLoader({ artic: { delayMs: 5, result: "error" } });
  const res = await scheduleDeck({
    order: ["met", "artic", "vam"], startIndex: 0, count: 3, exclude: [], load, ...timing,
  });
  assert.equal(res.slots.length, 3);
  assert.ok(!res.slots.some((s) => s.source === "artic"));
  assert.equal(calls.filter((s) => s === "artic").length, 1, "a failed museum is not retried");
});

test("a fallback after a card is ready does not outlast the soft deadline", async () => {
  const { load } = fakeLoader({
    artic: { delayMs: 5, result: "none" },
    vam: { delayMs: 900, result: "card" },
  });
  const started = performance.now();
  // Slot 2 (artic) falls back to vam, which is slow; met already has a card.
  const res = await scheduleDeck({
    order: ["met", "artic", "vam"], startIndex: 0, count: 2, exclude: [], load, ...timing,
  });
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 400, `took ${elapsed}ms`);
  assert.deepEqual(res.slots.map((s) => s.source), ["met"]);
});

test("does not return the same artwork twice or anything excluded", async () => {
  const { load } = fakeLoader({
    met: { delayMs: 5, result: "card", objectId: "1" },
    artic: { delayMs: 5, result: "card", objectId: "7" },
  });
  const res = await scheduleDeck({
    order: ["met", "artic"], startIndex: 0, count: 4, exclude: ["artic:7"], load, ...timing,
  });
  assert.deepEqual(res.slots.map((s) => `${s.source}:${s.objectId}`), ["met:1"]);
});

test("reports an upstream failure only when no card was found", async () => {
  const { load } = fakeLoader({
    met: { delayMs: 5, result: "error" },
    artic: { delayMs: 5, result: "none" },
  });
  const res = await scheduleDeck({
    order: ["met", "artic"], startIndex: 1, count: 2, exclude: [], load, ...timing,
  });
  assert.equal(res.slots.length, 0);
  assert.equal(res.upstreamFailed, true);
});

test("continues the round-robin from the cursor", async () => {
  const { load } = fakeLoader({});
  const res = await scheduleDeck({
    order: ["met", "artic", "vam"], startIndex: 2, count: 2, exclude: [], load, ...timing,
  });
  assert.deepEqual(res.slots.map((s) => s.source), ["vam", "met"]);
  assert.equal(res.nextStartIndex, 1);
});
