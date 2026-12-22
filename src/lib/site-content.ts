/**
 * Admin-managed site content (Phase 6).
 *
 * A single `site_content` document (`_id: "main"`) stores string values
 * for the keys below. Anything missing falls back to these defaults, so
 * the public API always returns a complete, renderable set of values.
 */

export const SITE_CONTENT_KEYS = [
  "heroEyebrow",
  "heroHeadline",
  "heroSubline",
  "commitmentHeadline",
  "commitmentBody",
  "contactEmail",
  "contactPhone",
  "whatsappNumber",
  "address",
  "footerNote",
] as const;

export type SiteContentKey = (typeof SITE_CONTENT_KEYS)[number];
export type SiteContentValues = Record<SiteContentKey, string>;

export const defaultSiteContent: SiteContentValues = {
  heroEyebrow: "Dhaka · Chattogram · Sylhet",
  heroHeadline: "Homes shaped by\nlight, land and\nlasting craft.",
  heroSubline:
    "Residential, commercial, condominium and land projects — explored online, visited in person, and reserved with confidence.",
  commitmentHeadline: "Well-considered homes,\nbuilt to be lived in for decades.",
  commitmentBody:
    "Every Nibash Estates address begins with daylight, honest materials and rooms that work hard for the people inside them.",
  contactEmail: "hello@nibash-estates.example",
  contactPhone: "+880 1700-000000",
  whatsappNumber: "880170000000",
  address: "House 12, Road 5, Gulshan-2, Dhaka, Bangladesh",
  footerNote:
    "Sample contact details shown until real business information is added in Site Content.",
};

export function isSiteContentKey(value: string): value is SiteContentKey {
  return (SITE_CONTENT_KEYS as readonly string[]).includes(value);
}

/** Merge stored values over the defaults, keeping only known string keys. */
export function mergeSiteContent(stored: unknown): SiteContentValues {
  const merged: SiteContentValues = { ...defaultSiteContent };
  if (!stored || typeof stored !== "object") return merged;
  const record = stored as Record<string, unknown>;
  for (const key of SITE_CONTENT_KEYS) {
    const val = record[key];
    if (typeof val === "string" && val.trim().length > 0) merged[key] = val;
  }
  return merged;
}
