import assert from "node:assert/strict";
import { test } from "node:test";
import { containsLink } from "../lib/exhibit-text";

test("rejects links in public exhibit text", () => {
  for (const text of [
    "Visit https://example.test/deal",
    "cheap pills at http://x.y",
    "go to www.example.test",
    "best-casino.com bonus",
    "BUY NOW at Shop-Deals.XYZ",
    "dm me t.me/somebody",
    "bit.ly/abc",
  ]) {
    assert.equal(containsLink(text), true, text);
  }
});

test("allows ordinary curatorial prose", () => {
  for (const text of [
    "Light and water in Dutch painting, c. 1650–1700.",
    "Works by J.M.W. Turner, Monet, etc. on the sea",
    "St. Ives, Cornwall; Mrs. Smith's favourites",
    "Curated by Dr. A. Lee",
    "Prints from the Met. Museum and the V&A",
    "Untitled Exhibit #12",
    "Organic forms: 3.5 billion years of shells",
  ]) {
    assert.equal(containsLink(text), false, text);
  }
});
