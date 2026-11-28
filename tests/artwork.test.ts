import assert from "node:assert/strict";
import { test } from "node:test";
import { issueArtworkReceipt, verifyArtworkReceipt } from "../lib/art-sources/artwork-receipt";
import { sanitizeArtworkUrls } from "../lib/art-sources/artwork-urls";
import { normalizeArtworkKey, slotCompositeKey } from "../lib/art-sources/types";
import { savedArtwork } from "../lib/exhibit-preview-payload";

const artwork = {
  source: "met" as const,
  objectId: "123",
  title: "Study",
  artist: "Museum artist",
  imageUrl: "https://images.metmuseum.org/fixture.jpg",
  objectUrl: "https://www.metmuseum.org/art/collection/search/123",
  objectDate: "1901",
  medium: "Oil on canvas",
};

test("popular and direct museum cards have the same identity", () => {
  const popular = { ...artwork, source: "popular" as const, objectId: "met:123" };
  assert.equal(slotCompositeKey(artwork), slotCompositeKey(popular));
  assert.equal(normalizeArtworkKey("popular:met:123"), slotCompositeKey(artwork));
  assert.notEqual(slotCompositeKey({ ...artwork, source: "artic" }), slotCompositeKey(artwork));
});

test("artwork receipts bind both the museum record and its displayed metadata", (t) => {
  const previousKey = process.env.ART_FOLD_CARD_SIGNING_KEY;
  process.env.ART_FOLD_CARD_SIGNING_KEY = "local-test-key";
  t.after(() => {
    if (previousKey === undefined) delete process.env.ART_FOLD_CARD_SIGNING_KEY;
    else process.env.ART_FOLD_CARD_SIGNING_KEY = previousKey;
  });

  const card = issueArtworkReceipt(artwork);
  assert.deepEqual(verifyArtworkReceipt(card), artwork);
  assert.equal(verifyArtworkReceipt(artwork), null);
  assert.equal(verifyArtworkReceipt({ ...card, medium: "Watercolor" }), null);
});

test("stored exhibits retain trusted artwork details and omit unrecognized URLs", () => {
  assert.deepEqual(savedArtwork({
    ...artwork,
    metadata: { objectDate: "1901", medium: "Oil on canvas" },
  }), artwork);
  assert.equal(sanitizeArtworkUrls({ ...artwork, objectUrl: "https://example.org/" }).objectUrl, "");
  assert.equal(sanitizeArtworkUrls({ ...artwork, imageUrl: "https://example.org/art.jpg" }).imageUrl, "");
});
