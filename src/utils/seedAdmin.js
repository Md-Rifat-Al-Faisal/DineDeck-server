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
      const created = await getAuth().api.signUpEmail({
        body: {
          name: env.adminName,
          email: adminEmail,
          password: env.adminPassword,
        },
      });
      if (!created?.user) {
        throw new Error(`Failed to create admin user for ${adminEmail}`);
      }
      console.log(`Created admin account for ${adminEmail}`);
    } else if (
      existingUser.role !== "admin" &&
      process.env.ALLOW_ADMIN_PROMOTION !== "true"
    ) {
      throw new Error(
        `Account ${adminEmail} already exists with role "${existingUser.role}". Refusing automatic promotion; set ALLOW_ADMIN_PROMOTION=true if intentional.`
      );
    } else {
      console.log(`Admin account ${adminEmail} already exists. Ensuring active status...`);
    }

    const result = await userCollection.updateOne(
      { email: adminEmail },
      {
        $set: {
          role: "admin",
          isActive: true,
          updatedAt: new Date(),
        },
      }
    );

    if (!result.matchedCount) {
      throw new Error(`Admin record for ${adminEmail} could not be updated.`);
    }

    console.log(`Admin seed complete: ${adminEmail} is active with role "admin".`);
  } catch (error) {
    console.error("Failed to seed admin:", error.message || error);
    process.exitCode = 1;
  } finally {
    await closeDB();
  }
}

seedAdmin();
