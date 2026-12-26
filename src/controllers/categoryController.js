import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

function slugify(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

function buildCategoryIdQuery(idOrSlug) {
  return ObjectId.isValid(idOrSlug)
    ? { $or: [{ _id: new ObjectId(idOrSlug) }, { slug: idOrSlug }] }
    : { slug: idOrSlug };
}

function formatCategory(doc, packageCount) {
  return {
    id: String(doc._id),
    name: doc.name || "",
    slug: doc.slug || "",
    description: doc.description || "",
    image: doc.image || "",
    isActive: doc.isActive !== false,
    ...(packageCount !== undefined ? { packageCount } : {}),
    createdAt: doc.createdAt || null,
    updatedAt: doc.updatedAt || null,
  };
}

export async function listPublicCategories(req, res, next) {
  try {
    const categories = await getDB()
      .collection("categories")
      .find({ isActive: { $ne: false } })
      .sort({ name: 1 })
      .toArray();

    res.status(200).json({
      success: true,
      count: categories.length,
      data: categories.map((c) => formatCategory(c)),
    });
  } catch (error) {
    next(error);
  }
}

export async function listAdminCategories(req, res, next) {
  try {
    const db = getDB();
    const categories = await db
      .collection("categories")
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    const counts = await db
      .collection("packages")
      .aggregate([
        { $match: { isDeleted: { $ne: true } } },
        { $group: { _id: { $toString: "$categoryId" }, total: { $sum: 1 } } },
      ])
      .toArray();

    const countMap = {};
    for (const row of counts) {
      countMap[row._id] = row.total;
    }

    const data = categories.map((c) =>
      formatCategory(c, countMap[String(c._id)] || 0)
    );

    res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    next(error);
  }
}

export async function getCategoryById(req, res, next) {
  try {
    const category = await getDB()
      .collection("categories")
      .findOne({
        ...buildCategoryIdQuery(req.params.id),
        isActive: { $ne: false },
      });

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    res.status(200).json({
      success: true,
      data: formatCategory(category),
    });
  } catch (error) {
    next(error);
  }
}

export async function createCategory(req, res, next) {
  try {
    const body = req.body || {};
    const name = typeof body.name === "string" ? body.name.trim() : "";

    if (!name || name.length > 80) {
      return res.status(400).json({
        success: false,
        message: "Category name is required (max 80 characters)",
      });
    }

    const slug = slugify(name);
    if (!slug) {
      return res.status(400).json({
        success: false,
        message: "Category name must contain letters or numbers",
      });
    }

    const description =
      typeof body.description === "string"
        ? body.description.trim().slice(0, 500)
        : "";
    const image = typeof body.image === "string" ? body.image.trim() : "";
    if (image) {
      try {
        const parsed = new URL(image);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          throw new Error("Invalid scheme");
        }
      } catch {
        return res.status(400).json({
          success: false,
          message: "Category image must be a valid http(s) URL",
        });
      }
    }
    const isActive = typeof body.isActive === "boolean" ? body.isActive : true;

    const collection = getDB().collection("categories");
    const duplicate = await collection.findOne({ slug });

    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: "A catering category with this name already exists",
      });
    }

    const now = new Date();
    const newCategory = {
      name,
      slug,
      description,
      image,
      isActive,
      createdAt: now,
      updatedAt: now,
    };

    const result = await collection.insertOne(newCategory);

    res.status(201).json({
      success: true,
      message: "Category created successfully",
      data: formatCategory({ ...newCategory, _id: result.insertedId }),
    });
  } catch (error) {
    next(error);
  }
}

export async function updateCategory(req, res, next) {
  try {
    const collection = getDB().collection("categories");
    const target = await collection.findOne(
      buildCategoryIdQuery(req.params.id)
    );

    if (!target) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    const body = req.body || {};
    const updates = {};

    if (typeof body.name === "string") {
      const name = body.name.trim();

      if (!name || name.length > 80) {
        return res.status(400).json({
          success: false,
          message: "Category name is required (max 80 characters)",
        });
      }

      const slug = slugify(name);
      if (!slug) {
        return res.status(400).json({
          success: false,
          message: "Category name must contain letters or numbers",
        });
      }

      const duplicate = await collection.findOne({
        slug,
        _id: { $ne: target._id },
      });

      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: "A catering category with this name already exists",
        });
      }

      updates.name = name;
      updates.slug = slug;
    }

    if (typeof body.description === "string") {
      const trimmedDescription = body.description.trim();
      if (trimmedDescription.length > 500) {
        return res.status(400).json({
          success: false,
          message: "Category description must not exceed 500 characters",
        });
      }
      updates.description = trimmedDescription;
    }

    if (typeof body.image === "string") {
      const trimmedImage = body.image.trim();
      if (trimmedImage) {
        try {
          const parsed = new URL(trimmedImage);
          if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
            throw new Error("Invalid scheme");
          }
        } catch {
          return res.status(400).json({
            success: false,
            message: "Category image must be a valid http(s) URL",
          });
        }
      }
      updates.image = trimmedImage;
    }

    if (typeof body.isActive === "boolean") {
      updates.isActive = body.isActive;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid category fields provided to update",
      });
    }

    const updated = await collection.findOneAndUpdate(
      { _id: target._id },
      { $set: { ...updates, updatedAt: new Date() } },
      { returnDocument: "after" }
    );

    res.status(200).json({
      success: true,
      message: "Category updated successfully",
      data: formatCategory(updated),
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteCategory(req, res, next) {
  try {
    const db = getDB();
    const target = await db
      .collection("categories")
      .findOne(buildCategoryIdQuery(req.params.id));

    if (!target) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    const usedByPackages = await db.collection("packages").countDocuments({
      isDeleted: { $ne: true },
      categoryId: { $in: [target._id, String(target._id)] },
    });

    if (usedByPackages > 0) {
      return res.status(409).json({
        success: false,
        message:
          "Cannot delete category while active packages use it. Deactivate it instead.",
      });
    }

    await db.collection("categories").deleteOne({ _id: target._id });

    res.status(200).json({
      success: true,
      message: "Category deleted successfully",
    });
  } catch (error) {
    next(error);
  }
}
