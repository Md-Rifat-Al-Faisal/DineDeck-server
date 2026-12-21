import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const ALLOWED_FOOD_CATEGORIES = [
  "Appetizer",
  "Main Course",
  "Dessert",
  "Beverage",
  "Other",
];

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function validateMenuItems(menuItems) {
  if (!Array.isArray(menuItems) || menuItems.length === 0) {
    return {
      valid: false,
      message: "At least one menu item is required in the package",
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
    if (!name) {
      return {
        valid: false,
        message: `Menu item #${i + 1} name is required`,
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
    const image = typeof item.image === "string" ? item.image.trim() : "";

    normalizedItems.push({
      name,
      description,
      foodCategory: item.foodCategory,
      image,
    });
  }

  return { valid: true, items: normalizedItems };
}

function formatPackage(doc, categoryDoc, managerDoc) {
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
    isDeleted: doc.isDeleted === true,
    createdAt: doc.createdAt || null,
    updatedAt: doc.updatedAt || null,
  };
}

async function enrichPackages(packagesList) {
  if (!packagesList.length) {
    return [];
  }

  const db = getDB();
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

  const [categories, managers] = await Promise.all([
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

  return packagesList.map((pkg) =>
    formatPackage(
      pkg,
      categoryMap[String(pkg.categoryId)] || null,
      managerMap[String(pkg.managerId)] || null
    )
  );
}

function parsePositivePrice(value) {
  if (typeof value === "boolean" || value === "" || value === null) {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function parseMinGuests(value) {
  if (typeof value === "boolean" || value === "" || value === null) {
    return null;
  }
  const num = Number(value);
  return Number.isInteger(num) && num >= 1 ? num : null;
}

export async function createPackage(req, res, next) {
  try {
    const db = getDB();
    const body = req.body || {};

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) {
      return res.status(400).json({
        success: false,
        message: "Package name is required",
      });
    }

    const description =
      typeof body.description === "string" ? body.description.trim() : "";
    if (!description) {
      return res.status(400).json({
        success: false,
        message: "Package description is required",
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
      isActive: true,
    });
    if (!category) {
      return res.status(400).json({
        success: false,
        message: "Selected catering category does not exist or is inactive",
      });
    }

    const image = typeof body.image === "string" ? body.image.trim() : "";
    if (!image) {
      return res.status(400).json({
        success: false,
        message: "Package image URL is required",
      });
    }

    const pricePerPerson = parsePositivePrice(body.pricePerPerson);
    if (pricePerPerson === null) {
      return res.status(400).json({
        success: false,
        message: "pricePerPerson must be a finite number greater than 0",
      });
    }

    const minGuests = parseMinGuests(body.minGuests);
    if (minGuests === null) {
      return res.status(400).json({
        success: false,
        message: "minGuests must be an integer of at least 1",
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
      typeof body.additionalInfo === "string" ? body.additionalInfo.trim() : "";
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
      .sort({ createdAt: -1 })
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

    if (req.query.isActive === "true") {
      filter.isActive = true;
    } else if (req.query.isActive === "false") {
      filter.isActive = false;
    }

    const packagesList = await getDB()
      .collection("packages")
      .find(filter)
      .sort({ createdAt: -1 })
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
      if (!name) {
        return res.status(400).json({
          success: false,
          message: "Package name cannot be empty",
        });
      }
      updates.name = name;
    }

    if (body.description !== undefined) {
      const description =
        typeof body.description === "string" ? body.description.trim() : "";
      if (!description) {
        return res.status(400).json({
          success: false,
          message: "Package description cannot be empty",
        });
      }
      updates.description = description;
    }

    if (body.image !== undefined) {
      const image = typeof body.image === "string" ? body.image.trim() : "";
      if (!image) {
        return res.status(400).json({
          success: false,
          message: "Package image URL cannot be empty",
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
      updates.additionalInfo = body.additionalInfo.trim();
    }

    if (body.pricePerPerson !== undefined) {
      const pricePerPerson = parsePositivePrice(body.pricePerPerson);
      if (pricePerPerson === null) {
        return res.status(400).json({
          success: false,
          message: "pricePerPerson must be a finite number greater than 0",
        });
      }
      updates.pricePerPerson = pricePerPerson;
    }

    if (body.minGuests !== undefined) {
      const minGuests = parseMinGuests(body.minGuests);
      if (minGuests === null) {
        return res.status(400).json({
          success: false,
          message: "minGuests must be an integer of at least 1",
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
        isActive: true,
      });
      if (!category) {
        return res.status(400).json({
          success: false,
          message: "Selected catering category does not exist or is inactive",
        });
      }
      updates.categoryId = String(category._id);
    }

    if (req.user.role === "admin" && body.isFeatured !== undefined) {
      if (typeof body.isFeatured !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isFeatured must be a boolean value",
        });
      }
      updates.isFeatured = body.isFeatured;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid package fields provided to update",
      });
    }

    const updated = await packagesCollection.findOneAndUpdate(
      { _id: existing._id },
      {
        $set: {
          ...updates,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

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

    const bookingCount = await db.collection("bookings").countDocuments({
      packageId: { $in: [existing._id, String(existing._id)] },
    });

    if (bookingCount > 0) {
      await packagesCollection.updateOne(
        { _id: existing._id },
        {
          $set: {
            isDeleted: true,
            isActive: false,
            updatedAt: new Date(),
          },
        }
      );

      return res.status(200).json({
        success: true,
        softDeleted: true,
        message: "Package archived to preserve existing booking history",
      });
    }

    await packagesCollection.deleteOne({ _id: existing._id });

    res.status(200).json({
      success: true,
      softDeleted: false,
      message: "Package deleted successfully",
    });
  } catch (error) {
    next(error);
  }
}

export async function listPublicPackages(req, res, next) {
  try {
    const db = getDB();
    const filter = {
      isActive: true,
      isDeleted: { $ne: true },
    };

    const parsedPage = Number.parseInt(req.query.page, 10);
    const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

    const parsedLimit = Number.parseInt(req.query.limit, 10);
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(parsedLimit, 50)
        : 9;
    const skip = (page - 1) * limit;

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    if (search) {
      filter.name = { $regex: escapeRegex(search), $options: "i" };
    }

    const categoryParam =
      typeof req.query.category === "string" ? req.query.category.trim() : "";
    if (categoryParam) {
      if (ObjectId.isValid(categoryParam)) {
        filter.categoryId = {
          $in: [categoryParam, new ObjectId(categoryParam)],
        };
      } else {
        const matchedCategory = await db
          .collection("categories")
          .findOne({ slug: categoryParam.toLowerCase(), isActive: true });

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
    }

    const priceFilter = {};
    if (req.query.minPrice !== undefined && req.query.minPrice !== "") {
      const minPrice = Number(req.query.minPrice);
      if (Number.isFinite(minPrice) && minPrice >= 0) {
        priceFilter.$gte = minPrice;
      }
    }
    if (req.query.maxPrice !== undefined && req.query.maxPrice !== "") {
      const maxPrice = Number(req.query.maxPrice);
      if (Number.isFinite(maxPrice) && maxPrice >= 0) {
        priceFilter.$lte = maxPrice;
      }
    }
    if (Object.keys(priceFilter).length > 0) {
      filter.pricePerPerson = priceFilter;
    }

    if (req.query.featured === "true") {
      filter.isFeatured = true;
    }

    let sortStage = { createdAt: -1 };
    if (req.query.sort === "price_asc") {
      sortStage = { pricePerPerson: 1, createdAt: -1 };
    } else if (req.query.sort === "price_desc") {
      sortStage = { pricePerPerson: -1, createdAt: -1 };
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
        ? db
            .collection("categories")
            .findOne({ _id: new ObjectId(categoryIdStr) })
        : null,
      db.collection("user").findOne(managerQuery),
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

    const baseFormatted = formatPackage(pkg, categoryDoc, managerDoc);
    const fullManagerInfo = managerDoc
      ? {
          id: String(managerDoc._id),
          name: managerDoc.name || "",
          email: managerDoc.email || "",
          phone: managerDoc.phone || "",
          address: managerDoc.address || "",
          businessName: managerDoc.businessName || "",
          businessDescription: managerDoc.businessDescription || "",
          businessImage: managerDoc.businessImage || "",
        }
      : null;

    const reviewRow = reviewAgg[0];
    const ratingSummary = {
      averageRating:
        reviewRow && typeof reviewRow.averageRating === "number"
          ? Math.round(reviewRow.averageRating * 10) / 10
          : 0,
      reviewCount: reviewRow ? reviewRow.reviewCount : 0,
    };

    res.status(200).json({
      success: true,
      data: {
        ...baseFormatted,
        manager: fullManagerInfo,
        ratingSummary,
      },
    });
  } catch (error) {
    next(error);
  }
}
