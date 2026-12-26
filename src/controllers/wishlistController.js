import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

function buildManagerLookupQuery(managerId) {
  return ObjectId.isValid(managerId)
    ? { $or: [{ _id: new ObjectId(managerId) }, { id: managerId }] }
    : { $or: [{ _id: managerId }, { id: managerId }] };
}

export async function getMyWishlist(req, res, next) {
  try {
    const db = getDB();
    const customerId = String(req.user.id);

    const wishlistRows = await db
      .collection("wishlists")
      .find({ customerId })
      .sort({ createdAt: -1, _id: -1 })
      .toArray();

    if (!wishlistRows.length) {
      return res.status(200).json({
        success: true,
        count: 0,
        packageIds: [],
        data: [],
      });
    }

    const orderedPackageIds = [];
    const savedAtMap = {};
    const seen = new Set();

    for (const row of wishlistRows) {
      const pid = String(row.packageId || "").trim();
      if (ObjectId.isValid(pid) && !seen.has(pid)) {
        seen.add(pid);
        orderedPackageIds.push(pid);
        savedAtMap[pid] = row.createdAt || null;
      }
    }

    if (!orderedPackageIds.length) {
      return res.status(200).json({
        success: true,
        count: 0,
        packageIds: [],
        data: [],
      });
    }

    const packageObjectIds = orderedPackageIds.map((id) => new ObjectId(id));
    const packagesList = await db
      .collection("packages")
      .find({
        _id: { $in: packageObjectIds },
        isActive: true,
        isAdminHidden: { $ne: true },
        isDeleted: { $ne: true },
      })
      .toArray();

    if (!packagesList.length) {
      return res.status(200).json({
        success: true,
        count: 0,
        packageIds: [],
        data: [],
      });
    }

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
            .find({
              _id: { $in: categoryObjectIds },
              isActive: { $ne: false },
            })
            .toArray()
        : [],
      uniqueManagerIds.length
        ? db
            .collection("user")
            .find({
              role: "manager",
              isActive: { $ne: false },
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

    const packageMap = {};
    for (const pkg of packagesList) {
      packageMap[String(pkg._id)] = pkg;
    }

    const items = [];
    for (const pid of orderedPackageIds) {
      const pkg = packageMap[pid];
      if (!pkg) continue;

      const categoryDoc = categoryMap[String(pkg.categoryId)];
      const managerDoc = managerMap[String(pkg.managerId)];
      if (!categoryDoc || !managerDoc) continue;

      const ratingSummary = ratingMap[pid] || {
        averageRating: 0,
        reviewCount: 0,
      };

      items.push({
        id: pid,
        packageId: pid,
        managerId: String(pkg.managerId),
        categoryId: String(pkg.categoryId),
        categoryName: categoryDoc.name || "",
        category: {
          id: String(categoryDoc._id),
          name: categoryDoc.name || "",
          slug: categoryDoc.slug || "",
        },
        manager: {
          id: String(managerDoc._id),
          name: managerDoc.name || "",
          businessName: managerDoc.businessName || "",
          businessImage: managerDoc.businessImage || "",
        },
        name: pkg.name || "",
        description: pkg.description || "",
        image: pkg.image || "",
        pricePerPerson: pkg.pricePerPerson,
        minGuests: pkg.minGuests,
        menuItems: Array.isArray(pkg.menuItems) ? pkg.menuItems : [],
        additionalInfo: pkg.additionalInfo || "",
        isFeatured: pkg.isFeatured === true,
        isActive: true,
        ratingSummary,
        savedAt: savedAtMap[pid] || null,
        createdAt: pkg.createdAt || null,
        updatedAt: pkg.updatedAt || null,
      });
    }

    const packageIds = items.map((item) => item.id);

    res.status(200).json({
      success: true,
      count: items.length,
      packageIds,
      data: items,
    });
  } catch (error) {
    next(error);
  }
}

export async function toggleWishlistPackage(req, res, next) {
  try {
    const rawPackageId =
      typeof req.params.packageId === "string"
        ? req.params.packageId.trim()
        : "";

    if (!ObjectId.isValid(rawPackageId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid package ID",
      });
    }

    const db = getDB();
    const customerId = String(req.user.id);
    const packageObjectId = new ObjectId(rawPackageId);
    const packageId = String(packageObjectId);
    const wishlistsCollection = db.collection("wishlists");

    const existing = await wishlistsCollection.findOneAndDelete({
      customerId,
      packageId,
    });

    if (existing) {
      return res.status(200).json({
        success: true,
        saved: false,
        data: {
          saved: false,
          packageId,
        },
      });
    }

    const pkg = await db.collection("packages").findOne({
      _id: packageObjectId,
      isActive: true,
      isAdminHidden: { $ne: true },
      isDeleted: { $ne: true },
    });

    if (!pkg) {
      return res.status(404).json({
        success: false,
        message: "Catering package not found or inactive",
      });
    }

    const categoryIdStr = String(pkg.categoryId);
    const managerIdStr = String(pkg.managerId);

    const [categoryDoc, managerDoc] = await Promise.all([
      ObjectId.isValid(categoryIdStr)
        ? db.collection("categories").findOne({
            _id: new ObjectId(categoryIdStr),
            isActive: { $ne: false },
          })
        : null,
      db.collection("user").findOne({
        ...buildManagerLookupQuery(managerIdStr),
        role: "manager",
        isActive: { $ne: false },
      }),
    ]);

    if (!categoryDoc || !managerDoc) {
      return res.status(404).json({
        success: false,
        message: "Catering package is currently unavailable",
      });
    }

    try {
      await wishlistsCollection.insertOne({
        customerId,
        packageId,
        createdAt: new Date(),
      });
    } catch (err) {
      if (err?.code !== 11000) {
        throw err;
      }
    }

    return res.status(200).json({
      success: true,
      saved: true,
      data: {
        saved: true,
        packageId,
      },
    });
  } catch (error) {
    next(error);
  }
}
