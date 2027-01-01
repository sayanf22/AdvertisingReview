import { withDefaults } from "./style";
import { getPreset } from "./templates";
import type { GalleryItem, Profile, ProfileKind } from "./types";

/**
 * Demo photos for the sample pages (web/public/demo, Unsplash License; sources in public/demo/CREDITS.json).
 * Menu pages are drawn for the sample restaurant. They appear only on the sample pages: newPage() starts
 * every real account without them, and publishing accepts only the account's own uploads.
 */
const demo = (file: string) => `/demo/${file}.webp`;

function make(
  p: Omit<Profile, "style" | "template" | "sections" | "gallery"> & {
    preset: string;
    sections?: Profile["sections"];
    /** Label, or [label, demo photo file]. */
    gallery: Array<string | [string, string]>;
  },
): Profile {
  const preset = getPreset(p.preset)!;
  return {
    sections: {},
    ...p,
    gallery: p.gallery.map((g, i) => (typeof g === "string" ? { id: `g${i}`, label: g } : { id: `g${i}`, label: g[0], src: demo(g[1]) })),
    template: preset.layout,
    style: { ...preset.style },
  };
}

/** Brings older saved drafts up to the current shape. */
export function normalizeProfile(p: Profile): Profile {
  const gallery = (p.gallery as Array<GalleryItem | string>).map((g, i) => (typeof g === "string" ? { id: `g${i}`, label: g } : g));
  const template = (p.template as string) === "stream" ? "glow" : p.template;
  const menuMode = p.kind === "menu" ? (p.menuMode ?? "pages") : p.menuMode;
  return { ...p, template, gallery, menuMode, menuPages: p.menuPages ?? [], sections: p.sections ?? {}, style: withDefaults(p.style) };
}

const sampleMenu: Profile["menu"] = [
  {
    id: "c1",
    title: "Starters",
    items: [
      { id: "i1", name: "Paneer Tikka", price: "₹240", desc: "Char-grilled cottage cheese, mint chutney", veg: true, img: demo("dish-paneer-tikka") },
      { id: "i2", name: "Chicken Seekh", price: "₹290", desc: "Minced chicken skewers", veg: false, img: demo("dish-seekh-kebab") },
      { id: "i3", name: "Hara Bhara Kebab", price: "₹210", desc: "Spinach and pea patties", veg: true, img: demo("dish-hara-bhara-kebab") },
    ],
  },
  {
    id: "c2",
    title: "Mains",
    items: [
      { id: "i4", name: "Dal Makhani", price: "₹260", desc: "Slow-cooked black lentils", veg: true, img: demo("dish-dal-makhani") },
      { id: "i5", name: "Butter Chicken", price: "₹340", desc: "Tomato and butter gravy", veg: false, img: demo("dish-butter-chicken") },
      { id: "i6", name: "Veg Biryani", price: "₹280", desc: "Basmati rice, whole spices", veg: true, img: demo("dish-veg-biryani") },
    ],
  },
  {
    id: "c3",
    title: "Drinks",
    items: [
      { id: "i7", name: "Masala Chai", price: "₹60", veg: true, img: demo("dish-masala-chai") },
      { id: "i8", name: "Sweet Lassi", price: "₹90", veg: true, img: demo("dish-lassi") },
    ],
  },
];

/** Sample pages used to demo the templates. Not real client data. */
export const profiles: Profile[] = [
  make({
    kind: "business",
    preset: "b-classic",
    slug: "mehra-sweets",
    reviews: { enabled: true, googleUrl: "" },
    name: "Mehra Sweets",
    category: "Sweet shop",
    tagline: "Fresh mithai, every morning.",
    about: "A family sweet shop for classic mithai, namkeen and festive boxes. Order ahead on WhatsApp.",
    initials: "MS",
    links: [
      { id: "l1", kind: "whatsapp", label: "Order on WhatsApp", url: "#" },
      { id: "l2", kind: "instagram", label: "Instagram", url: "#" },
      { id: "l3", kind: "maps", label: "Find the shop", url: "#" },
      { id: "l4", kind: "phone", label: "Call us", url: "#" },
    ],
    gallery: [["Counter", "sweets-counter"], ["Fresh barfi", "sweets-barfi"], ["Namkeen", "sweets-namkeen"]],
  }),
  make({
    kind: "business",
    preset: "b-grid",
    slug: "urban-cuts",
    reviews: { enabled: true, googleUrl: "" },
    name: "Urban Cuts",
    category: "Salon",
    tagline: "Cuts, colour and grooming.",
    about: "A neighbourhood salon for haircuts, colour and grooming. Book a slot on WhatsApp or drop by.",
    initials: "UC",
    links: [
      { id: "l1", kind: "whatsapp", label: "Book on WhatsApp", url: "#" },
      { id: "l2", kind: "instagram", label: "Instagram", url: "#" },
      { id: "l3", kind: "website", label: "Website", url: "#" },
      { id: "l4", kind: "maps", label: "Directions", url: "#" },
      { id: "l5", kind: "phone", label: "Call", url: "#" },
    ],
    gallery: [["Studio", "salon-studio"], ["Styling", "salon-styling"], ["Colour bar", "salon-colour"]],
  }),
  make({
    kind: "business",
    preset: "b-gallery",
    slug: "green-leaf-cafe",
    reviews: { enabled: true, googleUrl: "" },
    name: "Green Leaf Café",
    category: "Café",
    tagline: "Coffee, bakes and a quiet corner.",
    about: "A small café with house coffee, fresh bakes and all-day breakfast.",
    initials: "GL",
    links: [
      { id: "l1", kind: "whatsapp", label: "WhatsApp", url: "#" },
      { id: "l2", kind: "website", label: "Menu", url: "#" },
      { id: "l3", kind: "instagram", label: "Instagram", url: "#" },
      { id: "l4", kind: "maps", label: "Directions", url: "#" },
      { id: "l5", kind: "reviews", label: "Review us on Google", url: "#" },
    ],
    gallery: [["Coffee bar", "cafe-coffee"], ["Fresh bakes", "cafe-bakes"], ["Seating", "cafe-seating"]],
  }),
  make({
    kind: "business",
    preset: "b-glow",
    slug: "fitzone-gym",
    reviews: { enabled: true, googleUrl: "" },
    name: "FitZone Gym",
    category: "Gym",
    tagline: "Train with us.",
    about: "A local gym with strength and cardio floors. Message us to plan a visit.",
    initials: "FZ",
    links: [
      { id: "l1", kind: "whatsapp", label: "Plan a visit", url: "#" },
      { id: "l2", kind: "instagram", label: "Instagram", url: "#" },
      { id: "l3", kind: "maps", label: "Directions", url: "#" },
      { id: "l4", kind: "reviews", label: "Review us", url: "#" },
    ],
    gallery: [["Strength floor", "gym-strength"], ["Cardio", "gym-cardio"], ["Lockers", "gym-lockers"]],
  }),
  make({
    kind: "menu",
    preset: "m-classic",
    slug: "spice-route",
    reviews: { enabled: true, googleUrl: "" },
    name: "Spice Route Kitchen",
    category: "North Indian",
    tagline: "Dine-in menu",
    about: "Prices include taxes. Ask our staff about allergens.",
    initials: "SR",
    links: [
      { id: "l1", kind: "phone", label: "Call to order", url: "#" },
      { id: "l2", kind: "maps", label: "Directions", url: "#" },
      { id: "l3", kind: "instagram", label: "Instagram", url: "#" },
    ],
    gallery: [["Paneer Tikka", "dish-paneer-tikka"], ["Dal Makhani", "dish-dal-makhani"], ["Masala Chai", "dish-masala-chai"]],
    menuMode: "pages",
    menuPages: [
      { id: "mp1", label: "Starters", src: demo("menu-starters") },
      { id: "mp2", label: "Mains", src: demo("menu-mains") },
      { id: "mp3", label: "Drinks", src: demo("menu-drinks") },
    ],
    menu: sampleMenu,
  }),
  make({
    kind: "personal",
    preset: "p-midnight",
    slug: "aarav-sen",
    name: "Aarav Sen",
    category: "Photographer",
    tagline: "Weddings, portraits and products.",
    about: "Photographer based in Agartala. Message me for bookings and rates.",
    initials: "AS",
    links: [
      { id: "l1", kind: "whatsapp", label: "Message me", url: "#" },
      { id: "l2", kind: "instagram", label: "Instagram", url: "#" },
      { id: "l3", kind: "website", label: "Portfolio", url: "#" },
      { id: "l4", kind: "email", label: "Email", url: "#" },
    ],
    gallery: [["Weddings", "photo-weddings"], ["Portraits", "photo-portraits"], ["Products", "photo-products"]],
  }),
  make({
    kind: "vehicle",
    preset: "v-sign",
    slug: "car-tr01",
    name: "Gaadi Hatao",
    category: "White hatchback",
    tagline: "Gaadi block kar rahi hai? Owner ko alert karo.",
    about: "Alert bhejne par aapka number share nahi hota.",
    initials: "GH",
    // The owner's number is in the "Call driver" button (vehicle.phone), so no separate call button.
    links: [{ id: "l2", kind: "whatsapp", label: "Owner ko WhatsApp karo", url: "#" }],
    gallery: [],
    vehicle: {
      plate: "TR 01 AB 1234",
      model: "White hatchback",
      messages: ["Aapki gaadi meri gaadi block kar rahi hai", "Gaadi ki lights on hain", "Gaadi ki window khuli hai", "No-parking mein khadi hai"],
      owner: "Rakesh Kumar",
      phone: "+91 98765 43210",
    },
  }),
];

const chaiMenu: Profile["menu"] = [
  {
    id: "c1",
    title: "Coffee & Chai",
    items: [
      { id: "i1", name: "Masala Chai", price: "₹60", desc: "Ginger, cardamom", veg: true, img: demo("dish-masala-chai") },
      { id: "i2", name: "Café Latte", price: "₹170", desc: "Steamed milk", veg: true, img: demo("cafe-coffee") },
      { id: "i3", name: "Sweet Lassi", price: "₹90", veg: true, img: demo("dish-lassi") },
    ],
  },
  {
    id: "c2",
    title: "Bakes",
    items: [{ id: "i4", name: "Butter Croissant", price: "₹120", desc: "Baked every morning", veg: true, img: demo("cafe-bakes") }],
  },
];

/**
 * One more sample for every other template, so each template card shows a different shop or person
 * (the first sample of each kind above stays the default). Used by the template pickers on the website.
 */
const moreSamples: Profile[] = [
  make({
    kind: "menu",
    preset: "m-bistro",
    slug: "saffron-table",
    reviews: { enabled: true, googleUrl: "" },
    name: "The Saffron Table",
    category: "Mughlai",
    tagline: "Dinner menu",
    about: "Prices include taxes. Ask our staff about allergens.",
    initials: "ST",
    links: [
      { id: "l1", kind: "phone", label: "Book a table", url: "#" },
      { id: "l2", kind: "maps", label: "Directions", url: "#" },
      { id: "l3", kind: "instagram", label: "Instagram", url: "#" },
    ],
    gallery: [["Dal Makhani", "dish-dal-makhani"], ["Butter Chicken", "dish-butter-chicken"], ["Seekh Kebab", "dish-seekh-kebab"]],
    menuMode: "pages",
    menuPages: [
      { id: "mp1", label: "Kebabs", src: demo("menu-saffron-kebabs") },
      { id: "mp2", label: "Curries", src: demo("menu-saffron-curries") },
      { id: "mp3", label: "Desserts", src: demo("menu-saffron-desserts") },
    ],
    menu: sampleMenu,
  }),
  make({
    kind: "menu",
    preset: "m-cafe",
    slug: "chai-and-crumbs",
    reviews: { enabled: true, googleUrl: "" },
    name: "Chai & Crumbs",
    category: "Café",
    tagline: "All-day menu",
    about: "Order at the counter. Free Wi-Fi.",
    initials: "CC",
    links: [
      { id: "l1", kind: "whatsapp", label: "Order on WhatsApp", url: "#" },
      { id: "l2", kind: "maps", label: "Directions", url: "#" },
      { id: "l3", kind: "instagram", label: "Instagram", url: "#" },
    ],
    gallery: [["Latte", "cafe-coffee"], ["Fresh bakes", "cafe-bakes"], ["Seating", "cafe-seating"]],
    menuMode: "pages",
    menuPages: [
      { id: "mp1", label: "Coffee & Chai", src: demo("menu-chai-coffee") },
      { id: "mp2", label: "Bakes", src: demo("menu-chai-bakes") },
      { id: "mp3", label: "Sandwiches", src: demo("menu-chai-sandwiches") },
    ],
    menu: chaiMenu,
  }),
  make({
    kind: "menu",
    preset: "m-street",
    slug: "tandoor-junction",
    reviews: { enabled: true, googleUrl: "" },
    name: "Tandoor Junction",
    category: "Street food",
    tagline: "Order at the counter",
    about: "Fresh rolls and chaat, made to order.",
    initials: "TJ",
    links: [
      { id: "l1", kind: "phone", label: "Call to order", url: "#" },
      { id: "l2", kind: "maps", label: "Find us", url: "#" },
    ],
    gallery: [["Paneer Tikka", "dish-paneer-tikka"], ["Hara Bhara Kebab", "dish-hara-bhara-kebab"], ["Lassi", "dish-lassi"]],
    menuMode: "pages",
    menuPages: [
      { id: "mp1", label: "Rolls", src: demo("menu-tandoor-rolls") },
      { id: "mp2", label: "Chaat", src: demo("menu-tandoor-chaat") },
      { id: "mp3", label: "Drinks", src: demo("menu-tandoor-drinks") },
    ],
    menu: sampleMenu,
  }),
  make({
    kind: "personal",
    preset: "p-minimal",
    slug: "rohan-das",
    name: "Rohan Das",
    category: "Chartered accountant",
    tagline: "Tax, GST and audits.",
    about: "Chartered accountant for small businesses and families. Message me for an appointment.",
    initials: "RD",
    links: [
      { id: "l1", kind: "whatsapp", label: "Book a call", url: "#" },
      { id: "l2", kind: "email", label: "Email", url: "#" },
      { id: "l3", kind: "maps", label: "Office", url: "#" },
    ],
    gallery: [],
  }),
  make({
    kind: "personal",
    preset: "p-studio",
    slug: "meera-kapoor",
    name: "Meera Kapoor",
    category: "Yoga teacher",
    tagline: "Morning and evening batches.",
    about: "Yoga classes for beginners and families. Message me to join a batch.",
    initials: "MK",
    links: [
      { id: "l1", kind: "whatsapp", label: "Join a batch", url: "#" },
      { id: "l2", kind: "instagram", label: "Instagram", url: "#" },
      { id: "l3", kind: "maps", label: "Studio", url: "#" },
      { id: "l4", kind: "phone", label: "Call", url: "#" },
    ],
    gallery: [],
  }),
  make({
    kind: "personal",
    preset: "p-glow",
    slug: "kabir-malhotra",
    name: "Kabir Malhotra",
    category: "Fitness coach",
    tagline: "Strength and weight-loss plans.",
    about: "Personal training at the gym or online. Message me for a free first session plan.",
    initials: "KM",
    links: [
      { id: "l1", kind: "whatsapp", label: "Message me", url: "#" },
      { id: "l2", kind: "instagram", label: "Instagram", url: "#" },
      { id: "l3", kind: "website", label: "Plans", url: "#" },
    ],
    gallery: [],
  }),
  ...(
    [
      ["v-clean", "car-tr01c", "Silver sedan", "TR 01 C 4521", "Anita Sharma"],
      ["v-plate", "car-tr02d", "Black SUV", "TR 02 D 7788", "Vikram Singh"],
      ["v-night", "scooter-tr01e", "Grey scooter", "TR 01 E 3390", "Sneha Paul"],
    ] as const
  ).map(([preset, slug, model, plate, owner]) =>
    make({
      kind: "vehicle",
      preset,
      slug,
      name: "Gaadi Hatao",
      category: model,
      tagline: "Gaadi block kar rahi hai? Owner ko alert karo.",
      about: "Alert bhejne par aapka number share nahi hota.",
      initials: "GH",
      links: [{ id: "l2", kind: "whatsapp", label: "Owner ko WhatsApp karo", url: "#" }],
      gallery: [],
      vehicle: {
        plate,
        model,
        messages: ["Aapki gaadi meri gaadi block kar rahi hai", "Gaadi ki lights on hain", "Gaadi ki window khuli hai", "No-parking mein khadi hai"],
        owner,
        phone: "+91 98765 43210",
      },
    }),
  ),
];
profiles.push(...moreSamples);

export function getProfile(slug: string) {
  return profiles.find((p) => p.slug === slug);
}

export const sampleFor = (kind: ProfileKind) => profiles.find((p) => p.kind === kind)!;

/** The sample made for this template (a different shop or person per template), else the kind's default. */
export function sampleForPreset(presetId: string, kind: ProfileKind): Profile {
  return profiles.find((p) => p.preset === presetId) ?? sampleFor(kind);
}

/** First draft for a new user of the given type, prefilled with sample structure and their name. */
/**
 * `menuMode` only applies to QR Menu. New menus start empty so users add their own photos or dishes.
 * Gaadi Hatao: the owner details shown on the page start as the account's name and phone (`owner`).
 */
export function starterProfile(kind: ProfileKind, name = "", menuMode: "pages" | "dishes" = "pages", owner: { name?: string; phone?: string | null } = {}): Profile {
  const base = structuredClone(sampleFor(kind));
  // Demo photos belong to the sample pages only; a draft holds nothing but the account's own uploads.
  base.gallery = base.gallery.map(({ id, label }) => ({ id, label }));
  // The star rating block starts off on new pages; the shop switches it on in the editor.
  delete base.reviews;
  base.menu = base.menu?.map((c) => ({ ...c, items: c.items.map((item) => ({ ...item, img: undefined })) }));
  if (kind === "menu") {
    base.menuMode = menuMode;
    base.menuPages = [];
    base.menu = menuMode === "dishes" ? [{ id: "c1", title: "Dishes", items: [] }] : base.menu;
  }
  if (kind === "vehicle" && base.vehicle) {
    // 60 = CAPS.ownerName (the sign-up cap); the account column itself allows longer names.
    base.vehicle = { ...base.vehicle, owner: owner.name?.trim().slice(0, 60) ?? "", phone: owner.phone?.trim() ?? "" };
  }
  const title = kind === "vehicle" ? "Gaadi Hatao" : name;
  return {
    ...base,
    slug: "your-page",
    name: title,
    initials: title
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join(""),
    logoUrl: undefined,
    links: base.links.map((l) => ({ ...l, url: "" })),
  };
}

/**
 * The page a new account actually starts with: the same structure as starterProfile, but none of the
 * sample text, photos or menu, so nothing made up can go live as the shop's own. The editor shows grey
 * examples in the empty fields instead.
 */
export function newPage(...args: Parameters<typeof starterProfile>): Profile {
  const page = starterProfile(...args);
  const vehicle = page.kind === "vehicle";
  return {
    ...page,
    category: "",
    tagline: vehicle ? page.tagline : "",
    about: vehicle ? page.about : "",
    gallery: [],
    menu: page.kind === "menu" ? [{ id: "c1", title: "Dishes", items: [] }] : page.menu,
    vehicle: page.vehicle && { ...page.vehicle, plate: "", model: "" },
  };
}

export function blankProfile(name = ""): Profile {
  return starterProfile("business", name);
}
