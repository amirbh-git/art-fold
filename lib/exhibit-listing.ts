import type { Prisma } from "@prisma/client";
import { SLOT_COUNT } from "@/lib/wall-layout";

/**
 * Exhibits shown on the home page, All Exhibits and the sitemap: a full wall, opted in to
 * listings at publish, and not hidden by moderation. Shared so the three never drift apart.
 */
export const listedExhibitWhere = {
  featureOnHomepage: true,
  hiddenAt: null,
  slots: { some: { position: SLOT_COUNT } },
} satisfies Prisma.ExhibitWhereInput;
