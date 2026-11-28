export const ART_SOURCE_IDS = [
  "met",
  "artic",
  "harvard",
  "cleveland",
  "whitney",
  "rijks",
  "ngl",
  "getty",
  "vam",
  "mplus",
  "nma",
  "cooper",
  /** Cross-museum pool; DB `objectId` is `realSource:realId` (e.g. `met:123`). */
  "popular",
] as const;

export type ArtSourceId = (typeof ART_SOURCE_IDS)[number];

export function isArtSourceId(s: unknown): s is ArtSourceId {
  return (
    typeof s === "string" &&
    (ART_SOURCE_IDS as readonly string[]).includes(s)
  );
}

export function parseMuseumObjectKey(key: string) {
  const i = key.indexOf(":");
  const source = key.slice(0, i);
  const objectId = key.slice(i + 1);
  if (i < 1 || !objectId || !isArtSourceId(source) || source === "popular") return null;
  return { source, objectId };
}

export function normalizeArtworkKey(key: string): string {
  return key.startsWith("popular:") ? key.slice("popular:".length) : key;
}

/** Popular cards share the identity of the underlying museum object. */
export function slotCompositeKey(slot: {
  source: ArtSourceId;
  objectId: string;
}): string {
  return normalizeArtworkKey(`${slot.source}:${slot.objectId}`);
}

export type WallSlotPayload = {
  source: ArtSourceId;
  objectId: string;
  title: string;
  artist: string;
  imageUrl: string;
  objectUrl: string;
  objectDate?: string;
  medium?: string;
  dimensions?: string;
  department?: string;
  creditLine?: string;
  artistBio?: string;
};

export type PublishableArtwork = WallSlotPayload & { receipt: string };

export const artworkMetadataFields = [
  "objectDate", "medium", "dimensions", "department", "creditLine", "artistBio",
] as const;

export function readArtworkMetadata(value: unknown) {
  const metadata: Partial<Record<(typeof artworkMetadataFields)[number], string>> = {};
  if (!value || typeof value !== "object") return metadata;
  const record = value as Record<string, unknown>;
  for (const key of artworkMetadataFields) {
    const field = record[key];
    if (typeof field === "string" && field) metadata[key] = field.slice(0, 4_000);
  }
  return metadata;
}
