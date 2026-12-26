import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { createNotification } from "./notificationController.js";
import {
  sendEmail,
  buildCustomerBookingCreatedEmail,
  buildManagerNewBookingEmail,
  buildBookingDecisionEmail,
} from "../utils/sendEmail.js";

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
  if (
    typeof value !== "number" &&
    (typeof value !== "string" || !/^\d+$/.test(value.trim()))
  ) {
    return null;
  }
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 1 && num <= 50000 ? num : null;
}

function toDhakaDateString(dateValue) {
  const dateObj = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(dateObj.getTime())) {
    return "";
  }
  const dhakaMs = dateObj.getTime() + 6 * 60 * 60 * 1000;
  return new Date(dhakaMs).toISOString().slice(0, 10);
}

function getDhakaTodayString() {
  return toDhakaDateString(new Date());
}

export function parseStrictFutureEventDate(rawValue) {
  if (typeof rawValue !== "string") {
    return null;
  }
  const trimmed = rawValue.trim();
  const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!ymdMatch) {
    return null;
  }

  const year = Number(ymdMatch[1]);
  const month = Number(ymdMatch[2]);
  const day = Number(ymdMatch[3]);
  const utcCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    utcCheck.getUTCFullYear() !== year ||
    utcCheck.getUTCMonth() + 1 !== month ||
    utcCheck.getUTCDate() !== day
  ) {
    return null;
  }

  const ymdStr = `${ymdMatch[1]}-${ymdMatch[2]}-${ymdMatch[3]}`;
  if (ymdStr <= getDhakaTodayString()) {
    return null;
  }

  return new Date(`${ymdStr}T12:00:00+06:00`);
}

function isEquivalentBookingPayload(
  existingBooking,
  { packageId, eventDate, guestCount }
) {
  if (!existingBooking) {
    return false;
  }
  return (
    String(existingBooking.packageId) === String(packageId) &&
    Number(existingBooking.guestCount) === Number(guestCount) &&
    toDhakaDateString(existingBooking.eventDate) ===
      toDhakaDateString(eventDate)
  );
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
    if (!eventType || eventType.length > 80) {
      return res.status(400).json({
        success: false,
        message: "Event type is required (max 80 characters)",
      });
    }

    const location =
      typeof body.location === "string" ? body.location.trim() : "";
    if (!location || location.length > 300) {
      return res.status(400).json({
        success: false,
        message: "Event location is required (max 300 characters)",
      });
    }

    const guestCount = parseGuestCount(body.guestCount);
    if (guestCount === null) {
      return res.status(400).json({
        success: false,
        message: "guestCount must be a whole number between 1 and 50000",
      });
    }

    if (typeof body.eventDate !== "string" || !body.eventDate.trim()) {
      return res.status(400).json({
        success: false,
        message: "Event date is required",
      });
    }
    const eventDate = parseStrictFutureEventDate(body.eventDate);
    if (!eventDate) {
      return res.status(400).json({
        success: false,
        message:
          "Event date must be a valid future calendar date (YYYY-MM-DD in Asia/Dhaka)",
      });
    }

    const specialInstructions =
      typeof body.specialInstructions === "string"
        ? body.specialInstructions.trim().slice(0, 1500)
        : "";

    const rawIdempotencyKey =
      req.headers["idempotency-key"] || body.idempotencyKey;
    const idempotencyKey =
      typeof rawIdempotencyKey === "string" &&
      rawIdempotencyKey.trim().length >= 8 &&
      rawIdempotencyKey.trim().length <= 128
        ? rawIdempotencyKey.trim()
        : "";

    if (idempotencyKey) {
      const existingIdempotent = await db.collection("bookings").findOne({
        customerId: req.user.id,
        idempotencyKey,
      });
      if (existingIdempotent) {
        if (
          !isEquivalentBookingPayload(existingIdempotent, {
            packageId,
            eventDate,
            guestCount,
          })
        ) {
          return res.status(409).json({
            success: false,
            message:
              "Idempotency key has already been used for a different booking payload",
          });
        }
        const [enrichedExisting] = await enrichBookings([existingIdempotent]);
        return res.status(200).json({
          success: true,
          message: "Booking request already recorded",
          data: enrichedExisting,
        });
      }
    }

    const pkg = await db.collection("packages").findOne({
      _id: new ObjectId(packageId),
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

    const managerDoc = await db
      .collection("user")
      .findOne(buildUserLookupQuery(String(pkg.managerId)));

    if (
      !managerDoc ||
      managerDoc.isActive === false ||
      managerDoc.role !== "manager"
    ) {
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
      ? await db.collection("categories").findOne({
          _id: new ObjectId(categoryIdStr),
          isActive: { $ne: false },
        })
      : null;

    if (!categoryDoc) {
      return res.status(400).json({
        success: false,
        message: "This package category is currently inactive",
      });
    }
    const categoryNameSnapshot = categoryDoc.name || "";

    const pricePerPersonMinor = Math.round(Number(pkg.pricePerPerson) * 100);
    const totalAmount = Number(
      ((pricePerPersonMinor * guestCount) / 100).toFixed(2)
    );
    const now = new Date();

    const newBooking = {
      customerId: req.user.id,
      managerId: String(pkg.managerId),
      packageId: String(pkg._id),
      ...(idempotencyKey ? { idempotencyKey } : {}),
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

    let result;
    try {
      result = await db.collection("bookings").insertOne(newBooking);
    } catch (err) {
      if (err?.code === 11000 && idempotencyKey) {
        const existingIdempotent = await db.collection("bookings").findOne({
          customerId: req.user.id,
          idempotencyKey,
        });
        if (existingIdempotent) {
          if (
            !isEquivalentBookingPayload(existingIdempotent, {
              packageId,
              eventDate,
              guestCount,
            })
          ) {
            return res.status(409).json({
              success: false,
              message:
                "Idempotency key has already been used for a different booking payload",
            });
          }
          const [enrichedExisting] = await enrichBookings([existingIdempotent]);
          return res.status(200).json({
            success: true,
            message: "Booking request already recorded",
            data: enrichedExisting,
          });
        }
      }
      throw err;
    }
    const createdBookingId = String(result.insertedId);

    await Promise.all([
      createNotification({
        recipientId: String(pkg.managerId),
        bookingId: createdBookingId,
        eventKey: `manager_booking_request:${createdBookingId}`,
        type: "new_booking_request",
        title: "New Catering Booking Request",
        message: `New request for "${pkg.name}" (${guestCount} guests, ৳${Number(totalAmount).toLocaleString()}).`,
        link: "/dashboard/manager/requests",
        createdAt: now,
      }).catch(() => {}),
      createNotification({
        recipientId: req.user.id,
        bookingId: createdBookingId,
        eventKey: `customer_booking_submitted:${createdBookingId}`,
        type: "booking_submitted",
        title: "Fixed-Price Booking Request Submitted",
        message: `Your request for "${pkg.name}" (${guestCount} guests, fixed total ৳${Number(totalAmount).toLocaleString()}) is awaiting manager confirmation.`,
        link: `/dashboard/customer/bookings/${createdBookingId}`,
        createdAt: now,
      }).catch(() => {}),
    ]);

    const [enriched] = await enrichBookings([
      { ...newBooking, _id: result.insertedId },
    ]);

    const customerEmail = enriched?.customer?.email || req.user.email || "";
    const customerName = enriched?.customer?.name || req.user.name || "";
    const managerEmail = enriched?.manager?.email || managerDoc?.email || "";
    const managerName =
      enriched?.manager?.businessName ||
      enriched?.manager?.name ||
      managerDoc?.businessName ||
      managerDoc?.name ||
      "";

    if (customerEmail) {
      void sendEmail({
        to: customerEmail,
        ...buildCustomerBookingCreatedEmail({
          customerName,
          bookingId: createdBookingId,
          packageName: pkg.name || "",
          eventDate,
          guestCount,
          totalAmount,
        }),
      });
    }

    if (managerEmail) {
      void sendEmail({
        to: managerEmail,
        ...buildManagerNewBookingEmail({
          managerName,
          customerName,
          bookingId: createdBookingId,
          packageName: pkg.name || "",
          eventDate,
          guestCount,
          totalAmount,
        }),
      });
    }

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

    const [enrichedList, paymentDocs] = await Promise.all([
      enrichBookings([booking]),
      db
        .collection("payments")
        .find({ bookingId: { $in: [String(booking._id), booking._id] } })
        .sort({ createdAt: -1 })
        .toArray(),
    ]);

    const paymentDoc =
      paymentDocs.find((p) => p.status === "paid") ||
      paymentDocs.find((p) => p.status === "refunded") ||
      paymentDocs[0] ||
      null;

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
          refundedAt: paymentDoc.refundedAt || null,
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
      { _id: booking._id, customerId: req.user.id, status: "pending" },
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
      { _id: booking._id, managerId: req.user.id, status: "pending" },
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

    const pkgLabel = updated.packageNameSnapshot || "Catering Package";
    await createNotification({
      recipientId: String(updated.customerId),
      bookingId: String(updated._id),
      eventKey: `booking_stage:${String(updated._id)}:${nextStatus}`,
      type: nextStatus === "confirmed" ? "booking_confirmed" : "booking_rejected",
      title:
        nextStatus === "confirmed"
          ? "Booking Request Accepted"
          : "Booking Request Declined",
      message:
        nextStatus === "confirmed"
          ? `Your booking request for "${pkgLabel}" has been accepted by the caterer.${note ? ` Note: ${note}` : ""}`
          : `Your booking request for "${pkgLabel}" could not be accepted.${note ? ` Reason: ${note}` : ""}`,
      link: `/dashboard/customer/bookings/${String(updated._id)}`,
      createdAt: now,
    }).catch(() => {});

    const [enriched] = await enrichBookings([updated]);

    if (enriched?.customer?.email) {
      void sendEmail({
        to: enriched.customer.email,
        ...buildBookingDecisionEmail({
          customerName: enriched.customer.name || "",
          bookingId: String(updated._id),
          packageName: pkgLabel,
          eventDate: updated.eventDate,
          guestCount: updated.guestCount,
          totalAmount: updated.totalAmount,
          status: nextStatus,
          note,
        }),
      });
    }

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
      { _id: booking._id, managerId: req.user.id, status: booking.status },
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

    const stageTitles = {
      preparation: "Kitchen Preparation Started",
      in_progress: "Catering Service In Progress",
      completed: "Event Completed — Payment Unlocked",
    };
    const pkgTitle = updated.packageNameSnapshot || "Catering Package";
    await createNotification({
      recipientId: String(updated.customerId),
      bookingId: String(updated._id),
      eventKey: `booking_stage:${String(updated._id)}:${status}`,
      type: `booking_${status}`,
      title: stageTitles[status] || "Event Status Updated",
      message:
        status === "completed"
          ? `Your "${pkgTitle}" catering service is completed! Complete SSLCommerz checkout (৳${Number(updated.totalAmount || 0).toLocaleString()}) from your booking details page.`
          : `Your "${pkgTitle}" event has moved to ${status.replace("_", " ")}.${note ? ` Note: ${note}` : ""}`,
      link: `/dashboard/customer/bookings/${String(updated._id)}`,
      createdAt: now,
    }).catch(() => {});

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
      if (
        booking.paymentStatus === "paid" ||
        booking.paymentStatus === "refunded"
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Cannot cancel a booking that has already been paid or refunded",
        });
      }

      if (booking.status === "cancelled") {
        return res.status(400).json({
          success: false,
          message: "Booking is already cancelled",
        });
      }

      const blockingPayment = await getDB()
        .collection("payments")
        .findOne({
          bookingId: String(booking._id),
          $or: [
            { status: { $in: ["paid", "refunded"] } },
            { status: "pending", expiresAt: { $gt: now } },
          ],
        });

      if (blockingPayment) {
        return res.status(409).json({
          success: false,
          message:
            blockingPayment.status === "pending"
              ? "Cannot cancel this booking while a live SSLCommerz checkout session is active"
              : "Cannot cancel a booking with a settled payment record",
        });
      }

      const updated = await bookingsCollection.findOneAndUpdate(
        {
          _id: booking._id,
          status: { $ne: "cancelled" },
          paymentStatus: { $nin: ["paid", "refunded"] },
          $or: [
            { activeCheckoutTranId: { $exists: false } },
            { activeCheckoutTranId: null },
            { activeCheckoutTranId: "" },
            { activeCheckoutExpiresAt: { $lte: now } },
          ],
        },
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

      if (!updated) {
        return res.status(409).json({
          success: false,
          message:
            "Booking state changed or a payment checkout became active; please refresh and try again",
        });
      }

      const [enriched] = await enrichBookings([updated]);
      await createNotification({
        recipientId: String(updated.customerId),
        bookingId: String(updated._id),
        eventKey: `booking_stage:${String(updated._id)}:cancelled`,
        type: "booking_cancelled",
        title: "Booking Cancelled by Admin",
        message: `Your booking for "${updated.packageNameSnapshot || "Catering Package"}" was cancelled by platform administration.${note ? ` Note: ${note}` : ""}`,
        link: `/dashboard/customer/bookings/${String(updated._id)}`,
        createdAt: now,
      }).catch(() => {});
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
