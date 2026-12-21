import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const NEXT_EVENT_STATUS = {
  confirmed: "preparation",
  preparation: "in_progress",
  in_progress: "completed",
};

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildUserLookupQuery(userId) {
  return ObjectId.isValid(userId)
    ? { $or: [{ _id: new ObjectId(userId) }, { id: userId }] }
    : { $or: [{ _id: userId }, { id: userId }] };
}

function parseGuestCount(value) {
  if (typeof value === "boolean" || value === "" || value === null) {
    return null;
  }
  const num = Number(value);
  return Number.isInteger(num) && num >= 1 ? num : null;
}

export function formatBooking(doc, extras = {}) {
  return {
    id: String(doc._id),
    customerId: String(doc.customerId),
    managerId: String(doc.managerId),
    packageId: String(doc.packageId),
    packageNameSnapshot: doc.packageNameSnapshot || "",
    packageImageSnapshot: doc.packageImageSnapshot || "",
    categoryNameSnapshot: doc.categoryNameSnapshot || "",
    pricePerPersonSnapshot: doc.pricePerPersonSnapshot,
    menuItemsSnapshot: Array.isArray(doc.menuItemsSnapshot)
      ? doc.menuItemsSnapshot
      : [],
    eventType: doc.eventType || "",
    eventDate: doc.eventDate || null,
    location: doc.location || "",
    guestCount: doc.guestCount,
    specialInstructions: doc.specialInstructions || "",
    totalAmount: doc.totalAmount,
    status: doc.status || "pending",
    paymentStatus: doc.paymentStatus || "unpaid",
    statusHistory: Array.isArray(doc.statusHistory) ? doc.statusHistory : [],
    completedAt: doc.completedAt || null,
    createdAt: doc.createdAt || null,
    updatedAt: doc.updatedAt || null,
    ...extras,
  };
}

export async function enrichBookings(list) {
  if (!list.length) {
    return [];
  }

  const db = getDB();
  const uniqueUserIds = [
    ...new Set(
      list
        .flatMap((b) => [String(b.customerId), String(b.managerId)])
        .filter(Boolean)
    ),
  ];

  const userObjectIds = uniqueUserIds
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));

  const users = uniqueUserIds.length
    ? await db
        .collection("user")
        .find({
          $or: [
            ...(userObjectIds.length ? [{ _id: { $in: userObjectIds } }] : []),
            { _id: { $in: uniqueUserIds } },
            { id: { $in: uniqueUserIds } },
          ],
        })
        .toArray()
    : [];

  const userMap = {};
  for (const u of users) {
    userMap[String(u._id)] = u;
    if (u.id) {
      userMap[String(u.id)] = u;
    }
  }

  return list.map((b) => {
    const cust = userMap[String(b.customerId)];
    const mgr = userMap[String(b.managerId)];

    return formatBooking(b, {
      customer: cust
        ? {
            id: String(cust._id),
            name: cust.name || "",
            email: cust.email || "",
            phone: cust.phone || "",
          }
        : null,
      manager: mgr
        ? {
            id: String(mgr._id),
            name: mgr.name || "",
            email: mgr.email || "",
            phone: mgr.phone || "",
            businessName: mgr.businessName || "",
          }
        : null,
    });
  });
}

export async function createBooking(req, res, next) {
  try {
    const db = getDB();
    const body = req.body || {};

    const packageId =
      typeof body.packageId === "string" ? body.packageId.trim() : "";
    if (!ObjectId.isValid(packageId)) {
      return res.status(400).json({
        success: false,
        message: "A valid packageId is required",
      });
    }

    const eventType =
      typeof body.eventType === "string" ? body.eventType.trim() : "";
    if (!eventType) {
      return res.status(400).json({
        success: false,
        message: "Event type is required",
      });
    }

    const location =
      typeof body.location === "string" ? body.location.trim() : "";
    if (!location) {
      return res.status(400).json({
        success: false,
        message: "Event location is required",
      });
    }

    const guestCount = parseGuestCount(body.guestCount);
    if (guestCount === null) {
      return res.status(400).json({
        success: false,
        message: "guestCount must be an integer of at least 1",
      });
    }

    if (!body.eventDate) {
      return res.status(400).json({
        success: false,
        message: "Event date is required",
      });
    }
    const eventDate = new Date(body.eventDate);
    if (
      Number.isNaN(eventDate.getTime()) ||
      eventDate.getTime() <= Date.now()
    ) {
      return res.status(400).json({
        success: false,
        message: "Event date must be a valid future date",
      });
    }

    const specialInstructions =
      typeof body.specialInstructions === "string"
        ? body.specialInstructions.trim()
        : "";

    const pkg = await db.collection("packages").findOne({
      _id: new ObjectId(packageId),
      isActive: true,
      isDeleted: { $ne: true },
    });

    if (!pkg) {
      return res.status(404).json({
        success: false,
        message: "Catering package not found or inactive",
      });
    }

    const managerDoc = await db
      .collection("user")
      .findOne(buildUserLookupQuery(String(pkg.managerId)));

    if (!managerDoc || managerDoc.isActive === false) {
      return res.status(400).json({
        success: false,
        message: "This catering manager account is currently unavailable",
      });
    }

    if (guestCount < pkg.minGuests) {
      return res.status(400).json({
        success: false,
        message: `This package requires at least ${pkg.minGuests} guests`,
      });
    }

    const categoryIdStr = String(pkg.categoryId);
    const categoryDoc = ObjectId.isValid(categoryIdStr)
      ? await db
          .collection("categories")
          .findOne({ _id: new ObjectId(categoryIdStr) })
      : null;
    const categoryNameSnapshot = categoryDoc?.name || "";

    // Server-side authoritative pricing & immutable snapshots
    const totalAmount = pkg.pricePerPerson * guestCount;
    const now = new Date();

    const newBooking = {
      customerId: req.user.id,
      managerId: String(pkg.managerId),
      packageId: String(pkg._id),
      packageNameSnapshot: pkg.name || "",
      packageImageSnapshot: pkg.image || "",
      categoryNameSnapshot,
      pricePerPersonSnapshot: pkg.pricePerPerson,
      menuItemsSnapshot: Array.isArray(pkg.menuItems)
        ? pkg.menuItems.map((item) => ({ ...item }))
        : [],
      eventType,
      eventDate,
      location,
      guestCount,
      specialInstructions,
      totalAmount,
      status: "pending",
      paymentStatus: "unpaid",
      completedAt: null,
      statusHistory: [
        {
          status: "pending",
          changedBy: req.user.id,
          note: "Booking request submitted",
          timestamp: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    const result = await db.collection("bookings").insertOne(newBooking);
    const [enriched] = await enrichBookings([
      { ...newBooking, _id: result.insertedId },
    ]);

    res.status(201).json({
      success: true,
      message: "Booking request submitted successfully",
      data: enriched,
    });
  } catch (error) {
    next(error);
  }
}

export async function listMyBookings(req, res, next) {
  try {
    const filter = { customerId: req.user.id };

    const status =
      typeof req.query.status === "string" ? req.query.status.trim() : "";
    if (status) {
      filter.status = status;
    }

    const paymentStatus =
      typeof req.query.paymentStatus === "string"
        ? req.query.paymentStatus.trim()
        : "";
    if (paymentStatus) {
      filter.paymentStatus = paymentStatus;
    }

    const rows = await getDB()
      .collection("bookings")
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    const data = await enrichBookings(rows);

    res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    next(error);
  }
}

export async function getBookingById(req, res, next) {
  try {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const db = getDB();
    const booking = await db
      .collection("bookings")
      .findOne({ _id: new ObjectId(id) });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    if (
      req.user.role === "customer" &&
      String(booking.customerId) !== req.user.id
    ) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: you can only view your own bookings",
      });
    }

    if (
      req.user.role === "manager" &&
      String(booking.managerId) !== req.user.id
    ) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: you can only view bookings for your packages",
      });
    }

    const [enrichedList, paymentDoc] = await Promise.all([
      enrichBookings([booking]),
      db
        .collection("payments")
        .findOne(
          { bookingId: { $in: [String(booking._id), booking._id] } },
          { sort: { createdAt: -1 } }
        ),
    ]);

    const payment = paymentDoc
      ? {
          id: String(paymentDoc._id),
          bookingId: String(paymentDoc.bookingId),
          transactionId: paymentDoc.transactionId || "",
          amount: paymentDoc.amount,
          currency: paymentDoc.currency || "BDT",
          paymentMethod: paymentDoc.paymentMethod || "",
          status: paymentDoc.status || "",
          paidAt: paymentDoc.paidAt || null,
          createdAt: paymentDoc.createdAt || null,
        }
      : null;

    res.status(200).json({
      success: true,
      data: {
        ...enrichedList[0],
        payment,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function cancelMyBooking(req, res, next) {
  try {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const bookingsCollection = getDB().collection("bookings");
    const booking = await bookingsCollection.findOne({
      _id: new ObjectId(id),
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    if (String(booking.customerId) !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: you can only cancel your own bookings",
      });
    }

    if (booking.status !== "pending") {
      return res.status(400).json({
        success: false,
        message: "Only pending booking requests can be cancelled",
      });
    }

    const reason =
      typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    const now = new Date();

    const updated = await bookingsCollection.findOneAndUpdate(
      { _id: booking._id, status: "pending" },
      {
        $set: {
          status: "cancelled",
          updatedAt: now,
        },
        $push: {
          statusHistory: {
            status: "cancelled",
            changedBy: req.user.id,
            note: reason || "Cancelled by customer",
            timestamp: now,
          },
        },
      },
      { returnDocument: "after" }
    );

    if (!updated) {
      return res.status(400).json({
        success: false,
        message: "Only pending booking requests can be cancelled",
      });
    }

    const [enriched] = await enrichBookings([updated]);

    res.status(200).json({
      success: true,
      message: "Booking cancelled successfully",
      data: enriched,
    });
  } catch (error) {
    next(error);
  }
}

export async function listManagerBookings(req, res, next) {
  try {
    const filter = { managerId: req.user.id };

    if (req.query.view === "events") {
      filter.status = {
        $in: ["confirmed", "preparation", "in_progress", "completed"],
      };
    } else if (req.query.view === "requests") {
      filter.status = { $in: ["pending", "rejected", "cancelled"] };
    }

    const status =
      typeof req.query.status === "string" ? req.query.status.trim() : "";
    if (status) {
      filter.status = status;
    }

    const paymentStatus =
      typeof req.query.paymentStatus === "string"
        ? req.query.paymentStatus.trim()
        : "";
    if (paymentStatus) {
      filter.paymentStatus = paymentStatus;
    }

    const rows = await getDB()
      .collection("bookings")
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    const data = await enrichBookings(rows);

    res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    next(error);
  }
}

export async function respondToBookingRequest(req, res, next) {
  try {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const bookingsCollection = getDB().collection("bookings");
    const booking = await bookingsCollection.findOne({
      _id: new ObjectId(id),
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    if (String(booking.managerId) !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: you can only respond to bookings for your packages",
      });
    }

    if (booking.status !== "pending") {
      return res.status(400).json({
        success: false,
        message: "Only pending booking requests can be accepted or rejected",
      });
    }

    const action = req.body?.action;
    if (action !== "accept" && action !== "reject") {
      return res.status(400).json({
        success: false,
        message: 'Action must be either "accept" or "reject"',
      });
    }

    const nextStatus = action === "accept" ? "confirmed" : "rejected";
    const note =
      typeof req.body?.note === "string" ? req.body.note.trim() : "";
    const defaultNote =
      action === "accept"
        ? "Booking request accepted by manager"
        : "Booking request rejected by manager";
    const now = new Date();

    const updated = await bookingsCollection.findOneAndUpdate(
      { _id: booking._id, status: "pending" },
      {
        $set: {
          status: nextStatus,
          updatedAt: now,
        },
        $push: {
          statusHistory: {
            status: nextStatus,
            changedBy: req.user.id,
            note: note || defaultNote,
            timestamp: now,
          },
        },
      },
      { returnDocument: "after" }
    );

    if (!updated) {
      return res.status(400).json({
        success: false,
        message: "Only pending booking requests can be accepted or rejected",
      });
    }

    const [enriched] = await enrichBookings([updated]);

    res.status(200).json({
      success: true,
      message: `Booking request ${nextStatus} successfully`,
      data: enriched,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateEventStatus(req, res, next) {
  try {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const bookingsCollection = getDB().collection("bookings");
    const booking = await bookingsCollection.findOne({
      _id: new ObjectId(id),
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    if (String(booking.managerId) !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: you can only update events for your packages",
      });
    }

    const status =
      typeof req.body?.status === "string" ? req.body.status.trim() : "";
    const expectedNext = NEXT_EVENT_STATUS[booking.status];

    if (!expectedNext || status !== expectedNext) {
      return res.status(400).json({
        success: false,
        message: expectedNext
          ? `Invalid status transition: from "${booking.status}" next status must be "${expectedNext}"`
          : `Invalid status transition from "${booking.status}"`,
      });
    }

    const note =
      typeof req.body?.note === "string" ? req.body.note.trim() : "";
    const now = new Date();

    const setFields = {
      status,
      updatedAt: now,
    };
    if (status === "completed") {
      setFields.completedAt = now;
    }

    const updated = await bookingsCollection.findOneAndUpdate(
      { _id: booking._id, status: booking.status },
      {
        $set: setFields,
        $push: {
          statusHistory: {
            status,
            changedBy: req.user.id,
            note: note || `Event status updated to ${status}`,
            timestamp: now,
          },
        },
      },
      { returnDocument: "after" }
    );

    if (!updated) {
      return res.status(400).json({
        success: false,
        message: "Invalid status transition",
      });
    }

    const [enriched] = await enrichBookings([updated]);

    res.status(200).json({
      success: true,
      message: `Event status updated to ${status}`,
      data: enriched,
    });
  } catch (error) {
    next(error);
  }
}

export async function listAdminBookings(req, res, next) {
  try {
    const db = getDB();
    const filter = {};

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    if (search) {
      const matchedUsers = await db
        .collection("user")
        .find({ name: { $regex: escapeRegex(search), $options: "i" } })
        .toArray();

      if (matchedUsers.length === 0) {
        return res.status(200).json({
          success: true,
          count: 0,
          data: [],
        });
      }

      const matchedUserIds = [
        ...new Set(
          matchedUsers
            .flatMap((u) => [String(u._id), u.id])
            .filter(Boolean)
        ),
      ];
      filter.customerId = { $in: matchedUserIds };
    }

    const managerId =
      typeof req.query.managerId === "string" ? req.query.managerId.trim() : "";
    if (managerId) {
      filter.managerId = managerId;
    }

    const status =
      typeof req.query.status === "string" ? req.query.status.trim() : "";
    if (status) {
      filter.status = status;
    }

    const paymentStatus =
      typeof req.query.paymentStatus === "string"
        ? req.query.paymentStatus.trim()
        : "";
    if (paymentStatus) {
      filter.paymentStatus = paymentStatus;
    }

    const eventDateParam =
      typeof req.query.eventDate === "string" ? req.query.eventDate.trim() : "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(eventDateParam)) {
      const dayStart = new Date(`${eventDateParam}T00:00:00.000Z`);
      const dayEnd = new Date(`${eventDateParam}T23:59:59.999Z`);
      if (!Number.isNaN(dayStart.getTime())) {
        filter.eventDate = { $gte: dayStart, $lte: dayEnd };
      }
    } else {
      const dateRange = {};
      if (typeof req.query.dateFrom === "string" && req.query.dateFrom.trim()) {
        const from = new Date(req.query.dateFrom.trim());
        if (!Number.isNaN(from.getTime())) {
          dateRange.$gte = from;
        }
      }
      if (typeof req.query.dateTo === "string" && req.query.dateTo.trim()) {
        const to = new Date(req.query.dateTo.trim());
        if (!Number.isNaN(to.getTime())) {
          dateRange.$lte = to;
        }
      }
      if (Object.keys(dateRange).length > 0) {
        filter.eventDate = dateRange;
      }
    }

    const rows = await db
      .collection("bookings")
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    const data = await enrichBookings(rows);

    res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    next(error);
  }
}

export async function moderateBookingByAdmin(req, res, next) {
  try {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const bookingsCollection = getDB().collection("bookings");
    const booking = await bookingsCollection.findOne({
      _id: new ObjectId(id),
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    const action = req.body?.action;
    const note =
      typeof req.body?.note === "string" ? req.body.note.trim() : "";
    const now = new Date();

    if (action === "cancel") {
      if (booking.paymentStatus === "paid") {
        return res.status(400).json({
          success: false,
          message: "Cannot cancel a booking that has already been paid",
        });
      }

      if (booking.status === "cancelled") {
        return res.status(400).json({
          success: false,
          message: "Booking is already cancelled",
        });
      }

      const updated = await bookingsCollection.findOneAndUpdate(
        { _id: booking._id },
        {
          $set: {
            status: "cancelled",
            updatedAt: now,
          },
          $push: {
            statusHistory: {
              status: "cancelled",
              changedBy: req.user.id,
              note: note || "Cancelled by admin moderation",
              timestamp: now,
            },
          },
        },
        { returnDocument: "after" }
      );

      const [enriched] = await enrichBookings([updated]);
      return res.status(200).json({
        success: true,
        message: "Booking cancelled by admin",
        data: enriched,
      });
    }

    if (action === "note") {
      if (!note) {
        return res.status(400).json({
          success: false,
          message: "A moderation note is required",
        });
      }

      const updated = await bookingsCollection.findOneAndUpdate(
        { _id: booking._id },
        {
          $set: { updatedAt: now },
          $push: {
            statusHistory: {
              status: booking.status,
              changedBy: req.user.id,
              note: `[Admin Note] ${note}`,
              timestamp: now,
            },
          },
        },
        { returnDocument: "after" }
      );

      const [enriched] = await enrichBookings([updated]);
      return res.status(200).json({
        success: true,
        message: "Admin moderation note added",
        data: enriched,
      });
    }

    return res.status(400).json({
      success: false,
      message: 'Action must be either "cancel" or "note"',
    });
  } catch (error) {
    next(error);
  }
}
