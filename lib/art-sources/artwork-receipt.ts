import { createHmac, timingSafeEqual } from "node:crypto";
import { sanitizeArtworkUrls } from "./artwork-urls";
import {
  isArtSourceId,
  parseMuseumObjectKey,
  readArtworkMetadata,
  type PublishableArtwork,
  type WallSlotPayload,
} from "./types";

function signArtwork(card: WallSlotPayload): Buffer {
  // The database URL is an existing server-only secret. A separate key keeps
  // receipts valid across database credential rotations when configured.
  const secret = process.env.ART_FOLD_CARD_SIGNING_KEY || process.env.DATABASE_URL;
  if (!secret) throw new Error("Artwork signing requires a server secret.");
  return createHmac("sha256", secret)
    .update("art-fold:artwork-receipt:v1\0")
    .update(JSON.stringify(card))
    .digest();
}

function normalizeArtwork(value: unknown): WallSlotPayload | null {
  if (!value || typeof value !== "object") return null;
  const { source, objectId, title, artist, imageUrl, objectUrl } = value as Record<string, unknown>;
  if (
    !isArtSourceId(source) ||
    typeof objectId !== "string" || !objectId || objectId.length > 512 ||
    typeof title !== "string" || typeof artist !== "string" ||
    typeof imageUrl !== "string" || typeof objectUrl !== "string"
  ) return null;

  if (source === "popular" && !parseMuseumObjectKey(objectId)) return null;
  const card = sanitizeArtworkUrls({
    source,
    objectId,
    title: title.slice(0, 4_000),
    artist: artist.slice(0, 4_000),
    imageUrl,
    objectUrl,
    ...readArtworkMetadata(value),
  });
  return card.imageUrl ? card : null;
}

export function issueArtworkReceipt(slot: WallSlotPayload): PublishableArtwork {
  const card = normalizeArtwork(slot);
  if (!card) throw new Error("Cannot issue a receipt for invalid artwork.");
  return { ...card, receipt: signArtwork(card).toString("base64url") };
}

export function verifyArtworkReceipt(value: unknown): WallSlotPayload | null {
  const card = normalizeArtwork(value);
  if (!card) return null;
  const { receipt } = value as Partial<PublishableArtwork>;
  if (typeof receipt !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(receipt)) return null;
  const supplied = Buffer.from(receipt, "base64url");
  return timingSafeEqual(signArtwork(card), supplied) ? card : null;
}
