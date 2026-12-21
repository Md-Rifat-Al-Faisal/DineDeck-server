import { connectDB, getDB, closeDB } from "../config/db.js";

const coreCategories = [
  {
    name: "Wedding Catering",
    slug: "wedding-catering",
    description:
      "Elegant multi-course menus and buffet spreads for wedding receptions, engagements, and holud ceremonies.",
    image:
      "https://images.unsplash.com/photo-1519741497674-611481863552?auto=format&fit=crop&w=1200&q=80",
  },
  {
    name: "Corporate Catering",
    slug: "corporate-catering",
    description:
      "Reliable lunch boxes, conference buffets, and tea-break service for meetings, seminars, and company events.",
    image:
      "https://images.unsplash.com/photo-1555244162-803834f70033?auto=format&fit=crop&w=1200&q=80",
  },
  {
    name: "Birthday Catering",
    slug: "birthday-catering",
    description:
      "Fun, crowd-pleasing menus with snacks, main dishes, and desserts for birthday parties of every size.",
    image:
      "https://images.unsplash.com/photo-1464349095431-e9a21285b5f3?auto=format&fit=crop&w=1200&q=80",
  },
  {
    name: "Outdoor Catering",
    slug: "outdoor-catering",
    description:
      "Barbecue, live-station, and open-air catering for picnics, garden parties, and outdoor gatherings.",
    image:
      "https://images.unsplash.com/photo-1529692236671-f1f6cf9683ba?auto=format&fit=crop&w=1200&q=80",
  },
  {
    name: "Family Event Catering",
    slug: "family-event-catering",
    description:
      "Warm, home-style menus for family reunions, aqiqah, milad, and other get-togethers.",
    image:
      "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=1200&q=80",
  },
];

async function seedCategories() {
  try {
    await connectDB();
    const collection = getDB().collection("categories");

    for (const category of coreCategories) {
      const now = new Date();
      const result = await collection.updateOne(
        { slug: category.slug },
        {
          $setOnInsert: {
            ...category,
            isActive: true,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );

      console.log(
        result.upsertedCount
          ? `Created category: ${category.name}`
          : `Already exists: ${category.name}`
      );
    }

    console.log("Category seed complete.");
  } catch (error) {
    console.error("Failed to seed categories:", error.message || error);
    process.exitCode = 1;
  } finally {
    await closeDB();
  }
}

seedCategories();
