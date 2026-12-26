import crypto from "node:crypto";
import { ObjectId } from "mongodb";
import SSLCommerzPayment from "sslcommerz-lts";
import { env } from "../config/env.js";
import { getDB, getClient } from "../config/db.js";
import { enrichBookings } from "./bookingController.js";
import { createNotification } from "./notificationController.js";
import {
  sendEmail,
  buildCustomerPaymentReceiptEmail,
  buildManagerPaymentSettledEmail,
} from "../utils/sendEmail.js";

const CHECKOUT_TTL_MS = 20 * 60 * 1000;
const STALE_INIT_GRACE_MS = 60 * 1000;

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildUserLookupQuery(userId) {
  return ObjectId.isValid(userId)
    ? { $or: [{ _id: new ObjectId(userId) }, { id: userId }] }
    : { $or: [{ _id: userId }, { id: userId }] };
}

export function toMinorUnits(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) {
    return null;
  }
  return Math.round(num * 100);
}

export function isVerifiedGatewayPayload(validated, payment, expectedTranId) {
  if (!validated || !payment || !expectedTranId) {
    return false;
  }

  const gatewayStatus = String(validated.status || "").toUpperCase();
  if (gatewayStatus !== "VALID" && gatewayStatus !== "VALIDATED") {
    return false;
  }

  if (String(validated.tran_id || "").trim() !== expectedTranId) {
    return false;
  }

  const expectedCurrency = String(payment.currency || "BDT").toUpperCase();
  const validatedCurrency = String(validated.currency || "").toUpperCase();
  const validatedCurrencyType = String(
    validated.currency_type || ""
  ).toUpperCase();

  const expectedMinor =
    typeof payment.amountMinor === "number"
      ? payment.amountMinor
      : toMinorUnits(payment.amount);

  if (!expectedMinor || expectedMinor <= 0) {
    return false;
  }

  let actualMinor = null;
  if (validatedCurrency === expectedCurrency) {
    actualMinor = toMinorUnits(validated.amount);
  } else if (
    validatedCurrencyType === expectedCurrency &&
    validated.currency_amount !== undefined
  ) {
    actualMinor = toMinorUnits(validated.currency_amount);
  } else {
    return false;
  }

  if (actualMinor !== expectedMinor) {
    return false;
  }

  if (
    validated.risk_level !== undefined &&
    validated.risk_level !== null &&
    String(validated.risk_level) !== "" &&
    String(validated.risk_level) !== "0"
  ) {
    return false;
  }

  return true;
}

export function getSslCommerz() {
  if (!env.sslcommerzStoreId || !env.sslcommerzStorePassword) {
    const error = new Error(
      "SSLCommerz payment gateway credentials are not configured"
    );
    error.statusCode = 503;
    throw error;
  }

  return new SSLCommerzPayment(
    env.sslcommerzStoreId,
    env.sslcommerzStorePassword,
    env.sslcommerzIsLive
  );
}

export function generateTransactionId() {
  return (
    "DD-" +
    Date.now() +
    "-" +
    crypto.randomBytes(6).toString("hex").toUpperCase()
  );
}

export function formatPayment(doc, extras = {}) {
  return {
    id: String(doc._id),
    bookingId: String(doc.bookingId),
    customerId: String(doc.customerId),
    managerId: String(doc.managerId),
    transactionId: doc.transactionId || "",
    amount: doc.amount,
    currency: doc.currency || "BDT",
    paymentMethod: doc.paymentMethod || "sslcommerz",
    status: doc.status || "pending",
    bankTranId: doc.bankTranId || "",
    cardType: doc.cardType || "",
    paidAt: doc.paidAt || null,
    refundedAt: doc.refundedAt || null,
    createdAt: doc.createdAt || null,
    updatedAt: doc.updatedAt || null,
    ...extras,
  };
}

async function enrichPayments(list) {
  if (!list.length) {
    return [];
  }

  const db = getDB();

  const uniqueBookingIds = [
    ...new Set(list.map((p) => String(p.bookingId)).filter(Boolean)),
  ];
  const bookingObjectIds = uniqueBookingIds
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));

  const uniqueUserIds = [
    ...new Set(
      list
        .flatMap((p) => [String(p.customerId), String(p.managerId)])
        .filter(Boolean)
    ),
  ];
  const userObjectIds = uniqueUserIds
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));

  const [bookings, users] = await Promise.all([
    bookingObjectIds.length
      ? db
          .collection("bookings")
          .find({ _id: { $in: bookingObjectIds } })
          .toArray()
      : [],
    uniqueUserIds.length
      ? db
          .collection("user")
          .find({
            $or: [
              ...(userObjectIds.length ? [{ _id: { $in: userObjectIds } }] : []),
              { _id: { $in: uniqueUserIds } },
              { id: { $in: uniqueUserIds } },
            ],
          })
          .toArray()
      : [],
  ]);

  const bookingMap = {};
  for (const b of bookings) {
    bookingMap[String(b._id)] = b;
  }

  const userMap = {};
  for (const u of users) {
    userMap[String(u._id)] = u;
    if (u.id) {
      userMap[String(u.id)] = u;
    }
  }

  return list.map((p) => {
    const booking = bookingMap[String(p.bookingId)];
    const cust = userMap[String(p.customerId)];
    const mgr = userMap[String(p.managerId)];

    return formatPayment(p, {
      packageNameSnapshot: booking?.packageNameSnapshot || "",
      packageImageSnapshot: booking?.packageImageSnapshot || "",
      categoryNameSnapshot: booking?.categoryNameSnapshot || "",
      eventType: booking?.eventType || "",
      eventDate: booking?.eventDate || null,
      location: booking?.location || "",
      guestCount: booking?.guestCount ?? null,
      bookingStatus: booking?.status || null,
      bookingPaymentStatus: booking?.paymentStatus || null,
      booking: booking
        ? {
            id: String(booking._id),
            packageNameSnapshot: booking.packageNameSnapshot || "",
            packageImageSnapshot: booking.packageImageSnapshot || "",
            categoryNameSnapshot: booking.categoryNameSnapshot || "",
            eventType: booking.eventType || "",
            eventDate: booking.eventDate || null,
            location: booking.location || "",
            guestCount: booking.guestCount,
            totalAmount: booking.totalAmount,
            status: booking.status || "pending",
            paymentStatus: booking.paymentStatus || "unpaid",
          }
        : null,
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

function computePaymentSummary(allPayments, awaitingBookings) {
  const paidPayments = allPayments.filter((p) => p.status === "paid");
  const refundedPayments = allPayments.filter((p) => p.status === "refunded");
  const totalRevenueReceived = paidPayments.reduce(
    (sum, p) => sum + (Number(p.amount) || 0),
    0
  );
  const refundedAmount = refundedPayments.reduce(
    (sum, p) => sum + (Number(p.amount) || 0),
    0
  );
  const pendingAmount = awaitingBookings.reduce(
    (sum, b) => sum + (Number(b.totalAmount) || 0),
    0
  );

  return {
    totalRevenueReceived,
    refundedAmount,
    pendingAmount,
    successfulTransactions: paidPayments.length,
    refundedTransactions: refundedPayments.length,
    awaitingPaymentCount: awaitingBookings.length,
  };
}

export async function markPaymentPaidAtomic({
  transactionId,
  valId = "",
  bankTranId = "",
  cardType = "",
}) {
  const db = getDB();
  const session = getClient().startSession();
  let updatedPayment = null;
  let newlySettled = false;
  let settledBooking = null;

  try {
    await session.withTransaction(async () => {
      const paymentsCollection = db.collection("payments");
      const bookingsCollection = db.collection("bookings");

      const payment = await paymentsCollection.findOne(
        { transactionId },
        { session }
      );

      if (!payment) {
        const error = new Error("Payment transaction not found");
        error.statusCode = 404;
        throw error;
      }

      if (payment.status === "paid") {
        updatedPayment = payment;
        return;
      }

      if (payment.status === "refunded") {
        const error = new Error(
          "Refunded payment transactions cannot be marked paid"
        );
        error.statusCode = 409;
        throw error;
      }

      if (!ObjectId.isValid(String(payment.bookingId))) {
        const error = new Error("Invalid booking reference on payment");
        error.statusCode = 400;
        throw error;
      }

      const bookingObjectId = new ObjectId(String(payment.bookingId));
      const booking = await bookingsCollection.findOne(
        { _id: bookingObjectId },
        { session }
      );

      if (!booking) {
        const error = new Error("Associated booking record no longer exists");
        error.statusCode = 409;
        throw error;
      }

      if (booking.status !== "completed") {
        const error = new Error(
          `Booking status is "${booking.status}" and cannot be settled`
        );
        error.statusCode = 409;
        throw error;
      }

      if (String(booking.customerId) !== String(payment.customerId)) {
        const error = new Error(
          "Booking customer ownership mismatch during payment verification"
        );
        error.statusCode = 409;
        throw error;
      }

      if (toMinorUnits(booking.totalAmount) !== toMinorUnits(payment.amount)) {
        const error = new Error(
          "Booking authoritative total does not match payment transaction amount"
        );
        error.statusCode = 409;
        throw error;
      }

      if (booking.paymentStatus === "refunded") {
        const error = new Error(
          "Booking payment has been refunded and cannot be re-settled"
        );
        error.statusCode = 409;
        throw error;
      }

      const duplicatePaid = await paymentsCollection.findOne(
        {
          bookingId: String(payment.bookingId),
          status: { $in: ["paid", "refunded"] },
          _id: { $ne: payment._id },
        },
        { session }
      );

      if (duplicatePaid) {
        const error = new Error(
          "A settled payment already exists for this booking"
        );
        error.statusCode = 409;
        throw error;
      }

      const now = new Date();

      updatedPayment = await paymentsCollection.findOneAndUpdate(
        {
          _id: payment._id,
          status: { $nin: ["paid", "refunded"] },
        },
        {
          $set: {
            status: "paid",
            valId,
            bankTranId,
            cardType,
            paidAt: now,
            updatedAt: now,
          },
        },
        { session, returnDocument: "after" }
      );

      if (!updatedPayment) {
        const error = new Error("Unable to transition payment state");
        error.statusCode = 409;
        throw error;
      }

      const bookingUpdate = await bookingsCollection.updateOne(
        {
          _id: bookingObjectId,
          status: "completed",
          paymentStatus: { $nin: ["paid", "refunded"] },
        },
        {
          $set: {
            paymentStatus: "paid",
            activeCheckoutTranId: null,
            activeCheckoutExpiresAt: null,
            updatedAt: now,
          },
          $push: {
            statusHistory: {
              status: "completed",
              changedBy: payment.customerId,
              note: "Payment verified via SSLCommerz",
              timestamp: now,
            },
          },
        },
        { session }
      );

      if (bookingUpdate.matchedCount !== 1) {
        const error = new Error(
          "Booking settlement state changed concurrently; transaction rolled back"
        );
        error.statusCode = 409;
        throw error;
      }

      newlySettled = true;
      settledBooking = booking;
    });

    if (updatedPayment?.status === "paid") {
      const paidTs = updatedPayment.paidAt || new Date();
      const tranRef = updatedPayment.transactionId || transactionId;
      const bId = String(updatedPayment.bookingId || "");
      const amtText = Number(updatedPayment.amount || 0).toLocaleString();

      const [, , customerDoc, managerDoc] = await Promise.all([
        createNotification({
          recipientId: String(updatedPayment.customerId),
          bookingId: bId,
          eventKey: `payment_paid:${tranRef}`,
          type: "payment_verified",
          title: "SSLCommerz Payment Verified",
          message: `Your payment of ৳${amtText} BDT (Ref: ${tranRef}) has been verified. You can now submit a verified review.`,
          link: bId
            ? `/dashboard/customer/bookings/${bId}`
            : "/dashboard/customer/payments",
          createdAt: paidTs,
        }).catch(() => {}),
        createNotification({
          recipientId: String(updatedPayment.managerId),
          bookingId: bId,
          eventKey: `manager_payment_paid:${tranRef}`,
          type: "manager_payment_received",
          title: "Customer Payment Settled",
          message: `Verified settlement of ৳${amtText} BDT received (Ref: ${tranRef}).`,
          link: "/dashboard/manager/payments",
          createdAt: paidTs,
        }).catch(() => {}),
        newlySettled
          ? db
              .collection("user")
              .findOne(buildUserLookupQuery(String(updatedPayment.customerId)))
              .catch(() => null)
          : Promise.resolve(null),
        newlySettled
          ? db
              .collection("user")
              .findOne(buildUserLookupQuery(String(updatedPayment.managerId)))
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      if (newlySettled) {
        const pkgName =
          settledBooking?.packageNameSnapshot || "Catering Service";
        const customerName = customerDoc?.name || "";
        const managerName =
          managerDoc?.businessName || managerDoc?.name || "";

        if (customerDoc?.email) {
          void sendEmail({
            to: customerDoc.email,
            ...buildCustomerPaymentReceiptEmail({
              customerName,
              bookingId: bId,
              transactionId: tranRef,
              amount: updatedPayment.amount,
              packageName: pkgName,
            }),
          });
        }

        if (managerDoc?.email) {
          void sendEmail({
            to: managerDoc.email,
            ...buildManagerPaymentSettledEmail({
              managerName,
              customerName,
              transactionId: tranRef,
              amount: updatedPayment.amount,
              packageName: pkgName,
            }),
          });
        }
      }
    }

    return updatedPayment;
  } finally {
    await session.endSession();
  }
}

const GATEWAY_PENDING_STATUSES = new Set([
  "PENDING",
  "PROCESSING",
  "IN_PROGRESS",
  "ON_HOLD",
  "INITIATED",
]);

const GATEWAY_FAILED_STATUSES = new Set([
  "FAILED",
  "CANCELLED",
  "CANCELED",
  "EXPIRED",
  "UNATTEMPTED",
  "INVALID_TRANSACTION",
]);

export async function reconcilePendingAttemptWithGateway(sslcz, pendingPayment) {
  if (!sslcz || !pendingPayment?.transactionId) {
    return { outcome: "unknown", settled: false };
  }

  const expectedTranId = String(pendingPayment.transactionId).trim();

  async function queryBySessionFallback() {
    if (
      typeof sslcz.transactionQueryBySessionId !== "function" ||
      !pendingPayment?.sessionKey
    ) {
      return { outcome: "unknown", settled: false };
    }

    try {
      const sessionRes = await sslcz.transactionQueryBySessionId({
        sessionkey: String(pendingPayment.sessionKey).trim(),
      });

      if (
        !sessionRes ||
        typeof sessionRes !== "object" ||
        sessionRes instanceof Error ||
        Array.isArray(sessionRes)
      ) {
        return { outcome: "unknown", settled: false };
      }

      const sessionStatus = String(sessionRes.status || "").trim().toUpperCase();

      if (sessionStatus === "VALID" || sessionStatus === "VALIDATED") {
        if (!isVerifiedGatewayPayload(sessionRes, pendingPayment, expectedTranId)) {
          return { outcome: "unknown", settled: false };
        }

        await markPaymentPaidAtomic({
          transactionId: expectedTranId,
          valId: sessionRes.val_id || "",
          bankTranId: sessionRes.bank_tran_id || "",
          cardType: sessionRes.card_type || "",
        });
        return { outcome: "paid", settled: true };
      }

      if (GATEWAY_PENDING_STATUSES.has(sessionStatus)) {
        return { outcome: "pending", settled: false };
      }

      if (GATEWAY_FAILED_STATUSES.has(sessionStatus)) {
        return { outcome: "failed", settled: false };
      }

      return { outcome: "unknown", settled: false };
    } catch {
      return { outcome: "unknown", settled: false };
    }
  }

  if (typeof sslcz.transactionQueryByTransactionId !== "function") {
    return queryBySessionFallback();
  }

  try {
    const queryResult = await sslcz.transactionQueryByTransactionId({
      tran_id: expectedTranId,
    });

    if (
      !queryResult ||
      typeof queryResult !== "object" ||
      queryResult instanceof Error ||
      Array.isArray(queryResult) ||
      queryResult.success === false
    ) {
      return queryBySessionFallback();
    }

    if (
      queryResult.APIConnect !== undefined &&
      String(queryResult.APIConnect).toUpperCase() !== "DONE"
    ) {
      return queryBySessionFallback();
    }

    let elements = null;
    if (Array.isArray(queryResult.element)) {
      elements = queryResult.element;
    } else if (
      queryResult.element === undefined &&
      typeof queryResult.status === "string" &&
      String(queryResult.tran_id || "").trim() === expectedTranId
    ) {
      elements = [queryResult];
    } else if (
      queryResult.element === undefined &&
      String(queryResult.APIConnect || "").toUpperCase() === "DONE" &&
      queryResult.no_of_trans_found !== undefined &&
      Number(queryResult.no_of_trans_found) === 0
    ) {
      return { outcome: "failed", settled: false };
    } else {
      return queryBySessionFallback();
    }

    const matchingCandidates = elements.filter(
      (item) =>
        item &&
        typeof item === "object" &&
        !(item instanceof Error) &&
        typeof item.status === "string" &&
        item.status.trim() !== "" &&
        String(item.tran_id || "").trim() === expectedTranId
    );

    if (!matchingCandidates.length) {
      if (
        String(queryResult.APIConnect || "").toUpperCase() === "DONE" &&
        queryResult.no_of_trans_found !== undefined &&
        Number(queryResult.no_of_trans_found) === 0
      ) {
        return { outcome: "failed", settled: false };
      }
      return queryBySessionFallback();
    }

    let sawPending = false;
    let allTerminalFailed = true;

    for (const candidate of matchingCandidates) {
      const gatewayStatus = candidate.status.trim().toUpperCase();

      if (gatewayStatus === "VALID" || gatewayStatus === "VALIDATED") {
        if (
          !isVerifiedGatewayPayload(candidate, pendingPayment, expectedTranId)
        ) {
          return { outcome: "unknown", settled: false };
        }

        await markPaymentPaidAtomic({
          transactionId: expectedTranId,
          valId: candidate.val_id || "",
          bankTranId: candidate.bank_tran_id || "",
          cardType: candidate.card_type || "",
        });
        return { outcome: "paid", settled: true };
      }

      if (GATEWAY_PENDING_STATUSES.has(gatewayStatus)) {
        sawPending = true;
        allTerminalFailed = false;
        continue;
      }

      if (!GATEWAY_FAILED_STATUSES.has(gatewayStatus)) {
        allTerminalFailed = false;
      }
    }

    if (sawPending) {
      return { outcome: "pending", settled: false };
    }

    if (allTerminalFailed) {
      return { outcome: "failed", settled: false };
    }

    return queryBySessionFallback();
  } catch {
    return queryBySessionFallback();
  }
}

export async function initiatePayment(req, res, next) {
  try {
    const db = getDB();
    const bookingId =
      typeof req.body?.bookingId === "string" ? req.body.bookingId.trim() : "";

    if (!ObjectId.isValid(bookingId)) {
      return res.status(400).json({
        success: false,
        message: "A valid bookingId is required",
      });
    }

    const bookingsCollection = db.collection("bookings");
    const paymentsCollection = db.collection("payments");

    const booking = await bookingsCollection.findOne({
      _id: new ObjectId(bookingId),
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
        message: "Forbidden: you can only pay for your own bookings",
      });
    }

    if (booking.status !== "completed") {
      return res.status(400).json({
        success: false,
        message:
          "Payment is only available after the catering service is completed",
      });
    }

    const amountMinor = toMinorUnits(booking.totalAmount);
    if (!amountMinor || amountMinor <= 0) {
      return res.status(400).json({
        success: false,
        message: "Booking total amount is invalid for payment",
      });
    }

    if (booking.paymentStatus === "paid") {
      return res.status(409).json({
        success: false,
        message: "This booking has already been paid",
      });
    }

    if (booking.paymentStatus === "refunded") {
      return res.status(409).json({
        success: false,
        message: "This booking payment has been refunded and is closed",
      });
    }

    const existingSettled = await paymentsCollection.findOne({
      bookingId: String(booking._id),
      status: { $in: ["paid", "refunded"] },
    });

    if (existingSettled) {
      return res.status(409).json({
        success: false,
        message:
          existingSettled.status === "refunded"
            ? "This booking has a refunded transaction and cannot be charged again"
            : "A successful payment already exists for this booking",
      });
    }

    const sslcz = getSslCommerz();
    const now = new Date();

    const existingPendingList = await paymentsCollection
      .find({
        bookingId: String(booking._id),
        status: "pending",
      })
      .sort({ createdAt: -1 })
      .toArray();

    for (const pendingAttempt of existingPendingList) {
      const expiresAt = pendingAttempt.expiresAt
        ? new Date(pendingAttempt.expiresAt)
        : new Date(
            new Date(pendingAttempt.createdAt || now).getTime() +
              CHECKOUT_TTL_MS
          );
      const isLiveWithUrl =
        Boolean(pendingAttempt.gatewayUrl) && expiresAt.getTime() > now.getTime();
      const isInitializing =
        !pendingAttempt.gatewayUrl &&
        now.getTime() - new Date(pendingAttempt.createdAt || 0).getTime() <
          STALE_INIT_GRACE_MS;

      if (isLiveWithUrl) {
        return res.status(200).json({
          success: true,
          data: {
            gatewayUrl: pendingAttempt.gatewayUrl,
            transactionId: pendingAttempt.transactionId,
            amount: pendingAttempt.amount,
            reused: true,
          },
        });
      }

      if (isInitializing) {
        return res.status(409).json({
          success: false,
          message:
            "A checkout session is currently being created for this booking. Please wait a few seconds.",
        });
      }

      const reconciliation = await reconcilePendingAttemptWithGateway(
        sslcz,
        pendingAttempt
      );
      if (reconciliation.outcome === "paid") {
        return res.status(409).json({
          success: false,
          message: "This booking has already been paid and verified",
        });
      }

      if (reconciliation.outcome === "pending") {
        return res.status(409).json({
          success: false,
          message:
            "Your previous payment attempt is still pending confirmation at SSLCommerz. Please wait a moment and retry.",
        });
      }

      const isExpired = expiresAt.getTime() <= now.getTime();
      if (reconciliation.outcome !== "failed" && !isExpired) {
        return res.status(409).json({
          success: false,
          message:
            "Your previous payment attempt is pending gateway verification. Please wait a moment and retry to avoid a duplicate charge.",
        });
      }

      const expiredRes = await paymentsCollection.updateOne(
        {
          _id: pendingAttempt._id,
          transactionId: pendingAttempt.transactionId,
          status: "pending",
        },
        {
          $set: {
            status: "failed",
            failureReason: "Checkout session expired",
            updatedAt: now,
          },
        }
      );

      if (expiredRes.modifiedCount > 0) {
        await bookingsCollection.updateOne(
          {
            _id: booking._id,
            activeCheckoutTranId: pendingAttempt.transactionId,
            paymentStatus: { $nin: ["paid", "refunded"] },
          },
          {
            $set: {
              activeCheckoutTranId: null,
              activeCheckoutExpiresAt: null,
              updatedAt: now,
            },
          }
        );
      }
    }

    const transactionId = generateTransactionId();
    const expiresAt = new Date(now.getTime() + CHECKOUT_TTL_MS);

    const claimedBooking = await bookingsCollection.findOneAndUpdate(
      {
        _id: booking._id,
        customerId: req.user.id,
        status: "completed",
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
          paymentStatus: "pending",
          activeCheckoutTranId: transactionId,
          activeCheckoutExpiresAt: expiresAt,
          updatedAt: now,
        },
      },
      { returnDocument: "after" }
    );

    if (!claimedBooking) {
      const concurrentPending = await paymentsCollection.findOne(
        {
          bookingId: String(booking._id),
          status: "pending",
          gatewayUrl: { $type: "string", $ne: "" },
        },
        { sort: { createdAt: -1 } }
      );

      if (concurrentPending?.gatewayUrl) {
        return res.status(200).json({
          success: true,
          data: {
            gatewayUrl: concurrentPending.gatewayUrl,
            transactionId: concurrentPending.transactionId,
            amount: concurrentPending.amount,
            reused: true,
          },
        });
      }

      return res.status(409).json({
        success: false,
        message:
          "Another checkout attempt is already in progress for this booking. Please wait a moment and try again.",
      });
    }

    const customerDoc = await db
      .collection("user")
      .findOne(buildUserLookupQuery(req.user.id));

    const authoritativeAmount = Number((amountMinor / 100).toFixed(2));

    const newPayment = {
      bookingId: String(booking._id),
      customerId: req.user.id,
      managerId: String(booking.managerId),
      transactionId,
      amount: authoritativeAmount,
      amountMinor,
      currency: "BDT",
      paymentMethod: "sslcommerz",
      status: "pending",
      gatewayUrl: "",
      sessionKey: "",
      valId: "",
      bankTranId: "",
      cardType: "",
      expiresAt,
      paidAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const insertResult = await paymentsCollection.insertOne(newPayment);

    const sslPayload = {
      total_amount: authoritativeAmount,
      currency: "BDT",
      tran_id: transactionId,
      success_url: `${env.serverUrl}/api/payments/sslcommerz/success?tran_id=${encodeURIComponent(transactionId)}`,
      fail_url: `${env.serverUrl}/api/payments/sslcommerz/fail?tran_id=${encodeURIComponent(transactionId)}`,
      cancel_url: `${env.serverUrl}/api/payments/sslcommerz/cancel?tran_id=${encodeURIComponent(transactionId)}`,
      ipn_url: `${env.serverUrl}/api/payments/sslcommerz/ipn`,
      shipping_method: "NO",
      num_of_item: 1,
      product_name: booking.packageNameSnapshot || "Catering Service",
      product_category: booking.categoryNameSnapshot || "Catering",
      product_profile: "general",
      cus_name: customerDoc?.name || req.user.name || "DineDeck Customer",
      cus_email:
        customerDoc?.email || req.user.email || "customer@dinedeck.com",
      cus_add1: customerDoc?.address || booking.location || "Dhaka",
      cus_city: "Dhaka",
      cus_state: "Dhaka",
      cus_postcode: "1000",
      cus_country: "Bangladesh",
      cus_phone: customerDoc?.phone || "01700000000",
    };

    const releaseFailedInit = async (reason) => {
      const failTime = new Date();
      await Promise.all([
        paymentsCollection.updateOne(
          { _id: insertResult.insertedId, status: "pending" },
          {
            $set: {
              status: "failed",
              failureReason: reason,
              updatedAt: failTime,
            },
          }
        ),
        bookingsCollection.updateOne(
          {
            _id: booking._id,
            activeCheckoutTranId: transactionId,
            paymentStatus: { $nin: ["paid", "refunded"] },
          },
          {
            $set: {
              paymentStatus: "unpaid",
              activeCheckoutTranId: null,
              activeCheckoutExpiresAt: null,
              updatedAt: failTime,
            },
          }
        ),
      ]);
    };

    let apiResponse;
    try {
      apiResponse = await sslcz.init(sslPayload);
    } catch {
      await releaseFailedInit("Gateway connection error");
      return res.status(502).json({
        success: false,
        message: "Failed to connect to SSLCommerz payment gateway",
      });
    }

    if (!apiResponse?.GatewayPageURL) {
      await releaseFailedInit(
        apiResponse?.failedreason || "No GatewayPageURL returned"
      );
      return res.status(502).json({
        success: false,
        message:
          apiResponse?.failedreason ||
          "Failed to initialize SSLCommerz payment session",
      });
    }

    await paymentsCollection.updateOne(
      { _id: insertResult.insertedId },
      {
        $set: {
          gatewayUrl: apiResponse.GatewayPageURL,
          sessionKey: apiResponse.sessionkey || "",
          updatedAt: new Date(),
        },
      }
    );

    res.status(200).json({
      success: true,
      data: {
        gatewayUrl: apiResponse.GatewayPageURL,
        transactionId,
        amount: authoritativeAmount,
      },
    });
  } catch (error) {
    next(error);
  }
}

function extractCallbackParams(req) {
  const source = { ...(req.query || {}), ...(req.body || {}) };
  return {
    tran_id: typeof source.tran_id === "string" ? source.tran_id.trim() : "",
    val_id: typeof source.val_id === "string" ? source.val_id.trim() : "",
    card_type:
      typeof source.card_type === "string" ? source.card_type.trim() : "",
    bank_tran_id:
      typeof source.bank_tran_id === "string" ? source.bank_tran_id.trim() : "",
  };
}

export async function handleSslSuccess(req, res) {
  const { tran_id, val_id, card_type, bank_tran_id } =
    extractCallbackParams(req);

  try {
    if (!tran_id) {
      return res.redirect(
        303,
        `${env.clientUrl}/payment/fail?reason=invalid_callback`
      );
    }

    const db = getDB();
    const payment = await db
      .collection("payments")
      .findOne({ transactionId: tran_id });

    if (!payment) {
      return res.redirect(
        303,
        `${env.clientUrl}/payment/fail?reason=invalid_callback`
      );
    }

    if (payment.status === "paid") {
      return res.redirect(
        303,
        `${env.clientUrl}/payment/success?tranId=${encodeURIComponent(tran_id)}&bookingId=${encodeURIComponent(payment.bookingId)}`
      );
    }

    if (payment.status === "refunded") {
      return res.redirect(
        303,
        `${env.clientUrl}/payment/fail?tranId=${encodeURIComponent(tran_id)}&reason=transaction_refunded`
      );
    }

    const sslcz = getSslCommerz();

    if (val_id) {
      const validated = await sslcz.validate({ val_id });
      const isValid = isVerifiedGatewayPayload(validated, payment, tran_id);

      if (isValid) {
        await markPaymentPaidAtomic({
          transactionId: tran_id,
          valId: val_id,
          bankTranId: validated.bank_tran_id || bank_tran_id || "",
          cardType: validated.card_type || card_type || "",
        });

        return res.redirect(
          303,
          `${env.clientUrl}/payment/success?tranId=${encodeURIComponent(tran_id)}&bookingId=${encodeURIComponent(payment.bookingId)}`
        );
      }
    }

    // Fallback: verify directly with SSLCommerz Transaction Query API when val_id is absent or unverified
    const reconciliation = await reconcilePendingAttemptWithGateway(
      sslcz,
      payment
    );

    if (reconciliation.outcome === "paid") {
      return res.redirect(
        303,
        `${env.clientUrl}/payment/success?tranId=${encodeURIComponent(tran_id)}&bookingId=${encodeURIComponent(payment.bookingId)}`
      );
    }

    return res.redirect(
      303,
      `${env.clientUrl}/payment/fail?tranId=${encodeURIComponent(tran_id)}&bookingId=${encodeURIComponent(payment.bookingId)}&reason=verification_failed`
    );
  } catch (error) {
    console.error("SSLCommerz success callback error:", error);
    const query = tran_id
      ? `tranId=${encodeURIComponent(tran_id)}&reason=verification_failed`
      : "reason=invalid_callback";
    return res.redirect(303, `${env.clientUrl}/payment/fail?${query}`);
  }
}

export async function handleSslIpn(req, res) {
  const { tran_id, val_id, card_type, bank_tran_id } =
    extractCallbackParams(req);

  try {
    if (!tran_id || !val_id) {
      return res.status(400).json({
        success: false,
        message: "Invalid IPN callback: tran_id and val_id are required",
      });
    }

    const db = getDB();
    const payment = await db
      .collection("payments")
      .findOne({ transactionId: tran_id });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment transaction not found",
      });
    }

    if (payment.status === "paid") {
      return res.status(200).json({
        success: true,
        message: "IPN payment already verified",
        data: {
          transactionId: tran_id,
          bookingId: payment.bookingId,
          status: "paid",
        },
      });
    }

    if (payment.status === "refunded") {
      return res.status(409).json({
        success: false,
        message: "Refunded transaction cannot accept late IPN settlement",
      });
    }

    const validated = await getSslCommerz().validate({ val_id });
    const isValid = isVerifiedGatewayPayload(validated, payment, tran_id);

    if (!isValid) {
      return res.status(400).json({
        success: false,
        message: "SSLCommerz val_id verification failed",
      });
    }

    await markPaymentPaidAtomic({
      transactionId: tran_id,
      valId: val_id,
      bankTranId: validated.bank_tran_id || bank_tran_id || "",
      cardType: validated.card_type || card_type || "",
    });

    return res.status(200).json({
      success: true,
      message: "IPN payment verified",
      data: {
        transactionId: tran_id,
        bookingId: payment.bookingId,
        status: "paid",
      },
    });
  } catch (error) {
    console.error("SSLCommerz IPN callback error:", error);
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to process IPN callback",
    });
  }
}

export async function markPaymentFailedIfUnpaid(
  tran_id,
  reason = "Gateway reported failure"
) {
  if (!tran_id) {
    return null;
  }

  const db = getDB();
  const payment = await db
    .collection("payments")
    .findOne({ transactionId: tran_id });

  if (!payment || payment.status !== "pending") {
    return payment;
  }

  if (env.sslcommerzStoreId && env.sslcommerzStorePassword) {
    const sslcz = getSslCommerz();
    const reconciliation = await reconcilePendingAttemptWithGateway(
      sslcz,
      payment
    );
    if (reconciliation.outcome === "paid") {
      return (
        (await db
          .collection("payments")
          .findOne({ transactionId: tran_id })) || payment
      );
    }
    if (reconciliation.outcome === "pending") {
      return payment;
    }
  }

  const now = new Date();

  const failRes = await db.collection("payments").updateOne(
    {
      _id: payment._id,
      transactionId: tran_id,
      status: "pending",
    },
    {
      $set: {
        status: "failed",
        failureReason: reason,
        updatedAt: now,
      },
    }
  );

  if (failRes.modifiedCount > 0 && ObjectId.isValid(String(payment.bookingId))) {
    await db.collection("bookings").updateOne(
      {
        _id: new ObjectId(String(payment.bookingId)),
        activeCheckoutTranId: tran_id,
        paymentStatus: { $nin: ["paid", "refunded"] },
      },
      {
        $set: {
          paymentStatus: "failed",
          activeCheckoutTranId: null,
          activeCheckoutExpiresAt: null,
          updatedAt: now,
        },
      }
    );
  }

  return (
    (await db
      .collection("payments")
      .findOne({ transactionId: tran_id })) || payment
  );
}

export async function handleSslFail(req, res) {
  const { tran_id } = extractCallbackParams(req);
  let bookingId = "";

  try {
    const payment = await markPaymentFailedIfUnpaid(
      tran_id,
      "Payment declined or failed at SSLCommerz"
    );
    bookingId = payment?.bookingId ? String(payment.bookingId) : "";
  } catch (error) {
    console.error("SSLCommerz fail callback error:", error);
  }

  const params = new URLSearchParams();
  if (tran_id) params.set("tranId", tran_id);
  if (bookingId) params.set("bookingId", bookingId);
  const qs = params.toString();
  return res.redirect(303, `${env.clientUrl}/payment/fail${qs ? `?${qs}` : ""}`);
}

export async function handleSslCancel(req, res) {
  const { tran_id } = extractCallbackParams(req);
  let bookingId = "";

  try {
    const payment = await markPaymentFailedIfUnpaid(
      tran_id,
      "Checkout cancelled by customer"
    );
    bookingId = payment?.bookingId ? String(payment.bookingId) : "";
  } catch (error) {
    console.error("SSLCommerz cancel callback error:", error);
  }

  const params = new URLSearchParams();
  if (tran_id) params.set("tranId", tran_id);
  if (bookingId) params.set("bookingId", bookingId);
  const qs = params.toString();
  return res.redirect(
    303,
    `${env.clientUrl}/payment/cancel${qs ? `?${qs}` : ""}`
  );
}

export async function getPaymentByTransactionId(req, res, next) {
  try {
    const tranId =
      typeof req.params.tranId === "string" ? req.params.tranId.trim() : "";

    if (!tranId) {
      return res.status(400).json({
        success: false,
        message: "Transaction ID is required",
      });
    }

    const db = getDB();
    const payment = await db
      .collection("payments")
      .findOne({ transactionId: tranId });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment transaction not found",
      });
    }

    if (
      req.user.role === "customer" &&
      String(payment.customerId) !== req.user.id
    ) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: you can only view your own payment transactions",
      });
    }

    if (
      req.user.role === "manager" &&
      String(payment.managerId) !== req.user.id
    ) {
      return res.status(403).json({
        success: false,
        message:
          "Forbidden: you can only view payment transactions for your bookings",
      });
    }

    if (!["customer", "manager", "admin"].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Forbidden",
      });
    }

    let currentPayment = payment;
    if (
      currentPayment.status === "pending" &&
      env.sslcommerzStoreId &&
      env.sslcommerzStorePassword
    ) {
      const reconciliation = await reconcilePendingAttemptWithGateway(
        getSslCommerz(),
        currentPayment
      );
      if (reconciliation.outcome === "paid") {
        currentPayment =
          (await db
            .collection("payments")
            .findOne({ transactionId: tranId })) || currentPayment;
      }
    }

    const [enrichedPayment] = await enrichPayments([currentPayment]);

    res.status(200).json({
      success: true,
      data: enrichedPayment,
    });
  } catch (error) {
    next(error);
  }
}

export async function listMyPayments(req, res, next) {
  try {
    const rows = await getDB()
      .collection("payments")
      .find({ customerId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    const data = await enrichPayments(rows);

    res.status(200).json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    next(error);
  }
}

export async function listManagerPayments(req, res, next) {
  try {
    const db = getDB();

    const [paymentRows, awaitingBookingRows] = await Promise.all([
      db
        .collection("payments")
        .find({ managerId: req.user.id })
        .sort({ createdAt: -1 })
        .toArray(),
      db
        .collection("bookings")
        .find({
          managerId: req.user.id,
          status: "completed",
          paymentStatus: { $nin: ["paid", "refunded"] },
        })
        .sort({ completedAt: -1, createdAt: -1 })
        .toArray(),
    ]);

    const [payments, awaitingPaymentBookings] = await Promise.all([
      enrichPayments(paymentRows),
      enrichBookings(awaitingBookingRows),
    ]);

    const summary = computePaymentSummary(paymentRows, awaitingBookingRows);

    res.status(200).json({
      success: true,
      data: {
        payments,
        awaitingPaymentBookings,
        summary,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function listAdminPayments(req, res, next) {
  try {
    const db = getDB();
    const filter = {};

    const status =
      typeof req.query.status === "string" ? req.query.status.trim() : "";
    if (status && status !== "all") {
      filter.status = status;
    }

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    if (search) {
      filter.transactionId = { $regex: escapeRegex(search), $options: "i" };
    }

    const [filteredPaymentRows, allPaymentRows, awaitingBookingRows] =
      await Promise.all([
        db
          .collection("payments")
          .find(filter)
          .sort({ createdAt: -1 })
          .toArray(),
        db.collection("payments").find({}).toArray(),
        db
          .collection("bookings")
          .find({
            status: "completed",
            paymentStatus: { $nin: ["paid", "refunded"] },
          })
          .sort({ completedAt: -1, createdAt: -1 })
          .toArray(),
      ]);

    const [payments, awaitingPaymentBookings] = await Promise.all([
      enrichPayments(filteredPaymentRows),
      enrichBookings(awaitingBookingRows),
    ]);

    const summary = computePaymentSummary(allPaymentRows, awaitingBookingRows);

    res.status(200).json({
      success: true,
      data: {
        payments,
        awaitingPaymentBookings,
        summary,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function refundPaymentByAdmin(req, res) {
  return res.status(501).json({
    success: false,
    message:
      "Direct gateway refunds are disabled because SSLCommerz merchant refund API credentials are not configured.",
  });
}
