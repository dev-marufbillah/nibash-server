/**
 * Seed catalogue for the `properties` collection.
 *
 * These are the same projects shown on the home page (Phase 4 sample
 * content). Phase 5 makes them the database source of truth: the public
 * API serves them, home-page cards link to real detail routes, and the
 * admin seed endpoint upserts them by slug without overwriting later
 * edits made in the Phase 6 dashboard.
 *
 * Photography: Unsplash (free license), credited in the client README.
 */

export interface SeedProperty {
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
  beds: number | null;
  baths: number | null;
  sizeSqft: number | null;
  priceText: string;
  lat: number;
  lng: number;
  featured: boolean;
  published: boolean;
  reservationAmountBDT: number;
  managerId: string;
}

function u(id: string, width = 1600) {
  return `https://images.unsplash.com/${id}?q=80&w=${width}&auto=format&fit=crop`;
}

const interiorA = u("photo-1600607687939-ce8a6c25118c");
const interiorB = u("photo-1600566753151-384129cf4a6d", 1600);
const architecture = u("photo-1486406146926-c627a92ad1ab");
const lobby = u("photo-1564501049412-61c2a3083791");
const facade = u("photo-1487958449943-2429e8be8625");
const home = u("photo-1600585154340-be6161a56a0c");
const land = u("photo-1500382017468-9049fed747ef");

export const sampleProperties: SeedProperty[] = [
  {
    slug: "aurum-residence",
    name: "Aurum Residence",
    categorySlug: "residential",
    categoryLabel: "Residential",
    area: "Gulshan",
    city: "Dhaka",
    address: "Road 12, Gulshan-1, Dhaka",
    status: "Handover-ready",
    description:
      "A handover-ready residence in Gulshan with generous living spaces, a private terrace and full-height glazing that pulls daylight deep into every room. Finishes are warm and quiet — timber, stone and soft matte paint throughout.",
    amenities: ["Private terrace", "24/7 security", "Rooftop lounge", "Dedicated parking", "Backup power"],
    images: [u("photo-1600596542815-ffad4c1539a9"), interiorA, home],
    beds: 4,
    baths: 5,
    sizeSqft: 4200,
    priceText: "Price on request",
    reservationAmountBDT: 50000,
    managerId: "",
    lat: 23.7925,
    lng: 90.4167,
    featured: true,
    published: true,
  },
  {
    slug: "vertex-trade-tower",
    name: "Vertex Trade Tower",
    categorySlug: "commercial",
    categoryLabel: "Commercial",
    area: "Banani",
    city: "Dhaka",
    address: "Kemal Ataturk Avenue, Banani, Dhaka",
    status: "Ongoing",
    description:
      "A high-spec commercial tower rising in Banani's business corridor, planned for daylight-efficient office floors, destination-controlled lifts and a double-height arrival lobby. Leasing enquiries are open while construction continues.",
    amenities: ["Double-height lobby", "High-speed elevators", "Central HVAC", "Floor plates up to 18,000 sq ft", "24/7 access control"],
    images: [architecture, facade, lobby],
    beds: null,
    baths: null,
    sizeSqft: 68000,
    priceText: "Leasing on enquiry",
    reservationAmountBDT: 200000,
    managerId: "",
    lat: 23.7938,
    lng: 90.4066,
    featured: true,
    published: true,
  },
  {
    slug: "lakeview-condominium",
    name: "Lakeview Condominium",
    categorySlug: "condominium",
    categoryLabel: "Condominium",
    area: "Dhanmondi",
    city: "Dhaka",
    address: "Road 27, Dhanmondi, Dhaka",
    status: "Ongoing",
    description:
      "A condominium a short walk from Dhanmondi Lake, organised around cross-ventilation and deep shaded balconies. Homes pair calm interiors with shared gardens, a residents' lounge and family-friendly amenities.",
    amenities: ["Lake-view balconies", "Shared garden", "Residents' lounge", "Children's play area", "Gymnasium"],
    images: [u("photo-1512917774080-9991f1c4c750"), interiorA, interiorB],
    beds: 3,
    baths: 4,
    sizeSqft: 3100,
    priceText: "Price on request",
    reservationAmountBDT: 75000,
    managerId: "",
    lat: 23.7461,
    lng: 90.3742,
    featured: true,
    published: true,
  },
  {
    slug: "greenfield-plots",
    name: "Greenfield Plots",
    categorySlug: "land",
    categoryLabel: "Land",
    area: "Uttara",
    city: "Dhaka",
    address: "Sector 15, Uttara, Dhaka",
    status: "Upcoming",
    description:
      "Serviced plots in Uttara's planned green sector, with wide internal roads, utility connections to the plot boundary and a layout that keeps parks within a short walk of every home.",
    amenities: ["Serviced plots", "Wide internal roads", "Utility connections", "Parks nearby", "Gated sector entry"],
    images: [land, facade, architecture],
    beds: null,
    baths: null,
    sizeSqft: 54000,
    priceText: "Price on request",
    reservationAmountBDT: 25000,
    managerId: "",
    lat: 23.8759,
    lng: 90.3795,
    featured: false,
    published: true,
  },
  {
    slug: "palm-court-residence",
    name: "Palm Court Residence",
    categorySlug: "residential",
    categoryLabel: "Residential",
    area: "Bashundhara",
    city: "Dhaka",
    address: "Palm Court Avenue, Bashundhara R/A, Dhaka",
    status: "Upcoming",
    description:
      "A courtyard residence in Bashundhara R/A designed around shaded outdoor rooms: a central landscaped court, generous balconies on two sides and flexible family living spaces that adapt over time.",
    amenities: ["Landscaped courtyard", "Two-side balconies", "Community hall", "Playground", "24/7 security"],
    images: [u("photo-1564013799919-ab600027ffc6"), home, interiorA],
    beds: 3,
    baths: 4,
    sizeSqft: 2850,
    priceText: "Price on request",
    reservationAmountBDT: 60000,
    managerId: "",
    lat: 23.8103,
    lng: 90.4454,
    featured: false,
    published: true,
  },
  {
    slug: "harbor-point-commercial",
    name: "Harbor Point Commercial",
    categorySlug: "commercial",
    categoryLabel: "Commercial",
    area: "Agrabad",
    city: "Chattogram",
    address: "Agrabad Commercial Area, Chattogram",
    status: "Ongoing",
    description:
      "Commercial space in Agrabad, Chattogram's established business district near the port. Flexible floor plates suit offices, showrooms and service businesses, with strong visibility from the main avenue.",
    amenities: ["Main-avenue frontage", "Flexible floor plates", "Dedicated parking", "24/7 security", "Backup power"],
    images: [u("photo-1460317442991-0ec209397118"), architecture, lobby],
    beds: null,
    baths: null,
    sizeSqft: 24000,
    priceText: "Leasing on enquiry",
    reservationAmountBDT: 150000,
    managerId: "",
    lat: 22.2637,
    lng: 91.8389,
    featured: true,
    published: true,
  },
];
