import crypto from "node:crypto";
import { ObjectId } from "mongodb";
import SSLCommerzPayment from "sslcommerz-lts";
import { env } from "../config/env.js";
import { getDB, getClient } from "../config/db.js";
import { enrichBookings } from "./bookingController.js";

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildUserLookupQuery(userId) {
  return ObjectId.isValid(userId)
    ? { $or: [{ _id: new ObjectId(userId) }, { id: userId }] }
    : { $or: [{ _id: userId }, { id: userId }] };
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
    crypto.randomBytes(4).toString("hex").toUpperCase()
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
    valId: doc.valId || "",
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
  const totalRevenueReceived = paidPayments.reduce(
    (sum, p) => sum + (Number(p.amount) || 0),
    0
  );
  const pendingAmount = awaitingBookings.reduce(
    (sum, b) => sum + (Number(b.totalAmount) || 0),
    0
  );

  return {
    totalRevenueReceived,
    pendingAmount,
    successfulTransactions: paidPayments.length,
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

      const duplicatePaid = await paymentsCollection.findOne(
        {
          bookingId: String(payment.bookingId),
          status: "paid",
          _id: { $ne: payment._id },
        },
        { session }
      );

      if (duplicatePaid) {
        const error = new Error(
          "A successful payment already exists for this booking"
        );
        error.statusCode = 409;
        throw error;
      }

      const now = new Date();

      updatedPayment = await paymentsCollection.findOneAndUpdate(
        { _id: payment._id },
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

      await bookingsCollection.updateOne(
        { _id: new ObjectId(String(payment.bookingId)) },
        {
          $set: {
            paymentStatus: "paid",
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
    });

    return updatedPayment;
  } finally {
    await session.endSession();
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

    const booking = await db
      .collection("bookings")
      .findOne({ _id: new ObjectId(bookingId) });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    // Pay-After-Completion Guard 1: Customer ownership
    if (String(booking.customerId) !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: you can only pay for your own bookings",
      });
    }

    // Pay-After-Completion Guard 2: Service must be completed
    if (booking.status !== "completed") {
      return res.status(400).json({
        success: false,
        message:
          "Payment is only available after the catering service is completed",
      });
    }

    // Pay-After-Completion Guard 3: Booking paymentStatus must not already be paid
    if (booking.paymentStatus === "paid") {
      return res.status(409).json({
        success: false,
        message: "This booking has already been paid",
      });
    }

    // Pay-After-Completion Guard 4: No existing paid payment document
    const existingPaidPayment = await db.collection("payments").findOne({
      bookingId: String(booking._id),
      status: "paid",
    });

    if (existingPaidPayment) {
      return res.status(409).json({
        success: false,
        message: "A successful payment already exists for this booking",
      });
    }

    const sslcz = getSslCommerz();

    const customerDoc = await db
      .collection("user")
      .findOne(buildUserLookupQuery(req.user.id));

    const transactionId = generateTransactionId();
    const now = new Date();

    // Charge ONLY authoritative booking.totalAmount from MongoDB
    const newPayment = {
      bookingId: String(booking._id),
      customerId: req.user.id,
      managerId: String(booking.managerId),
      transactionId,
      amount: booking.totalAmount,
      currency: "BDT",
      paymentMethod: "sslcommerz",
      status: "pending",
      sessionKey: "",
      valId: "",
      bankTranId: "",
      cardType: "",
      paidAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const insertResult = await db.collection("payments").insertOne(newPayment);

    const sslPayload = {
      total_amount: booking.totalAmount,
      currency: "BDT",
      tran_id: transactionId,
      success_url: `${env.serverUrl}/api/payments/sslcommerz/success`,
      fail_url: `${env.serverUrl}/api/payments/sslcommerz/fail`,
      cancel_url: `${env.serverUrl}/api/payments/sslcommerz/cancel`,
      ipn_url: `${env.serverUrl}/api/payments/sslcommerz/ipn`,
      shipping_method: "NO",
      num_of_item: 1,
      product_name: booking.packageNameSnapshot || "Catering Service",
      product_category: booking.categoryNameSnapshot || "Catering",
      product_profile: "general",
      cus_name: customerDoc?.name || req.user.name || "DineDeck Customer",
      cus_email: customerDoc?.email || req.user.email || "customer@dinedeck.com",
      cus_add1: customerDoc?.address || booking.location || "Dhaka",
      cus_city: "Dhaka",
      cus_state: "Dhaka",
      cus_postcode: "1000",
      cus_country: "Bangladesh",
      cus_phone: customerDoc?.phone || "01700000000",
    };

    let apiResponse;
    try {
      apiResponse = await sslcz.init(sslPayload);
    } catch {
      await db.collection("payments").updateOne(
        { _id: insertResult.insertedId },
        { $set: { status: "failed", updatedAt: new Date() } }
      );
      return res.status(502).json({
        success: false,
        message: "Failed to connect to SSLCommerz payment gateway",
      });
    }

    if (!apiResponse?.GatewayPageURL) {
      await db.collection("payments").updateOne(
        { _id: insertResult.insertedId },
        { $set: { status: "failed", updatedAt: new Date() } }
      );
      return res.status(502).json({
        success: false,
        message:
          apiResponse?.failedreason ||
          "Failed to initialize SSLCommerz payment session",
      });
    }

    await db.collection("payments").updateOne(
      { _id: insertResult.insertedId },
      {
        $set: {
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
        amount: booking.totalAmount,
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
    if (!tran_id || !val_id) {
      return res.redirect(`${env.clientUrl}/payment/fail?reason=invalid_callback`);
    }

    const db = getDB();
    const payment = await db
      .collection("payments")
      .findOne({ transactionId: tran_id });

    if (!payment) {
      return res.redirect(`${env.clientUrl}/payment/fail?reason=invalid_callback`);
    }

    const validated = await getSslCommerz().validate({ val_id });
    const isValid =
      ["VALID", "VALIDATED"].includes(validated?.status) &&
      validated.tran_id === tran_id &&
      Math.abs(Number(validated.amount) - payment.amount) < 0.01;

    if (!isValid) {
      if (payment.status !== "paid") {
        await db.collection("payments").updateOne(
          { _id: payment._id, status: { $ne: "paid" } },
          { $set: { status: "failed", updatedAt: new Date() } }
        );
      }
      return res.redirect(
        `${env.clientUrl}/payment/fail?tranId=${encodeURIComponent(tran_id)}&reason=verification_failed`
      );
    }

    await markPaymentPaidAtomic({
      transactionId: tran_id,
      valId: val_id,
      bankTranId: validated.bank_tran_id || bank_tran_id || "",
      cardType: validated.card_type || card_type || "",
    });

    return res.redirect(
      `${env.clientUrl}/payment/success?tranId=${encodeURIComponent(tran_id)}&bookingId=${encodeURIComponent(payment.bookingId)}`
    );
  } catch (error) {
    console.error("SSLCommerz success callback error:", error);
    const query = tran_id
      ? `tranId=${encodeURIComponent(tran_id)}&reason=verification_failed`
      : "reason=invalid_callback";
    return res.redirect(`${env.clientUrl}/payment/fail?${query}`);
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

    const validated = await getSslCommerz().validate({ val_id });
    const isValid =
      ["VALID", "VALIDATED"].includes(validated?.status) &&
      validated.tran_id === tran_id &&
      Math.abs(Number(validated.amount) - payment.amount) < 0.01;

    if (!isValid) {
      if (payment.status !== "paid") {
        await db.collection("payments").updateOne(
          { _id: payment._id, status: { $ne: "paid" } },
          { $set: { status: "failed", updatedAt: new Date() } }
        );
      }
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

async function markPaymentFailedIfUnpaid(tran_id) {
  if (!tran_id) {
    return;
  }

  const db = getDB();
  const payment = await db
    .collection("payments")
    .findOne({ transactionId: tran_id });

  if (!payment || payment.status === "paid") {
    return;
  }

  const now = new Date();

  await db.collection("payments").updateOne(
    { _id: payment._id, status: { $ne: "paid" } },
    { $set: { status: "failed", updatedAt: now } }
  );

  if (ObjectId.isValid(String(payment.bookingId))) {
    await db.collection("bookings").updateOne(
      {
        _id: new ObjectId(String(payment.bookingId)),
        paymentStatus: { $ne: "paid" },
      },
      { $set: { paymentStatus: "failed", updatedAt: now } }
    );
  }
}

export async function handleSslFail(req, res) {
  const { tran_id } = extractCallbackParams(req);

  try {
    await markPaymentFailedIfUnpaid(tran_id);
  } catch (error) {
    console.error("SSLCommerz fail callback error:", error);
  }

  const suffix = tran_id ? `?tranId=${encodeURIComponent(tran_id)}` : "";
  return res.redirect(`${env.clientUrl}/payment/fail${suffix}`);
}

export async function handleSslCancel(req, res) {
  const { tran_id } = extractCallbackParams(req);

  try {
    await markPaymentFailedIfUnpaid(tran_id);
  } catch (error) {
    console.error("SSLCommerz cancel callback error:", error);
  }

  const suffix = tran_id ? `?tranId=${encodeURIComponent(tran_id)}` : "";
  return res.redirect(`${env.clientUrl}/payment/cancel${suffix}`);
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

    const [enrichedPayment] = await enrichPayments([payment]);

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
          paymentStatus: { $ne: "paid" },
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
            paymentStatus: { $ne: "paid" },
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

export async function refundPaymentByAdmin(req, res, next) {
  try {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment ID",
      });
    }

    const db = getDB();
    const existingPayment = await db
      .collection("payments")
      .findOne({ _id: new ObjectId(id) });

    if (!existingPayment) {
      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    if (existingPayment.status !== "paid") {
      return res.status(400).json({
        success: false,
        message: "Only paid transactions can be refunded",
      });
    }

    const session = getClient().startSession();
    let refundedPayment = null;

    try {
      await session.withTransaction(async () => {
        const paymentsCollection = db.collection("payments");
        const bookingsCollection = db.collection("bookings");

        const current = await paymentsCollection.findOne(
          { _id: new ObjectId(id) },
          { session }
        );

        if (!current) {
          const error = new Error("Payment not found");
          error.statusCode = 404;
          throw error;
        }

        if (current.status !== "paid") {
          const error = new Error("Only paid transactions can be refunded");
          error.statusCode = 400;
          throw error;
        }

        const now = new Date();
        const note =
          typeof req.body?.note === "string" && req.body.note.trim()
            ? req.body.note.trim()
            : "Payment marked as refunded by admin";

        refundedPayment = await paymentsCollection.findOneAndUpdate(
          { _id: current._id },
          {
            $set: {
              status: "refunded",
              refundedAt: now,
              updatedAt: now,
            },
          },
          { session, returnDocument: "after" }
        );

        if (ObjectId.isValid(String(current.bookingId))) {
          await bookingsCollection.updateOne(
            { _id: new ObjectId(String(current.bookingId)) },
            {
              $set: {
                paymentStatus: "refunded",
                updatedAt: now,
              },
              $push: {
                statusHistory: {
                  status: "completed",
                  changedBy: req.user.id,
                  note,
                  timestamp: now,
                },
              },
            },
            { session }
          );
        }
      });
    } finally {
      await session.endSession();
    }

    const [enriched] = await enrichPayments([refundedPayment]);

    res.status(200).json({
      success: true,
      message: "Payment refunded successfully",
      data: enriched,
    });
  } catch (error) {
    next(error);
  }
}
