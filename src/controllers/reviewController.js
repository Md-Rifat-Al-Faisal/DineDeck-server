import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

let indexReady = false;

async function ensureReviewIndex() {
  if (indexReady) return;
  await getDB()
    .collection("reviews")
    .createIndex({ bookingId: 1 }, { unique: true });
  indexReady = true;
}

function formatReview(doc, customerDoc) {
  return {
    id: String(doc._id),
    bookingId: String(doc.bookingId),
    packageId: String(doc.packageId),
    managerId: String(doc.managerId),
    customerId: String(doc.customerId),
    packageNameSnapshot: doc.packageNameSnapshot || "",
    rating: doc.rating,
    comment: doc.comment,
    customer: customerDoc
      ? {
          id: String(customerDoc._id),
          name: customerDoc.name || "",
          image: customerDoc.image || "",
        }
      : null,
    createdAt: doc.createdAt || null,
  };
}

async function enrichReviews(list) {
  if (!list.length) {
    return [];
  }

  const db = getDB();
  const uniqueCustomerIds = [
    ...new Set(list.map((r) => String(r.customerId)).filter(Boolean)),
  ];
  const customerObjectIds = uniqueCustomerIds
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));

  const customers = uniqueCustomerIds.length
    ? await db
        .collection("user")
        .find({
          $or: [
            ...(customerObjectIds.length
              ? [{ _id: { $in: customerObjectIds } }]
              : []),
            { _id: { $in: uniqueCustomerIds } },
            { id: { $in: uniqueCustomerIds } },
          ],
        })
        .toArray()
    : [];

  const customerMap = {};
  for (const u of customers) {
    customerMap[String(u._id)] = u;
    if (u.id) {
      customerMap[String(u.id)] = u;
    }
  }

  return list.map((doc) =>
    formatReview(doc, customerMap[String(doc.customerId)] || null)
  );
}

async function getRatingSummary(matchFilter) {
  const rows = await getDB()
    .collection("reviews")
    .aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: null,
          averageRating: { $avg: "$rating" },
          reviewCount: { $sum: 1 },
        },
      },
    ])
    .toArray();

  const row = rows[0];
  return {
    averageRating:
      row && typeof row.averageRating === "number"
        ? Math.round(row.averageRating * 10) / 10
        : 0,
    reviewCount: row ? row.reviewCount : 0,
  };
}

export async function createReview(req, res, next) {
  try {
    const db = getDB();
    const body = req.body || {};

    const bookingId =
      typeof body.bookingId === "string" ? body.bookingId.trim() : "";
    if (!ObjectId.isValid(bookingId)) {
      return res.status(400).json({
        success: false,
        message: "A valid bookingId is required",
      });
    }

    const rawRating = body.rating;
    const rating =
      typeof rawRating === "boolean" || rawRating === "" || rawRating === null
        ? NaN
        : Number(rawRating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({
        success: false,
        message: "Rating must be an integer between 1 and 5",
      });
    }

    const comment =
      typeof body.comment === "string" ? body.comment.trim() : "";
    if (comment.length < 3 || comment.length > 1000) {
      return res.status(400).json({
        success: false,
        message: "Comment must be between 3 and 1000 characters",
      });
    }

    const booking = await db
      .collection("bookings")
      .findOne({ _id: new ObjectId(bookingId) });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    // Verified Review Guard 1: Booking ownership
    if (String(booking.customerId) !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: you can only review your own bookings",
      });
    }

    // Verified Review Guard 2: Catering event must be completed
    if (booking.status !== "completed") {
      return res.status(400).json({
        success: false,
        message: "You can only review a completed catering event",
      });
    }

    // Verified Review Guard 3: Payment must be completed
    if (booking.paymentStatus !== "paid") {
      return res.status(400).json({
        success: false,
        message: "You can only review a booking after payment is completed",
      });
    }

    const normalizedBookingId = String(booking._id);
    const reviewsCollection = db.collection("reviews");

    // Verified Review Guard 4: One review per booking
    const existingReview = await reviewsCollection.findOne({
      bookingId: normalizedBookingId,
    });
    if (existingReview) {
      return res.status(409).json({
        success: false,
        message: "You have already reviewed this booking",
      });
    }

    await ensureReviewIndex();

    const now = new Date();
    const newReview = {
      bookingId: normalizedBookingId,
      packageId: String(booking.packageId),
      managerId: String(booking.managerId),
      customerId: req.user.id,
      packageNameSnapshot: booking.packageNameSnapshot || "",
      rating,
      comment,
      createdAt: now,
      updatedAt: now,
    };

    let result;
    try {
      result = await reviewsCollection.insertOne(newReview);
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({
          success: false,
          message: "You have already reviewed this booking",
        });
      }
      throw error;
    }

    const [enrichedReview] = await enrichReviews([
      { ...newReview, _id: result.insertedId },
    ]);

    res.status(201).json({
      success: true,
      message: "Review submitted successfully",
      data: enrichedReview,
    });
  } catch (error) {
    next(error);
  }
}

export async function listPackageReviews(req, res, next) {
  try {
    const { packageId } = req.params;
    if (!ObjectId.isValid(packageId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid package ID",
      });
    }

    const filter = { packageId };
    const [rows, ratingSummary] = await Promise.all([
      getDB()
        .collection("reviews")
        .find(filter)
        .sort({ createdAt: -1 })
        .toArray(),
      getRatingSummary(filter),
    ]);

    const data = await enrichReviews(rows);

    res.status(200).json({
      success: true,
      ratingSummary,
      count: data.length,
      data,
    });
  } catch (error) {
    next(error);
  }
}

export async function listMyReviews(req, res, next) {
  try {
    const rows = await getDB()
      .collection("reviews")
      .find({ customerId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    const data = await enrichReviews(rows);

    res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    next(error);
  }
}

export async function listManagerReviews(req, res, next) {
  try {
    const filter = { managerId: req.user.id };
    const [rows, ratingSummary] = await Promise.all([
      getDB()
        .collection("reviews")
        .find(filter)
        .sort({ createdAt: -1 })
        .toArray(),
      getRatingSummary(filter),
    ]);

    const data = await enrichReviews(rows);

    res.status(200).json({
      success: true,
      ratingSummary,
      count: data.length,
      data,
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteReviewByAdmin(req, res, next) {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid review ID",
      });
    }

    const result = await getDB()
      .collection("reviews")
      .deleteOne({ _id: new ObjectId(id) });

    if (result.deletedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Review not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Review deleted successfully",
    });
  } catch (error) {
    next(error);
  }
}
