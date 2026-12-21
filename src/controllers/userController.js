import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { getAuth } from "../config/auth.js";

const ALLOWED_ROLES = ["customer", "manager", "admin"];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function buildUserIdQuery(userId) {
  return ObjectId.isValid(userId)
    ? { $or: [{ _id: new ObjectId(userId) }, { id: userId }] }
    : { $or: [{ _id: userId }, { id: userId }] };
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatUser(user) {
  return {
    id: String(user._id),
    name: user.name || "",
    email: user.email || "",
    image: user.image || "",
    role: user.role || "customer",
    phone: user.phone || "",
    address: user.address || "",
    isActive: user.isActive !== false,
    businessName: user.businessName || "",
    businessDescription: user.businessDescription || "",
    businessImage: user.businessImage || "",
    createdAt: user.createdAt || null,
    updatedAt: user.updatedAt || null,
  };
}

export async function getMyProfile(req, res, next) {
  try {
    const userCollection = getDB().collection("user");
    const user = await userCollection.findOne(buildUserIdQuery(req.user.id));

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User profile not found",
      });
    }

    res.status(200).json({
      success: true,
      data: formatUser(user),
    });
  } catch (error) {
    next(error);
  }
}

export async function updateMyProfile(req, res, next) {
  try {
    const body = req.body || {};
    const updates = {};

    if (typeof body.name === "string") {
      const trimmedName = body.name.trim();
      if (!trimmedName) {
        return res.status(400).json({
          success: false,
          message: "Name cannot be empty",
        });
      }
      updates.name = trimmedName;
    }

    if (typeof body.image === "string") {
      updates.image = body.image.trim();
    }

    if (typeof body.phone === "string") {
      updates.phone = body.phone.trim();
    }

    if (typeof body.address === "string") {
      updates.address = body.address.trim();
    }

    if (req.user.role === "manager") {
      if (typeof body.businessName === "string") {
        updates.businessName = body.businessName.trim();
      }
      if (typeof body.businessDescription === "string") {
        updates.businessDescription = body.businessDescription.trim();
      }
      if (typeof body.businessImage === "string") {
        updates.businessImage = body.businessImage.trim();
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid profile fields provided to update",
      });
    }

    const userCollection = getDB().collection("user");
    const updatedUser = await userCollection.findOneAndUpdate(
      buildUserIdQuery(req.user.id),
      {
        $set: {
          ...updates,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

    if (!updatedUser) {
      return res.status(404).json({
        success: false,
        message: "User profile not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: formatUser(updatedUser),
    });
  } catch (error) {
    next(error);
  }
}

export async function listCustomers(req, res, next) {
  try {
    const filter = { role: "customer" };
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";

    if (search) {
      const regex = { $regex: escapeRegex(search), $options: "i" };
      filter.$or = [{ name: regex }, { email: regex }];
    }

    const users = await getDB()
      .collection("user")
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      count: users.length,
      data: users.map(formatUser),
    });
  } catch (error) {
    next(error);
  }
}

export async function listManagers(req, res, next) {
  try {
    const filter = { role: "manager" };
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";

    if (search) {
      const regex = { $regex: escapeRegex(search), $options: "i" };
      filter.$or = [
        { name: regex },
        { email: regex },
        { businessName: regex },
      ];
    }

    if (req.query.isActive === "true") {
      filter.isActive = true;
    } else if (req.query.isActive === "false") {
      filter.isActive = false;
    }

    const managers = await getDB()
      .collection("user")
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      count: managers.length,
      data: managers.map(formatUser),
    });
  } catch (error) {
    next(error);
  }
}

export async function createManager(req, res, next) {
  try {
    const body = req.body || {};
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email =
      typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!name) {
      return res.status(400).json({
        success: false,
        message: "Manager name is required",
      });
    }

    if (!EMAIL_PATTERN.test(email)) {
      return res.status(400).json({
        success: false,
        message: "A valid email address is required",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters long",
      });
    }

    const userCollection = getDB().collection("user");
    const existing = await userCollection.findOne({ email });

    if (existing) {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists",
      });
    }

    await getAuth().api.signUpEmail({
      body: {
        name,
        email,
        password,
      },
    });

    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const address = typeof body.address === "string" ? body.address.trim() : "";
    const businessName =
      typeof body.businessName === "string" ? body.businessName.trim() : "";
    const businessDescription =
      typeof body.businessDescription === "string"
        ? body.businessDescription.trim()
        : "";
    const businessImage =
      typeof body.businessImage === "string" ? body.businessImage.trim() : "";

    const createdUser = await userCollection.findOneAndUpdate(
      { email },
      {
        $set: {
          role: "manager",
          isActive: true,
          emailVerified: true,
          phone,
          address,
          businessName,
          businessDescription,
          businessImage,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

    res.status(201).json({
      success: true,
      message: "Catering manager created successfully",
      data: formatUser(createdUser),
    });
  } catch (error) {
    next(error);
  }
}

export async function getUserById(req, res, next) {
  try {
    const db = getDB();
    const user = await db
      .collection("user")
      .findOne(buildUserIdQuery(req.params.id));

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const formattedUser = formatUser(user);

    if (formattedUser.role === "manager") {
      const managerIdStr = formattedUser.id;
      const managerMatch = ObjectId.isValid(managerIdStr)
        ? { managerId: { $in: [managerIdStr, new ObjectId(managerIdStr)] } }
        : { managerId: managerIdStr };

      const [packages, bookings] = await Promise.all([
        db
          .collection("packages")
          .find(managerMatch)
          .sort({ createdAt: -1 })
          .toArray(),
        db
          .collection("bookings")
          .find(managerMatch)
          .sort({ createdAt: -1 })
          .toArray(),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          user: formattedUser,
          packages,
          bookings,
          stats: {
            packageCount: packages.length,
            bookingCount: bookings.length,
          },
        },
      });
    }

    res.status(200).json({
      success: true,
      data: {
        user: formattedUser,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function updateUserRole(req, res, next) {
  try {
    const role = req.body?.role;

    if (!ALLOWED_ROLES.includes(role)) {
      return res.status(400).json({
        success: false,
        message: "Role must be one of: customer, manager, admin",
      });
    }

    const userCollection = getDB().collection("user");
    const targetUser = await userCollection.findOne(
      buildUserIdQuery(req.params.id)
    );

    if (!targetUser) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (String(targetUser._id) === req.user.id) {
      return res.status(400).json({
        success: false,
        message: "You cannot change your own role",
      });
    }

    const updatedUser = await userCollection.findOneAndUpdate(
      { _id: targetUser._id },
      {
        $set: {
          role,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

    res.status(200).json({
      success: true,
      message: "User role updated successfully",
      data: formatUser(updatedUser),
    });
  } catch (error) {
    next(error);
  }
}

export async function updateUserStatus(req, res, next) {
  try {
    const isActive = req.body?.isActive;

    if (typeof isActive !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "isActive must be a boolean value",
      });
    }

    const userCollection = getDB().collection("user");
    const targetUser = await userCollection.findOne(
      buildUserIdQuery(req.params.id)
    );

    if (!targetUser) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (String(targetUser._id) === req.user.id) {
      return res.status(400).json({
        success: false,
        message: "You cannot change your own account status",
      });
    }

    const updatedUser = await userCollection.findOneAndUpdate(
      { _id: targetUser._id },
      {
        $set: {
          isActive,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

    res.status(200).json({
      success: true,
      message: "User account status updated successfully",
      data: formatUser(updatedUser),
    });
  } catch (error) {
    next(error);
  }
}
