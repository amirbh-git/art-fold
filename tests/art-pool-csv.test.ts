import assert from "node:assert/strict";
import { test } from "node:test";
import { csvEscapeCell, parseCsvLine } from "../scripts/art-pool-csv";

test("enriched JSON round trips through a CSV cell", () => {
  const metadata = { title: 'A "Study", 1901', creditLine: "First line\nSecond line" };
  const cells = parseCsvLine(`met,123,${csvEscapeCell(JSON.stringify(metadata))}`);
  assert.deepEqual(JSON.parse(cells[2]), metadata);
});

test("truncated or malformed quoted cells are rejected", () => {
  assert.throws(() => parseCsvLine('met,123,"unfinished'), /Unclosed quoted field/);
  assert.throws(() => parseCsvLine('met,123,"closed"tail'), /Unexpected character/);
});
