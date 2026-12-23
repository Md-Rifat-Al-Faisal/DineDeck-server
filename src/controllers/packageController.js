import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const ALLOWED_FOOD_CATEGORIES = [
  "Appetizer",
  "Main Course",
  "Dessert",
  "Beverage",
  "Other",
];

const MAX_PRICE_PER_PERSON = 1000000;
const MAX_MIN_GUESTS = 50000;

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isValidHttpUrl(value, allowEmpty = false) {
  if (!value) return allowEmpty;
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function validateMenuItems(menuItems) {
  if (!Array.isArray(menuItems) || menuItems.length === 0) {
    return {
      valid: false,
      message: "At least one menu item is required in the package",
    };
  }

  if (menuItems.length > 40) {
    return {
      valid: false,
      message: "A package cannot exceed 40 embedded menu items",
    };
  }

  const normalizedItems = [];

  for (let i = 0; i < menuItems.length; i++) {
    const item = menuItems[i];

    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return {
        valid: false,
        message: `Menu item #${i + 1} must be an object`,
      };
    }

    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name || name.length > 120) {
      return {
        valid: false,
        message: `Menu item #${i + 1} name is required (max 120 characters)`,
      };
    }

    if (!ALLOWED_FOOD_CATEGORIES.includes(item.foodCategory)) {
      return {
        valid: false,
        message: `Menu item #${i + 1} foodCategory must be one of: ${ALLOWED_FOOD_CATEGORIES.join(", ")}`,
      };
    }

    const description =
      typeof item.description === "string" ? item.description.trim() : "";
    if (description.length > 500) {
      return {
        valid: false,
        message: `Menu item #${i + 1} description must not exceed 500 characters`,
      };
    }

    const image = typeof item.image === "string" ? item.image.trim() : "";
    if (!isValidHttpUrl(image, true)) {
      return {
        valid: false,
        message: `Menu item #${i + 1} image must be a valid http(s) URL`,
      };
    }

    normalizedItems.push({
      name,
      description,
      foodCategory: item.foodCategory,
      image,
    });
  }

  return { valid: true, items: normalizedItems };
}

function formatPackage(doc, categoryDoc, managerDoc, ratingSummary) {
  return {
    id: String(doc._id),
    managerId: String(doc.managerId),
    categoryId: String(doc.categoryId),
    category: categoryDoc
      ? {
          id: String(categoryDoc._id),
          name: categoryDoc.name || "",
          slug: categoryDoc.slug || "",
        }
      : null,
    manager: managerDoc
      ? {
          id: String(managerDoc._id),
          name: managerDoc.name || "",
          businessName: managerDoc.businessName || "",
          businessImage: managerDoc.businessImage || "",
        }
      : null,
    name: doc.name || "",
    description: doc.description || "",
    image: doc.image || "",
    pricePerPerson: doc.pricePerPerson,
    minGuests: doc.minGuests,
    menuItems: Array.isArray(doc.menuItems) ? doc.menuItems : [],
    additionalInfo: doc.additionalInfo || "",
    isFeatured: doc.isFeatured === true,
    isActive: doc.isActive !== false,
    isAdminHidden: doc.isAdminHidden === true,
    isDeleted: doc.isDeleted === true,
    ratingSummary: ratingSummary || {
      averageRating: 0,
      reviewCount: 0,
    },
    createdAt: doc.createdAt || null,
    updatedAt: doc.updatedAt || null,
  };
}

async function enrichPackages(packagesList) {
  if (!packagesList.length) {
    return [];
  }

  const db = getDB();
  const packageIdCandidates = packagesList.flatMap((p) => [
    p._id,
    String(p._id),
  ]);
  const uniqueCategoryIds = [
    ...new Set(packagesList.map((p) => String(p.categoryId)).filter(Boolean)),
  ];
  const uniqueManagerIds = [
    ...new Set(packagesList.map((p) => String(p.managerId)).filter(Boolean)),
  ];

  const categoryObjectIds = uniqueCategoryIds
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));

  const managerObjectIds = uniqueManagerIds
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));

  const [categories, managers, ratingRows] = await Promise.all([
    categoryObjectIds.length
      ? db
          .collection("categories")
          .find({ _id: { $in: categoryObjectIds } })
          .toArray()
      : [],
    uniqueManagerIds.length
      ? db
          .collection("user")
          .find({
            $or: [
              ...(managerObjectIds.length
                ? [{ _id: { $in: managerObjectIds } }]
                : []),
              { _id: { $in: uniqueManagerIds } },
              { id: { $in: uniqueManagerIds } },
            ],
          })
          .toArray()
      : [],
    db
      .collection("reviews")
      .aggregate([
        { $match: { packageId: { $in: packageIdCandidates } } },
        {
          $group: {
            _id: { $toString: "$packageId" },
            averageRating: { $avg: "$rating" },
            reviewCount: { $sum: 1 },
          },
        },
      ])
      .toArray(),
  ]);

  const categoryMap = {};
  for (const cat of categories) {
    categoryMap[String(cat._id)] = cat;
  }

  const managerMap = {};
  for (const mgr of managers) {
    managerMap[String(mgr._id)] = mgr;
    if (mgr.id) {
      managerMap[String(mgr.id)] = mgr;
    }
  }

  const ratingMap = {};
  for (const row of ratingRows) {
    ratingMap[String(row._id)] = {
      averageRating:
        typeof row.averageRating === "number"
          ? Math.round(row.averageRating * 10) / 10
          : 0,
      reviewCount: row.reviewCount || 0,
    };
  }

  return packagesList.map((pkg) =>
    formatPackage(
      pkg,
      categoryMap[String(pkg.categoryId)] || null,
      managerMap[String(pkg.managerId)] || null,
      ratingMap[String(pkg._id)] || { averageRating: 0, reviewCount: 0 }
    )
  );
}

function parsePositivePrice(value) {
  if (
    typeof value !== "number" &&
    (typeof value !== "string" || !value.trim())
  ) {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0 || num > MAX_PRICE_PER_PERSON) {
    return null;
  }
  const roundedMinor = Math.round(num * 100);
  if (Math.abs(roundedMinor - num * 100) > 1e-6) {
    return null;
  }
  return roundedMinor / 100;
}

function parseMinGuests(value) {
  if (
    typeof value !== "number" &&
    (typeof value !== "string" || !/^\d+$/.test(value.trim()))
  ) {
    return null;
  }
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 1 && num <= MAX_MIN_GUESTS
    ? num
    : null;
}

async function resolvePublicEligibilitySets(db) {
  const [activeCategories, activeManagers] = await Promise.all([
    db
      .collection("categories")
      .find({ isActive: { $ne: false } }, { projection: { _id: 1, slug: 1 } })
      .toArray(),
    db
      .collection("user")
      .find(
        { role: "manager", isActive: { $ne: false } },
        { projection: { _id: 1, id: 1 } }
      )
      .toArray(),
  ]);

  const categoryCandidates = activeCategories.flatMap((c) => [
    String(c._id),
    c._id,
  ]);
  const managerCandidates = activeManagers.flatMap((m) =>
    [String(m._id), m._id, m.id ? String(m.id) : null].filter(Boolean)
  );

  return {
    activeCategories,
    categoryCandidates,
    managerCandidates,
  };
}

export async function createPackage(req, res, next) {
  try {
    const db = getDB();
    const body = req.body || {};

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 140) {
      return res.status(400).json({
        success: false,
        message: "Package name is required (max 140 characters)",
      });
    }

    const description =
      typeof body.description === "string" ? body.description.trim() : "";
    if (!description || description.length > 3000) {
      return res.status(400).json({
        success: false,
        message: "Package description is required (max 3000 characters)",
      });
    }

    const categoryId =
      typeof body.categoryId === "string" ? body.categoryId.trim() : "";
    if (!ObjectId.isValid(categoryId)) {
      return res.status(400).json({
        success: false,
        message: "A valid categoryId is required",
      });
    }

    const category = await db.collection("categories").findOne({
      _id: new ObjectId(categoryId),
      isActive: { $ne: false },
    });
    if (!category) {
      return res.status(400).json({
        success: false,
        message: "Selected catering category does not exist or is inactive",
      });
    }

    const image = typeof body.image === "string" ? body.image.trim() : "";
    if (!isValidHttpUrl(image, false)) {
      return res.status(400).json({
        success: false,
        message: "Package image must be a valid http(s) URL",
      });
    }

    const pricePerPerson = parsePositivePrice(body.pricePerPerson);
    if (pricePerPerson === null) {
      return res.status(400).json({
        success: false,
        message:
          "pricePerPerson must be a valid positive BDT amount (up to 2 decimal places)",
      });
    }

    const minGuests = parseMinGuests(body.minGuests);
    if (minGuests === null) {
      return res.status(400).json({
        success: false,
        message: `minGuests must be a whole number between 1 and ${MAX_MIN_GUESTS}`,
      });
    }

    const menuValidation = validateMenuItems(body.menuItems);
    if (!menuValidation.valid) {
      return res.status(400).json({
        success: false,
        message: menuValidation.message,
      });
    }

    const additionalInfo =
      typeof body.additionalInfo === "string"
        ? body.additionalInfo.trim().slice(0, 1000)
        : "";
    const isActive = typeof body.isActive === "boolean" ? body.isActive : true;

    const now = new Date();
    const newPackage = {
      managerId: req.user.id,
      categoryId: String(category._id),
      name,
      description,
      image,
      pricePerPerson,
      minGuests,
      menuItems: menuValidation.items,
      additionalInfo,
      isFeatured: false,
      isActive,
      isAdminHidden: false,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };

    const result = await db.collection("packages").insertOne(newPackage);
    const [enriched] = await enrichPackages([
      { ...newPackage, _id: result.insertedId },
    ]);

    res.status(201).json({
      success: true,
      message: "Catering package created successfully",
      data: enriched,
    });
  } catch (error) {
    next(error);
  }
}

export async function listManagerPackages(req, res, next) {
  try {
    const packagesList = await getDB()
      .collection("packages")
      .find({
        managerId: req.user.id,
        isDeleted: { $ne: true },
      })
      .sort({ createdAt: -1, _id: -1 })
      .toArray();

    const data = await enrichPackages(packagesList);

    res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    next(error);
  }
}

export async function listAdminPackages(req, res, next) {
  try {
    const filter = {};

    if (req.query.includeDeleted !== "true") {
      filter.isDeleted = { $ne: true };
    }

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    if (search) {
      filter.name = { $regex: escapeRegex(search), $options: "i" };
    }

    const categoryId =
      typeof req.query.categoryId === "string"
        ? req.query.categoryId.trim()
        : "";
    if (categoryId) {
      if (!ObjectId.isValid(categoryId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid categoryId filter",
        });
      }
      filter.categoryId = {
        $in: [categoryId, new ObjectId(categoryId)],
      };
    }

    if (req.query.isAdminHidden === "true") {
      filter.isAdminHidden = true;
    } else if (req.query.isAdminHidden === "false") {
      filter.isAdminHidden = { $ne: true };
    }

    if (req.query.isActive === "true") {
      filter.isActive = true;
      if (filter.isAdminHidden === undefined) {
        filter.isAdminHidden = { $ne: true };
      }
    } else if (req.query.isActive === "false") {
      filter.isActive = false;
    }

    const packagesList = await getDB()
      .collection("packages")
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .toArray();

    const data = await enrichPackages(packagesList);

    res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    next(error);
  }
}

export async function updatePackage(req, res, next) {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid package ID",
      });
    }

    const db = getDB();
    const packagesCollection = db.collection("packages");
    const existing = await packagesCollection.findOne({
      _id: new ObjectId(req.params.id),
      isDeleted: { $ne: true },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Catering package not found",
      });
    }

    if (
      req.user.role === "manager" &&
      String(existing.managerId) !== req.user.id
    ) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: you can only edit your own packages",
      });
    }

    const body = req.body || {};
    const updates = {};

    if (body.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 140) {
        return res.status(400).json({
          success: false,
          message: "Package name must be 1–140 characters",
        });
      }
      updates.name = name;
    }

    if (body.description !== undefined) {
      const description =
        typeof body.description === "string" ? body.description.trim() : "";
      if (!description || description.length > 3000) {
        return res.status(400).json({
          success: false,
          message: "Package description must be 1–3000 characters",
        });
      }
      updates.description = description;
    }

    if (body.image !== undefined) {
      const image = typeof body.image === "string" ? body.image.trim() : "";
      if (!isValidHttpUrl(image, false)) {
        return res.status(400).json({
          success: false,
          message: "Package image must be a valid http(s) URL",
        });
      }
      updates.image = image;
    }

    if (body.additionalInfo !== undefined) {
      if (typeof body.additionalInfo !== "string") {
        return res.status(400).json({
          success: false,
          message: "additionalInfo must be a string",
        });
      }
      updates.additionalInfo = body.additionalInfo.trim().slice(0, 1000);
    }

    if (body.pricePerPerson !== undefined) {
      const pricePerPerson = parsePositivePrice(body.pricePerPerson);
      if (pricePerPerson === null) {
        return res.status(400).json({
          success: false,
          message:
            "pricePerPerson must be a valid positive BDT amount (up to 2 decimal places)",
        });
      }
      updates.pricePerPerson = pricePerPerson;
    }

    if (body.minGuests !== undefined) {
      const minGuests = parseMinGuests(body.minGuests);
      if (minGuests === null) {
        return res.status(400).json({
          success: false,
          message: `minGuests must be a whole number between 1 and ${MAX_MIN_GUESTS}`,
        });
      }
      updates.minGuests = minGuests;
    }

    if (body.menuItems !== undefined) {
      const menuValidation = validateMenuItems(body.menuItems);
      if (!menuValidation.valid) {
        return res.status(400).json({
          success: false,
          message: menuValidation.message,
        });
      }
      updates.menuItems = menuValidation.items;
    }

    if (body.isActive !== undefined) {
      if (typeof body.isActive !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isActive must be a boolean value",
        });
      }
      updates.isActive = body.isActive;
    }

    if (body.categoryId !== undefined) {
      const categoryId =
        typeof body.categoryId === "string" ? body.categoryId.trim() : "";
      if (!ObjectId.isValid(categoryId)) {
        return res.status(400).json({
          success: false,
          message: "A valid categoryId is required",
        });
      }
      const category = await db.collection("categories").findOne({
        _id: new ObjectId(categoryId),
        isActive: { $ne: false },
      });
      if (!category) {
        return res.status(400).json({
          success: false,
          message: "Selected catering category does not exist or is inactive",
        });
      }
      updates.categoryId = String(category._id);
    }

    if (req.user.role === "admin") {
      if (body.isFeatured !== undefined) {
        if (typeof body.isFeatured !== "boolean") {
          return res.status(400).json({
            success: false,
            message: "isFeatured must be a boolean value",
          });
        }
        updates.isFeatured = body.isFeatured;
      }

      if (body.isAdminHidden !== undefined) {
        if (typeof body.isAdminHidden !== "boolean") {
          return res.status(400).json({
            success: false,
            message: "isAdminHidden must be a boolean value",
          });
        }
        updates.isAdminHidden = body.isAdminHidden;
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid package fields provided to update",
      });
    }

    const ownerConstraint =
      req.user.role === "manager" ? { managerId: req.user.id } : {};

    const updated = await packagesCollection.findOneAndUpdate(
      { _id: existing._id, isDeleted: { $ne: true }, ...ownerConstraint },
      {
        $set: {
          ...updates,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "Catering package not found",
      });
    }

    const [enriched] = await enrichPackages([updated]);

    res.status(200).json({
      success: true,
      message: "Catering package updated successfully",
      data: enriched,
    });
  } catch (error) {
    next(error);
  }
}

export async function deletePackage(req, res, next) {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid package ID",
      });
    }

    const db = getDB();
    const packagesCollection = db.collection("packages");
    const existing = await packagesCollection.findOne({
      _id: new ObjectId(req.params.id),
      isDeleted: { $ne: true },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Catering package not found",
      });
    }

    if (
      req.user.role === "manager" &&
      String(existing.managerId) !== req.user.id
    ) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: you can only delete your own packages",
      });
    }

    const ownerConstraint =
      req.user.role === "manager" ? { managerId: req.user.id } : {};

    const archived = await packagesCollection.updateOne(
      { _id: existing._id, isDeleted: { $ne: true }, ...ownerConstraint },
      {
        $set: {
          isDeleted: true,
          isActive: false,
          updatedAt: new Date(),
        },
      }
    );

    if (!archived.matchedCount) {
      return res.status(404).json({
        success: false,
        message: "Catering package not found",
      });
    }

    res.status(200).json({
      success: true,
      softDeleted: true,
      message: "Package archived successfully while preserving booking history",
    });
  } catch (error) {
    next(error);
  }
}

function parseStrictNonNegativeAmount(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

export async function listPublicPackages(req, res, next) {
  try {
    const db = getDB();

    const rawPage = req.query.page;
    let page = 1;
    if (rawPage !== undefined && rawPage !== "") {
      if (typeof rawPage !== "string" || !/^\d+$/.test(rawPage.trim())) {
        return res.status(400).json({
          success: false,
          message: "page must be a positive integer",
        });
      }
      page = Math.max(1, Number.parseInt(rawPage.trim(), 10));
    }

    const rawLimit = req.query.limit;
    let limit = 9;
    if (rawLimit !== undefined && rawLimit !== "") {
      if (typeof rawLimit !== "string" || !/^\d+$/.test(rawLimit.trim())) {
        return res.status(400).json({
          success: false,
          message: "limit must be a positive integer",
        });
      }
      limit = Math.min(50, Math.max(1, Number.parseInt(rawLimit.trim(), 10)));
    }
    const skip = (page - 1) * limit;

    const minPrice =
      req.query.minPrice !== undefined
        ? parseStrictNonNegativeAmount(String(req.query.minPrice))
        : undefined;
    const maxPrice =
      req.query.maxPrice !== undefined
        ? parseStrictNonNegativeAmount(String(req.query.maxPrice))
        : undefined;

    if (minPrice === null || maxPrice === null) {
      return res.status(400).json({
        success: false,
        message: "minPrice and maxPrice must be non-negative numbers",
      });
    }

    if (
      minPrice !== undefined &&
      maxPrice !== undefined &&
      minPrice > maxPrice
    ) {
      return res.status(400).json({
        success: false,
        message: "minPrice cannot be greater than maxPrice",
      });
    }

    const { activeCategories, categoryCandidates, managerCandidates } =
      await resolvePublicEligibilitySets(db);

    if (!categoryCandidates.length || !managerCandidates.length) {
      return res.status(200).json({
        success: true,
        data: [],
        pagination: {
          total: 0,
          page,
          limit,
          totalPages: 0,
        },
      });
    }

    const filter = {
      isActive: true,
      isAdminHidden: { $ne: true },
      isDeleted: { $ne: true },
      categoryId: { $in: categoryCandidates },
      managerId: { $in: managerCandidates },
    };

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    if (search) {
      filter.name = { $regex: escapeRegex(search), $options: "i" };
    }

    const categoryParam =
      typeof req.query.category === "string" ? req.query.category.trim() : "";
    if (categoryParam) {
      const matchedCategory = activeCategories.find(
        (cat) =>
          String(cat._id) === categoryParam ||
          String(cat.slug || "").toLowerCase() === categoryParam.toLowerCase()
      );

      if (!matchedCategory) {
        return res.status(200).json({
          success: true,
          data: [],
          pagination: {
            total: 0,
            page,
            limit,
            totalPages: 0,
          },
        });
      }

      filter.categoryId = {
        $in: [String(matchedCategory._id), matchedCategory._id],
      };
    }

    const priceFilter = {};
    if (minPrice !== undefined) {
      priceFilter.$gte = minPrice;
    }
    if (maxPrice !== undefined) {
      priceFilter.$lte = maxPrice;
    }
    if (Object.keys(priceFilter).length > 0) {
      filter.pricePerPerson = priceFilter;
    }

    if (req.query.featured === "true") {
      filter.isFeatured = true;
    }

    let sortStage = { createdAt: -1, _id: -1 };
    if (req.query.sort === "price_asc") {
      sortStage = { pricePerPerson: 1, createdAt: -1, _id: -1 };
    } else if (req.query.sort === "price_desc") {
      sortStage = { pricePerPerson: -1, createdAt: -1, _id: -1 };
    }

    const packagesCollection = db.collection("packages");
    const [packagesList, total] = await Promise.all([
      packagesCollection
        .find(filter)
        .sort(sortStage)
        .skip(skip)
        .limit(limit)
        .toArray(),
      packagesCollection.countDocuments(filter),
    ]);

    const data = await enrichPackages(packagesList);

    res.status(200).json({
      success: true,
      data,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getPublicPackageById(req, res, next) {
  try {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid package ID",
      });
    }

    const db = getDB();
    const pkg = await db.collection("packages").findOne({
      _id: new ObjectId(id),
      isActive: true,
      isAdminHidden: { $ne: true },
      isDeleted: { $ne: true },
    });

    if (!pkg) {
      return res.status(404).json({
        success: false,
        message: "Catering package not found",
      });
    }

    const categoryIdStr = String(pkg.categoryId);
    const managerIdStr = String(pkg.managerId);

    const managerQuery = ObjectId.isValid(managerIdStr)
      ? { $or: [{ _id: new ObjectId(managerIdStr) }, { id: managerIdStr }] }
      : { $or: [{ _id: managerIdStr }, { id: managerIdStr }] };

    const [categoryDoc, managerDoc, reviewAgg] = await Promise.all([
      ObjectId.isValid(categoryIdStr)
        ? db.collection("categories").findOne({
            _id: new ObjectId(categoryIdStr),
            isActive: { $ne: false },
          })
        : null,
      db.collection("user").findOne({
        ...managerQuery,
        role: "manager",
        isActive: { $ne: false },
      }),
      db
        .collection("reviews")
        .aggregate([
          { $match: { packageId: { $in: [pkg._id, String(pkg._id)] } } },
          {
            $group: {
              _id: null,
              averageRating: { $avg: "$rating" },
              reviewCount: { $sum: 1 },
            },
          },
        ])
        .toArray(),
    ]);

    // Enforce consistent provider & category public eligibility
    if (!categoryDoc || !managerDoc) {
      return res.status(404).json({
        success: false,
        message: "Catering package is currently unavailable",
      });
    }

    const reviewRow = reviewAgg[0];
    const ratingSummary = {
      averageRating:
        reviewRow && typeof reviewRow.averageRating === "number"
          ? Math.round(reviewRow.averageRating * 10) / 10
          : 0,
      reviewCount: reviewRow ? reviewRow.reviewCount : 0,
    };

    const baseFormatted = formatPackage(
      pkg,
      categoryDoc,
      managerDoc,
      ratingSummary
    );

    // Expose only public business-facing caterer fields (omit personal email)
    const publicBusinessProfile = {
      id: String(managerDoc._id),
      name: managerDoc.name || "",
      businessName: managerDoc.businessName || "",
      businessDescription: managerDoc.businessDescription || "",
      businessImage: managerDoc.businessImage || "",
      ...(managerDoc.businessName
        ? {
            phone: managerDoc.phone || "",
            address: managerDoc.address || "",
          }
        : {}),
    };

    res.status(200).json({
      success: true,
      data: {
        ...baseFormatted,
        manager: publicBusinessProfile,
        ratingSummary,
      },
    });
  } catch (error) {
    next(error);
  }
}
