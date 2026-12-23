import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const STAGE_NOTIFICATION_META = {
  confirmed: {
    type: "booking_confirmed",
    title: "Booking Request Accepted",
    describe: (pkgName, note) =>
      `Your booking request for "${pkgName}" has been accepted by the caterer.${note ? ` Note: ${note}` : ""}`,
  },
  rejected: {
    type: "booking_rejected",
    title: "Booking Request Declined",
    describe: (pkgName, note) =>
      `Your booking request for "${pkgName}" could not be accepted.${note ? ` Reason: ${note}` : ""}`,
  },
  preparation: {
    type: "booking_preparation",
    title: "Kitchen Preparation Started",
    describe: (pkgName) =>
      `Preparation is now underway for your "${pkgName}" catering event.`,
  },
  in_progress: {
    type: "booking_in_progress",
    title: "Catering Service In Progress",
    describe: (pkgName) =>
      `On-site catering service for "${pkgName}" is currently in progress.`,
  },
  completed: {
    type: "booking_completed",
    title: "Event Completed — Payment Unlocked",
    describe: (pkgName) =>
      `Your "${pkgName}" catering service is marked completed. You can now complete SSLCommerz payment from your booking page.`,
  },
  cancelled: {
    type: "booking_cancelled",
    title: "Booking Cancelled",
    describe: (pkgName, note) =>
      `Your booking for "${pkgName}" was marked cancelled.${note ? ` Note: ${note}` : ""}`,
  },
};

export async function createNotification(
  {
    recipientId,
    bookingId = "",
    eventKey,
    type = "system",
    title,
    message,
    link = "",
    createdAt = new Date(),
  },
  options = {}
) {
  if (!recipientId || !title || !message) {
    return null;
  }

  const recipientStr = String(recipientId);
  const key =
    eventKey ||
    `${type}:${bookingId || "general"}:${new Date(createdAt).getTime()}`;

  const db = getDB();
  const updateOptions = {
    upsert: true,
    ...(options.session ? { session: options.session } : {}),
  };

  await db.collection("notifications").updateOne(
    { recipientId: recipientStr, eventKey: key },
    {
      $setOnInsert: {
        recipientId: recipientStr,
        bookingId: bookingId ? String(bookingId) : "",
        eventKey: key,
        type,
        title,
        message,
        link,
        readAt: null,
        createdAt: createdAt instanceof Date ? createdAt : new Date(createdAt),
      },
    },
    updateOptions
  );
}

async function syncDerivedNotificationsForUser(db, user) {
  if (!user?.id) return;

  const operations = [];

  if (user.role === "customer") {
    const [bookings, paidPayments] = await Promise.all([
      db
        .collection("bookings")
        .find({ customerId: user.id })
        .sort({ updatedAt: -1 })
        .limit(25)
        .toArray(),
      db
        .collection("payments")
        .find({ customerId: user.id, status: "paid" })
        .sort({ paidAt: -1, createdAt: -1 })
        .limit(15)
        .toArray(),
    ]);

    for (const booking of bookings) {
      const bookingId = String(booking._id);
      const pkgName = booking.packageNameSnapshot || "Catering Package";
      const history = Array.isArray(booking.statusHistory)
        ? booking.statusHistory
        : [];

      for (const entry of history) {
        if (!entry?.status || entry.status === "pending") {
          continue;
        }
        // Skip customer's own cancellation action when generating incoming alerts
        if (
          entry.status === "cancelled" &&
          String(entry.changedBy || "") === user.id
        ) {
          continue;
        }
        if (
          entry.status === "completed" &&
          typeof entry.note === "string" &&
          entry.note.includes("Payment verified")
        ) {
          continue;
        }

        const meta = STAGE_NOTIFICATION_META[entry.status];
        if (!meta) continue;

        const cleanNote =
          typeof entry.note === "string" &&
          !entry.note.startsWith("Booking request ") &&
          !entry.note.startsWith("Event status updated")
            ? entry.note
            : "";
        const eventKey = `booking_stage:${bookingId}:${entry.status}`;
        const ts = entry.timestamp ? new Date(entry.timestamp) : booking.updatedAt || new Date();

        operations.push({
          updateOne: {
            filter: { recipientId: user.id, eventKey },
            update: {
              $setOnInsert: {
                recipientId: user.id,
                bookingId,
                eventKey,
                type: meta.type,
                title: meta.title,
                message: meta.describe(pkgName, cleanNote),
                link: `/dashboard/customer/bookings/${bookingId}`,
                readAt: null,
                createdAt: Number.isNaN(ts.getTime()) ? new Date() : ts,
              },
            },
            upsert: true,
          },
        });
      }
    }

    for (const payment of paidPayments) {
      const tranId = payment.transactionId || String(payment._id);
      const bookingId = String(payment.bookingId || "");
      const eventKey = `payment_paid:${tranId}`;
      const ts = payment.paidAt
        ? new Date(payment.paidAt)
        : payment.updatedAt || new Date();
      const amountFormatted = Number(payment.amount || 0).toLocaleString();

      operations.push({
        updateOne: {
          filter: { recipientId: user.id, eventKey },
          update: {
            $setOnInsert: {
              recipientId: user.id,
              bookingId,
              eventKey,
              type: "payment_verified",
              title: "SSLCommerz Payment Verified",
              message: `Your payment of ৳${amountFormatted} BDT (Ref: ${tranId}) has been verified. You can now submit a verified review.`,
              link: bookingId
                ? `/dashboard/customer/bookings/${bookingId}`
                : "/dashboard/customer/payments",
              readAt: null,
              createdAt: Number.isNaN(ts.getTime()) ? new Date() : ts,
            },
          },
          upsert: true,
        },
      });
    }
  } else if (user.role === "manager") {
    const [pendingBookings, paidPayments] = await Promise.all([
      db
        .collection("bookings")
        .find({ managerId: user.id, status: "pending" })
        .sort({ createdAt: -1 })
        .limit(15)
        .toArray(),
      db
        .collection("payments")
        .find({ managerId: user.id, status: "paid" })
        .sort({ paidAt: -1, createdAt: -1 })
        .limit(15)
        .toArray(),
    ]);

    for (const booking of pendingBookings) {
      const bookingId = String(booking._id);
      const pkgName = booking.packageNameSnapshot || "Catering Package";
      const eventKey = `manager_booking_request:${bookingId}`;
      const ts = booking.createdAt ? new Date(booking.createdAt) : new Date();

      operations.push({
        updateOne: {
          filter: { recipientId: user.id, eventKey },
          update: {
            $setOnInsert: {
              recipientId: user.id,
              bookingId,
              eventKey,
              type: "new_booking_request",
              title: "New Catering Booking Request",
              message: `New request for "${pkgName}" (${booking.guestCount} guests, ৳${Number(booking.totalAmount || 0).toLocaleString()}).`,
              link: "/dashboard/manager/requests",
              readAt: null,
              createdAt: Number.isNaN(ts.getTime()) ? new Date() : ts,
            },
          },
          upsert: true,
        },
      });
    }

    for (const payment of paidPayments) {
      const tranId = payment.transactionId || String(payment._id);
      const bookingId = String(payment.bookingId || "");
      const eventKey = `manager_payment_paid:${tranId}`;
      const ts = payment.paidAt
        ? new Date(payment.paidAt)
        : payment.updatedAt || new Date();

      operations.push({
        updateOne: {
          filter: { recipientId: user.id, eventKey },
          update: {
            $setOnInsert: {
              recipientId: user.id,
              bookingId,
              eventKey,
              type: "manager_payment_received",
              title: "Customer Payment Settled",
              message: `Verified settlement of ৳${Number(payment.amount || 0).toLocaleString()} BDT received (Ref: ${tranId}).`,
              link: "/dashboard/manager/payments",
              readAt: null,
              createdAt: Number.isNaN(ts.getTime()) ? new Date() : ts,
            },
          },
          upsert: true,
        },
      });
    }
  }

  if (operations.length > 0) {
    await db
      .collection("notifications")
      .bulkWrite(operations, { ordered: false });
  }
}

function formatNotification(doc) {
  return {
    id: String(doc._id),
    bookingId: doc.bookingId || "",
    type: doc.type || "system",
    title: doc.title || "Notification",
    message: doc.message || "",
    link: doc.link || "",
    isRead: Boolean(doc.readAt),
    readAt: doc.readAt || null,
    createdAt: doc.createdAt || null,
  };
}

export async function listMyNotifications(req, res, next) {
  try {
    const db = getDB();
    await syncDerivedNotificationsForUser(db, req.user);

    const notificationsCol = db.collection("notifications");
    const [rows, unreadCount] = await Promise.all([
      notificationsCol
        .find({ recipientId: req.user.id })
        .sort({ createdAt: -1 })
        .limit(25)
        .toArray(),
      notificationsCol.countDocuments({
        recipientId: req.user.id,
        readAt: null,
      }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        items: rows.map(formatNotification),
        unreadCount,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function markNotificationRead(req, res, next) {
  try {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid notification ID",
      });
    }

    const now = new Date();
    const updated = await getDB()
      .collection("notifications")
      .findOneAndUpdate(
        { _id: new ObjectId(id), recipientId: req.user.id },
        { $set: { readAt: now } },
        { returnDocument: "after" }
      );

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    res.status(200).json({
      success: true,
      data: formatNotification(updated),
    });
  } catch (error) {
    next(error);
  }
}

export async function markAllNotificationsRead(req, res, next) {
  try {
    const now = new Date();
    await getDB()
      .collection("notifications")
      .updateMany(
        { recipientId: req.user.id, readAt: null },
        { $set: { readAt: now } }
      );

    res.status(200).json({
      success: true,
      message: "All notifications marked as read",
    });
  } catch (error) {
    next(error);
  }
}
