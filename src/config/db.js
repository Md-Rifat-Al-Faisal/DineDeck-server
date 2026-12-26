import { MongoClient } from "mongodb";
import { env } from "./env.js";

let client = null;
let db = null;

async function ensureIndexes(db) {
  const specs = [
    {
      collection: "categories",
      keys: { slug: 1 },
      options: { unique: true, name: "uniq_category_slug" },
    },
    {
      collection: "packages",
      keys: { managerId: 1, isDeleted: 1 },
      options: { name: "idx_packages_manager_deleted" },
    },
    {
      collection: "packages",
      keys: {
        isActive: 1,
        isAdminHidden: 1,
        isDeleted: 1,
        categoryId: 1,
        pricePerPerson: 1,
      },
      options: { name: "idx_packages_public_catalog" },
    },
    {
      collection: "bookings",
      keys: { customerId: 1, createdAt: -1 },
      options: { name: "idx_bookings_customer_created" },
    },
    {
      collection: "bookings",
      keys: { managerId: 1, status: 1, eventDate: 1 },
      options: { name: "idx_bookings_manager_status_date" },
    },
    {
      collection: "bookings",
      keys: { customerId: 1, idempotencyKey: 1 },
      options: {
        unique: true,
        partialFilterExpression: { idempotencyKey: { $type: "string" } },
        name: "uniq_booking_customer_idempotency",
      },
    },
    {
      collection: "payments",
      keys: { transactionId: 1 },
      options: { unique: true, name: "uniq_payment_transaction_id" },
    },
    {
      collection: "payments",
      keys: { bookingId: 1 },
      options: {
        unique: true,
        partialFilterExpression: { status: "paid" },
        name: "uniq_paid_payment_per_booking",
      },
    },
    {
      collection: "payments",
      keys: { customerId: 1, createdAt: -1 },
      options: { name: "idx_payments_customer_created" },
    },
    {
      collection: "payments",
      keys: { managerId: 1, status: 1, paidAt: -1 },
      options: { name: "idx_payments_manager_status_paid" },
    },
    {
      collection: "reviews",
      keys: { packageId: 1, createdAt: -1 },
      options: { name: "idx_reviews_package_created" },
    },
    {
      collection: "notifications",
      keys: { recipientId: 1, eventKey: 1 },
      options: { unique: true, name: "uniq_notification_recipient_event" },
    },
    {
      collection: "notifications",
      keys: { recipientId: 1, readAt: 1, createdAt: -1 },
      options: { name: "idx_notifications_recipient_unread" },
    },
    {
      collection: "wishlists",
      keys: { customerId: 1, packageId: 1 },
      options: { unique: true, name: "uniq_wishlist_customer_package" },
    },
  ];

  let reviewIndexes = [];
  try {
    reviewIndexes = await db.collection("reviews").indexes();
  } catch (err) {
    if (err?.code !== 26 && err?.codeName !== "NamespaceNotFound") {
      console.warn(
        "Index inspection warning on reviews:",
        err?.message || err
      );
    }
  }

  const hasUniqueReviewBookingIndex =
    Array.isArray(reviewIndexes) &&
    reviewIndexes.some(
      (idx) =>
        idx?.unique === true &&
        !idx?.partialFilterExpression &&
        idx?.key &&
        Object.keys(idx.key).length === 1 &&
        idx.key.bookingId === 1
    );

  if (!hasUniqueReviewBookingIndex) {
    specs.push({
      collection: "reviews",
      keys: { bookingId: 1 },
      options: { unique: true, name: "uniq_review_booking" },
    });
  }

  await Promise.all(
    specs.map(async ({ collection, keys, options }) => {
      try {
        await db.collection(collection).createIndex(keys, options);
      } catch (err) {
        console.warn(
          `Index warning on ${collection} (${options.name}):`,
          err?.message || err
        );
      }
    })
  );
}

export async function connectDB() {
  if (
    !env.mongoUri ||
    env.mongoUri.includes("<username>") ||
    env.mongoUri.includes("<password>")
  ) {
    throw new Error(
      "MONGODB_URI is missing or still contains placeholder credentials. Update your .env file."
    );
  }

  if (db) {
    return { client, db };
  }

  const mongoClient = new MongoClient(env.mongoUri);
  await mongoClient.connect();

  const database = mongoClient.db(env.dbName);
  await database.command({ ping: 1 });
  await ensureIndexes(database);

  client = mongoClient;
  db = database;

  console.log(`Connected to MongoDB database: ${env.dbName}`);
  return { client, db };
}

export function getDB() {
  if (!db) {
    throw new Error("Database is not connected. Call connectDB() first.");
  }
  return db;
}

export function getClient() {
  if (!client) {
    throw new Error("MongoDB client is not connected. Call connectDB() first.");
  }
  return client;
}

export function isDBConnected() {
  return Boolean(db);
}

export async function closeDB() {
  if (client) {
    await client.close();
  }
  client = null;
  db = null;
}
