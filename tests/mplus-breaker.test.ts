import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fetchMplusArtwork,
  getRandomMplusSlots,
  isMplusApiUnavailable,
  MplusUnavailableError,
  resetMplusApiBreaker,
} from "../lib/art-sources/mplus";
import { withMuseumDeadline } from "../lib/art-sources/museum-fetch";

// No database in tests: the pool count fails and M+ falls back to live discovery.
process.env.DATABASE_URL ??= "postgresql://test@127.0.0.1:1/none";

function mockFetch(t: { after: (fn: () => void) => void }, respond: () => Promise<Response>) {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return respond();
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
    resetMplusApiBreaker();
  });
  return () => calls;
}

test("an M+ outage fails the deck source fast and then skips the API", async (t) => {
  resetMplusApiBreaker();
  const calls = mockFetch(t, async () => new Response("Back-end server is at capacity", { status: 503 }));

  await assert.rejects(getRandomMplusSlots(1, new Set()), MplusUnavailableError);
  assert.equal(calls(), 1, "one failed request trips the breaker");
  assert.ok(isMplusApiUnavailable());

  await assert.rejects(getRandomMplusSlots(1, new Set()), MplusUnavailableError);
  assert.equal(calls(), 1, "no requests while the breaker is open");

  // Single-artwork lookups (used by the popular pool) return nothing instead of throwing.
  assert.equal(await fetchMplusArtwork("123"), null);
  assert.equal(calls(), 1);
});

test("our own timeouts do not trip the breaker", async (t) => {
  resetMplusApiBreaker();
  mockFetch(t, () => new Promise<Response>(() => {}));
  await assert.rejects(
    withMuseumDeadline(50, () => getRandomMplusSlots(1, new Set())),
    { name: "TimeoutError" },
  );
  assert.equal(isMplusApiUnavailable(), false);
});

test("client errors such as 404 do not trip the breaker", async (t) => {
  resetMplusApiBreaker();
  mockFetch(t, async () => new Response("not found", { status: 404 }));
  assert.equal(await fetchMplusArtwork("123"), null);
  assert.equal(isMplusApiUnavailable(), false);
});
