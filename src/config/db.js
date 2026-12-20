import { MongoClient } from "mongodb";
import { env } from "./env.js";

let client = null;
let db = null;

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
