import { env } from "../config/env.js";
import { connectDB, getDB, closeDB } from "../config/db.js";
import { initAuth, getAuth } from "../config/auth.js";

async function seedAdmin() {
  try {
    if (!env.adminEmail || !env.adminPassword) {
      throw new Error(
        "ADMIN_EMAIL and ADMIN_PASSWORD must be set in .env before seeding."
      );
    }

    await connectDB();
    initAuth();

    const db = getDB();
    const userCollection = db.collection("user");
    const adminEmail = env.adminEmail.trim().toLowerCase();

    const existingUser = await userCollection.findOne({ email: adminEmail });

    if (!existingUser) {
      await getAuth().api.signUpEmail({
        body: {
          name: env.adminName,
          email: adminEmail,
          password: env.adminPassword,
        },
      });
      console.log(`Created admin account for ${adminEmail}`);
    } else {
      console.log(`Account for ${adminEmail} already exists. Ensuring admin role...`);
    }

    await userCollection.updateOne(
      { email: adminEmail },
      {
        $set: {
          role: "admin",
          isActive: true,
          emailVerified: true,
          updatedAt: new Date(),
        },
      }
    );

    console.log(`Admin seed complete: ${adminEmail} is active with role "admin".`);
  } catch (error) {
    console.error("Failed to seed admin:", error.message || error);
    process.exitCode = 1;
  } finally {
    await closeDB();
  }
}

seedAdmin();
