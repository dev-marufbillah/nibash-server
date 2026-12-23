import type { Db } from "mongodb";

export interface CategoryDef {
  slug: string;
  label: string;
  description: string;
  image: string;
}

export const defaultCategories: CategoryDef[] = [
  { slug: "residential", label: "Residential", description: "Homes and apartments for everyday living.", image: "" },
  { slug: "commercial", label: "Commercial", description: "Offices, retail and business spaces.", image: "" },
  { slug: "condominium", label: "Condominium", description: "Serviced condominium living with shared amenities.", image: "" },
  { slug: "land", label: "Land", description: "Plots and land for building your next chapter.", image: "" },
];

export interface PublicCategory extends CategoryDef {
  id: string;
  propertyCount: number;
}

export async function ensureDefaultCategories(db: Db): Promise<void> {
  const collection = db.collection("categories");
  const count = await collection.countDocuments({});
  if (count > 0) return;
  const now = new Date();
  await collection.insertMany(
    defaultCategories.map((category) => ({ ...category, createdAt: now, updatedAt: now })) as never,
  );
}

export function toPublicCategory(
  doc: Record<string, unknown>,
  propertyCount = 0,
): PublicCategory {
  const slug = typeof doc.slug === "string" ? doc.slug : "";
  const rawId = doc._id;
  const id =
    rawId && typeof rawId === "object" && "toString" in rawId
      ? rawId.toString()
      : typeof rawId === "string"
        ? rawId
        : slug;
  return {
    id,
    slug,
    label: typeof doc.label === "string" ? doc.label : slug,
    description: typeof doc.description === "string" ? doc.description : "",
    image: typeof doc.image === "string" ? doc.image : "",
    propertyCount,
  };
}
