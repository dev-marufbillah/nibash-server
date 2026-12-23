/**
 * Public shape of a property document.
 *
 * The database stores a `slug`; the public API exposes it as `id` so the
 * client can build `/properties/:categorySlug/:id` links without caring
 * whether the identifier is a slug or a Mongo ObjectId.
 */

export interface PublicProperty {
  id: string;
  slug: string;
  name: string;
  categorySlug: string;
  categoryLabel: string;
  area: string;
  city: string;
  address: string;
  status: string;
  description: string;
  amenities: string[];
  images: string[];
  image: string;
  beds: number | null;
  baths: number | null;
  sizeSqft: number | null;
  priceText: string;
  lat: number | null;
  lng: number | null;
  featured: boolean;
  published: boolean;
  reservationAmountBDT: number;
  managerId: string;
  createdAt: string | null;
  updatedAt: string | null;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

function asIsoDate(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.length > 0) return value;
  return null;
}

export function toPublicProperty(doc: Record<string, unknown>): PublicProperty {
  const rawId =
    doc._id instanceof Date
      ? ""
      : doc._id && typeof doc._id === "object" && "toString" in doc._id
        ? doc._id.toString()
        : typeof doc._id === "string"
          ? doc._id
          : "";
  const slug = asString(doc.slug, rawId);
  const images = asStringArray(doc.images);
  const image = asString(doc.image) || images[0] || "";

  return {
    id: slug || rawId,
    slug,
    name: asString(doc.name),
    categorySlug: asString(doc.categorySlug),
    categoryLabel: asString(doc.categoryLabel),
    area: asString(doc.area),
    city: asString(doc.city),
    address: asString(doc.address),
    status: asString(doc.status),
    description: asString(doc.description),
    amenities: asStringArray(doc.amenities),
    images,
    image,
    beds: asNumberOrNull(doc.beds),
    baths: asNumberOrNull(doc.baths),
    sizeSqft: asNumberOrNull(doc.sizeSqft),
    priceText: asString(doc.priceText),
    lat: asNumberOrNull(doc.lat),
    lng: asNumberOrNull(doc.lng),
    featured: doc.featured === true,
    published: doc.published !== false,
    reservationAmountBDT: asNumberOrNull(doc.reservationAmountBDT) ?? 0,
    managerId: asString(doc.managerId),
    createdAt: asIsoDate(doc.createdAt),
    updatedAt: asIsoDate(doc.updatedAt),
  };
}

export function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
