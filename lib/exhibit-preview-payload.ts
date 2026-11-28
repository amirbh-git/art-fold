import { normalizeArtSourceId } from "@/lib/art-sources/copy";
import { displayExhibitTitle } from "@/lib/exhibit-display";
import { readArtworkMetadata, type WallSlotPayload } from "@/lib/art-sources/types";
import { sanitizeArtworkUrls } from "@/lib/art-sources/artwork-urls";
import { SLOT_COUNT } from "@/lib/wall-layout";

type SlotRow = {
  source: string;
  objectId: string;
  title: string | null;
  artist: string | null;
  imageUrl: string | null;
  objectUrl: string | null;
  metadata?: unknown;
};

type ExhibitRow = {
  id: string;
  exhibitTitle: string;
  slots: SlotRow[];
};

export type ExhibitPreviewPayload = {
  id: string;
  displayTitle: string;
  slots: WallSlotPayload[];
};

export function savedArtwork(slot: SlotRow): WallSlotPayload {
  return sanitizeArtworkUrls({
    source: normalizeArtSourceId(slot.source),
    objectId: slot.objectId,
    title: slot.title ?? "Untitled",
    artist: slot.artist ?? "",
    imageUrl: slot.imageUrl ?? "",
    objectUrl: slot.objectUrl ?? "",
    ...readArtworkMetadata(slot.metadata),
  });
}

export function exhibitToPreviewPayload(
  e: ExhibitRow,
): ExhibitPreviewPayload | null {
  if (e.slots.length !== SLOT_COUNT) return null;
  return {
    id: e.id,
    displayTitle: displayExhibitTitle(e),
    slots: e.slots.map((slot) => savedArtwork({ ...slot, metadata: undefined })),
  };
}

export function mapExhibitsToPreviews(
  exhibits: ExhibitRow[],
): ExhibitPreviewPayload[] {
  return exhibits
    .map(exhibitToPreviewPayload)
    .filter((p): p is ExhibitPreviewPayload => p != null);
}
