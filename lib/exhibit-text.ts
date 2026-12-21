/**
 * Exhibit titles, descriptions and curator names are public (home page, All Exhibits, share
 * previews). Links are the main payload of spam, and nothing about curating art needs one.
 */
const LINK_PATTERN = new RegExp(
  [
    String.raw`[a-z][a-z0-9+.-]*:\/\/`, // any scheme: https://, http://, ftp://
    String.raw`\bwww\.`,
    String.raw`\b(?:t\.me|wa\.me|bit\.ly|tinyurl\.com)\b`,
    // Bare domains with TLDs common in spam. Kept short to avoid flagging ordinary prose.
    String.raw`\b[a-z0-9][a-z0-9-]*\.(?:com|net|org|info|biz|xyz|io|ru|cn|top|site|online|shop|store|app|link|club|vip|live|ly)\b`,
  ].join("|"),
  "i",
);

export function containsLink(text: string): boolean {
  return LINK_PATTERN.test(text);
}

export const LINKS_NOT_ALLOWED_MESSAGE =
  "Links aren't allowed in exhibit names, descriptions or curator names.";
