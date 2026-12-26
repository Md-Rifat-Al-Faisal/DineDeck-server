import { connectDB, getDB, closeDB } from "../config/db.js";
import { initAuth, getAuth } from "../config/auth.js";

const DEMO_MANAGER = {
  name: "Tariq Rahman",
  email: "manager@dinedeck.com",
  phone: "+880 1711-223344",
  address: "House 24, Road 11, Banani, Dhaka",
  businessName: "Dhaka Royal Catering",
  businessDescription:
    "Full-service culinary team specializing in Dhaka wedding banquets, corporate buffets, and curated family celebrations.",
  businessImage:
    "https://images.unsplash.com/photo-1722477936580-84aa10762b0b?auto=format&fit=crop&w=1200&q=80",
};

const REQUIRED_SLUGS = [
  "wedding-catering",
  "corporate-catering",
  "birthday-catering",
  "outdoor-catering",
  "family-event-catering",
];

const DEMO_PACKAGES = [
  {
    name: "Royal Kacchi Wedding Banquet",
    categorySlug: "wedding-catering",
    description:
      "Signature Old Dhaka style mutton kacchi feast with traditional starters, roast, and royal desserts for grand wedding receptions.",
    image:
      "https://images.unsplash.com/photo-1633945274405-b6c8069047b0?auto=format&fit=crop&w=1200&q=80",
    pricePerPerson: 1600,
    minGuests: 150,
    isFeatured: true,
    additionalInfo:
      "Includes uniformed serving staff, chafing dishes, and complimentary welcome drink counter.",
    menuItems: [
      {
        name: "Mutton Shami Kabab",
        description: "Spiced minced mutton patties seared in clarified butter.",
        foodCategory: "Appetizer",
        image: "",
      },
      {
        name: "Basmati Mutton Kacchi Biryani",
        description: "Slow-cooked saffron basmati rice layered with tender marinated mutton and potatoes.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Shahi Chicken Roast",
        description: "Rich yogurt and cashew-glazed festive chicken roast.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Shahi Jorda with Mawa",
        description: "Sweet saffron rice garnished with nuts, murabba, and baby sweets.",
        foodCategory: "Dessert",
        image: "",
      },
      {
        name: "Mint Borhani",
        description: "Chilled spiced yogurt drink freshly blended with mint and coriander.",
        foodCategory: "Beverage",
        image: "",
      },
    ],
  },
  {
    name: "Gaye Holud Festive Buffet",
    categorySlug: "wedding-catering",
    description:
      "Vibrant pre-wedding feast featuring live phuchka, smoky kababs, and aromatic morog polao for lively holud evenings.",
    image:
      "https://images.unsplash.com/photo-1631515243349-e0cb75fb8d3a?auto=format&fit=crop&w=1200&q=80",
    pricePerPerson: 950,
    minGuests: 100,
    isFeatured: false,
    additionalInfo:
      "Setup requires 2 hours prior to event start. Live phuchka station included.",
    menuItems: [
      {
        name: "Live Phuchka & Chotpoti",
        description: "Crisp shells stuffed with spiced chickpeas and tamarind water.",
        foodCategory: "Appetizer",
        image: "",
      },
      {
        name: "Dhakaiya Morog Polao",
        description: "Fragrant chinigura rice cooked with succulent spiced chicken.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Beef Jali Kabab",
        description: "Crisp lattice-crusted spiced beef patties.",
        foodCategory: "Appetizer",
        image: "",
      },
      {
        name: "Saffron Firni",
        description: "Chilled clay-pot rice pudding topped with pistachios.",
        foodCategory: "Dessert",
        image: "",
      },
    ],
  },
  {
    name: "Executive Corporate Lunch Box",
    categorySlug: "corporate-catering",
    description:
      "Individually packed, punctual corporate lunch boxes crafted for board meetings, training workshops, and office seminars.",
    image:
      "https://images.unsplash.com/photo-1686724790746-1edf2978cf9e?auto=format&fit=crop&w=1200&q=80",
    pricePerPerson: 450,
    minGuests: 30,
    isFeatured: true,
    additionalInfo:
      "Eco-friendly compartmentalized boxes with cutlery and napkins included.",
    menuItems: [
      {
        name: "Chicken Spring Roll",
        description: "Crispy golden rolls served with sweet chili dip.",
        foodCategory: "Appetizer",
        image: "",
      },
      {
        name: "Egg Fried Rice & Chili Chicken",
        description: "Wok-tossed rice paired with savory Indo-Chinese chili chicken.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Sauteed Seasonal Vegetables",
        description: "Lightly seasoned broccoli, carrots, and baby corn.",
        foodCategory: "Other",
        image: "",
      },
      {
        name: "Mineral Water & Fresh Lime Juice",
        description: "Chilled bottled water and refreshing lime cooler.",
        foodCategory: "Beverage",
        image: "",
      },
    ],
  },
  {
    name: "Annual Summit Continental Buffet",
    categorySlug: "corporate-catering",
    description:
      "Polished full-service buffet with grilled mains, fresh salads, and gourmet desserts for corporate conferences and AGM dinners.",
    image:
      "https://images.unsplash.com/photo-1555244162-803834f70033?auto=format&fit=crop&w=1200&q=80",
    pricePerPerson: 1150,
    minGuests: 60,
    isFeatured: false,
    additionalInfo:
      "Includes linen buffet tables, porcelain dinnerware, and tea/coffee counter.",
    menuItems: [
      {
        name: "Cream of Mushroom Soup",
        description: "Velvety roasted mushroom soup served with herb croutons.",
        foodCategory: "Appetizer",
        image: "",
      },
      {
        name: "Herb-Crusted Grilled Chicken",
        description: "Juicy chicken breast with rosemary jus and mashed potatoes.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Garlic Butter Prawn Pasta",
        description: "Penne tossed with jumbo prawns in a light garlic cream sauce.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Belgian Chocolate Brownie",
        description: "Fudgy dark chocolate squares dusted with cocoa.",
        foodCategory: "Dessert",
        image: "",
      },
      {
        name: "Fresh Brewed Coffee & Green Tea",
        description: "Hot beverage station with assorted condiments.",
        foodCategory: "Beverage",
        image: "",
      },
    ],
  },
  {
    name: "Birthday Celebration Party Pack",
    categorySlug: "birthday-catering",
    description:
      "Crowd-pleasing mix of crispy finger foods, creamy pasta, and sweet treats tailored for kids and adult birthday parties.",
    image:
      "https://images.unsplash.com/photo-1648808692677-017af08104d6?auto=format&fit=crop&w=1200&q=80",
    pricePerPerson: 550,
    minGuests: 35,
    isFeatured: true,
    additionalInfo:
      "Kid-friendly spice levels available on request. Tableware included.",
    menuItems: [
      {
        name: "Crispy Chicken Lollipops",
        description: "Crunchy glazed drumettes loved by all ages.",
        foodCategory: "Appetizer",
        image: "",
      },
      {
        name: "Baked Alfredo Chicken Pasta",
        description: "Creamy parmesan pasta topped with golden melted mozzarella.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Mini Beef Sliders",
        description: "Soft brioche buns with juicy grilled patties and cheddar.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Assorted Cupcakes",
        description: "Vanilla and chocolate swirl cupcakes with buttercream.",
        foodCategory: "Dessert",
        image: "",
      },
    ],
  },
  {
    name: "Garden BBQ & Live Grill Night",
    categorySlug: "outdoor-catering",
    description:
      "Smoky charcoal-grilled meats, freshly baked naan, and chilled mocktails prepared live for rooftop and garden gatherings.",
    image:
      "https://images.unsplash.com/photo-1705359573325-f2006d5e459f?auto=format&fit=crop&w=1200&q=80",
    pricePerPerson: 850,
    minGuests: 40,
    isFeatured: true,
    additionalInfo:
      "Includes portable charcoal grill setup and 2 live grill chefs on-site.",
    menuItems: [
      {
        name: "Smoky Chicken Tikka",
        description: "Char-grilled yogurt-marinated chicken quarters.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Beef Sheekh Kabab",
        description: "Spiced skewered beef grilled over glowing coals.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Garlic Butter Naan & Luchi",
        description: "Warm flatbreads served straight from the live tandoor.",
        foodCategory: "Other",
        image: "",
      },
      {
        name: "Mint Lemonade Pitcher",
        description: "Zesty crushed-ice mint and lemon cooler.",
        foodCategory: "Beverage",
        image: "",
      },
    ],
  },
  {
    name: "Weekend Picnic & Day-Out Feast",
    categorySlug: "outdoor-catering",
    description:
      "Hearty, travel-ready Bengali comfort spread designed for resort day-outs, alumni picnics, and open-air team retreats.",
    image:
      "https://images.unsplash.com/photo-1589778655375-3e622a9fc91c?auto=format&fit=crop&w=1200&q=80",
    pricePerPerson: 620,
    minGuests: 50,
    isFeatured: false,
    additionalInfo:
      "Delivered in insulated hot-cases so food stays piping hot outdoors.",
    menuItems: [
      {
        name: "Bhuna Khichuri",
        description: "Aromatic lentil and rice khichuri tempered with whole spices.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Mezbani Beef Bhuna",
        description: "Slow-simmered spicy Chittagong-style beef curry.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Egg Korma & Begun Bhaja",
        description: "Mild spiced egg curry with crispy fried eggplant slices.",
        foodCategory: "Other",
        image: "",
      },
      {
        name: "Caramel Custard",
        description: "Silky baked egg custard with amber caramel glaze.",
        foodCategory: "Dessert",
        image: "",
      },
    ],
  },
  {
    name: "Traditional Family Dawat Platter",
    categorySlug: "family-event-catering",
    description:
      "Warm, homestyle Bengali dawat menu ideal for family reunions, aqiqah, milad, and anniversary dinners at home.",
    image:
      "https://images.unsplash.com/photo-1542367592-8849eb950fd8?auto=format&fit=crop&w=1200&q=80",
    pricePerPerson: 780,
    minGuests: 30,
    isFeatured: false,
    additionalInfo:
      "Available for both home buffet setup and family-style serving bowls.",
    menuItems: [
      {
        name: "Plain Chinigura Polao",
        description: "Fluffy ghee-infused rice topped with crispy beresta.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Mutton Rezala",
        description: "Rich, mildly spiced white-gravy mutton delicacy.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Rui Fish Kalia",
        description: "Traditional festive carp curry simmered in onion-ginger gravy.",
        foodCategory: "Main Course",
        image: "",
      },
      {
        name: "Bogra Mishti Doi",
        description: "Authentic caramelized sweet yogurt served chilled.",
        foodCategory: "Dessert",
        image: "",
      },
    ],
  },
];

async function seedPackages() {
  try {
    await connectDB();
    initAuth();

    const db = getDB();
    const userCollection = db.collection("user");
    const managerEmail = DEMO_MANAGER.email.trim().toLowerCase();

    let manager = await userCollection.findOne({ email: managerEmail });
    const isNewManager = !manager;
    if (isNewManager) {
      const seedPassword =
        typeof process.env.SEED_MANAGER_PASSWORD === "string"
          ? process.env.SEED_MANAGER_PASSWORD.trim()
          : "";
      if (!seedPassword) {
        throw new Error(
          "SEED_MANAGER_PASSWORD environment variable is required to create a new demo manager account."
        );
      }

      const created = await getAuth().api.signUpEmail({
        body: {
          name: DEMO_MANAGER.name,
          email: managerEmail,
          password: seedPassword,
        },
      });
      if (!created?.user) {
        throw new Error(`Failed to create demo manager account: ${managerEmail}`);
      }
      console.log(`Created demo manager account: ${managerEmail}`);
    } else if (
      manager.role !== "manager" &&
      process.env.ALLOW_DEMO_PROMOTION !== "true"
    ) {
      throw new Error(
        `Account ${managerEmail} already exists with role "${manager.role}". Refusing automatic promotion; set ALLOW_DEMO_PROMOTION=true if intentional.`
      );
    } else {
      console.log(`Demo manager already exists: ${managerEmail}`);
    }

    manager = await userCollection.findOneAndUpdate(
      { email: managerEmail },
      {
        $set: {
          role: "manager",
          ...(isNewManager ? { isActive: true } : {}),
          phone: DEMO_MANAGER.phone,
          address: DEMO_MANAGER.address,
          businessName: DEMO_MANAGER.businessName,
          businessDescription: DEMO_MANAGER.businessDescription,
          businessImage: DEMO_MANAGER.businessImage,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

    if (!manager) {
      throw new Error(`Failed to persist demo manager profile for ${managerEmail}`);
    }

    const categories = await db
      .collection("categories")
      .find({ slug: { $in: REQUIRED_SLUGS } })
      .toArray();

    const categoryBySlug = {};
    for (const cat of categories) {
      categoryBySlug[cat.slug] = cat;
    }

    const missingSlugs = REQUIRED_SLUGS.filter((slug) => !categoryBySlug[slug]);
    if (missingSlugs.length > 0) {
      throw new Error(
        `Missing required seeded categories: ${missingSlugs.join(", ")}. Run "npm run seed:categories" first.`
      );
    }

    const packagesCollection = db.collection("packages");
    const managerId = String(manager._id);

    for (const item of DEMO_PACKAGES) {
      const category = categoryBySlug[item.categorySlug];
      const now = new Date();

      const result = await packagesCollection.updateOne(
        { name: item.name },
        {
          $setOnInsert: {
            managerId,
            categoryId: String(category._id),
            name: item.name,
            description: item.description,
            image: item.image,
            pricePerPerson: item.pricePerPerson,
            minGuests: item.minGuests,
            menuItems: item.menuItems,
            additionalInfo: item.additionalInfo,
            isFeatured: item.isFeatured,
            isActive: true,
            isDeleted: false,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );

      console.log(
        result.upsertedCount
          ? `Created package: ${item.name}`
          : `Already exists: ${item.name}`
      );
    }

    console.log("Package seed complete.");
  } catch (error) {
    console.error("Failed to seed packages:", error.message || error);
    process.exitCode = 1;
  } finally {
    await closeDB();
  }
}

seedPackages();
