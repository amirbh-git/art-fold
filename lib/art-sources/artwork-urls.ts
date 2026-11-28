import { parseMuseumObjectKey, type ArtSourceId, type WallSlotPayload } from "./types";

type Hosts = { image: readonly string[]; object: readonly string[] };

const museumHosts: Record<Exclude<ArtSourceId, "popular">, Hosts> = {
  met: {
    image: ["images.metmuseum.org", "collectionapi.metmuseum.org"],
    object: ["metmuseum.org", "www.metmuseum.org"],
  },
  artic: {
    image: ["artic.edu", "www.artic.edu", "iiif.artic.edu"],
    object: ["artic.edu", "www.artic.edu"],
  },
  harvard: {
    image: ["nrs.harvard.edu", "ids.lib.harvard.edu", "iiif.harvardartmuseums.org"],
    object: ["harvardartmuseums.org", "www.harvardartmuseums.org"],
  },
  cleveland: {
    image: ["openaccess-cdn.clevelandart.org"],
    object: ["clevelandart.org", "www.clevelandart.org"],
  },
  whitney: {
    image: ["whitneymedia.org", "www.whitneymedia.org"],
    object: ["whitney.org", "www.whitney.org"],
  },
  rijks: {
    image: ["iiif.micr.io", "images.rijksmuseum.nl"],
    object: ["rijksmuseum.nl", "www.rijksmuseum.nl", "id.rijksmuseum.nl", "data.rijksmuseum.nl"],
  },
  ngl: {
    image: ["data.ng.ac.uk", "www.nationalgallery.org.uk"],
    object: ["data.ng.ac.uk", "nationalgallery.org.uk", "www.nationalgallery.org.uk"],
  },
  getty: {
    image: ["media.getty.edu"],
    object: ["getty.edu", "www.getty.edu", "data.getty.edu"],
  },
  vam: {
    image: ["framemark.vam.ac.uk", "media.vam.ac.uk", "collections.vam.ac.uk"],
    object: ["collections.vam.ac.uk", "vam.ac.uk", "www.vam.ac.uk"],
  },
  mplus: {
    image: ["res.cloudinary.com"],
    object: ["mplus.org.hk", "www.mplus.org.hk"],
  },
  nma: {
    image: ["d10skojqnzmy36.cloudfront.net", "collectionsearch.nma.gov.au", "data.nma.gov.au"],
    object: ["collectionsearch.nma.gov.au", "data.nma.gov.au"],
  },
  cooper: {
    image: ["ciim-static-media.s3.us-east-1.amazonaws.com", "collection.cooperhewitt.org"],
    object: ["collection.cooperhewitt.org"],
  },
};

function museumUrl(value: string, hosts: readonly string[]): string {
  if (!value || value.length > 4_096) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "";
  }

  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username || url.password || url.port ||
    !hosts.includes(url.hostname)
  ) return "";

  if (url.hostname === "res.cloudinary.com" && !url.pathname.startsWith("/mplustms/image/upload/")) {
    return "";
  }

  url.protocol = "https:";
  return url.href;
}

export function sanitizeArtworkUrls(slot: WallSlotPayload): WallSlotPayload {
  const source = slot.source === "popular"
    ? parseMuseumObjectKey(slot.objectId)?.source
    : slot.source;
  const hosts = source && museumHosts[source];
  return {
    ...slot,
    imageUrl: hosts ? museumUrl(slot.imageUrl, hosts.image) : "",
    objectUrl: hosts ? museumUrl(slot.objectUrl, hosts.object) : "",
  };
}
