import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { getAuth } from "../config/auth.js";

const ALLOWED_ROLES = ["customer", "manager", "admin"];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^[0-9+\-\s()]{7,25}$/;

function buildUserIdQuery(userId) {
  return ObjectId.isValid(userId)
    ? { $or: [{ _id: new ObjectId(userId) }, { id: userId }] }
    : { $or: [{ _id: userId }, { id: userId }] };
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isValidHttpUrl(value) {
  if (!value) return true;
  if (value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

async function revokeUserSessions(db, userDoc) {
  if (!userDoc?._id) return;
  const idStr = String(userDoc._id);
  const candidates = [idStr, userDoc._id];
  if (userDoc.id) {
    candidates.push(String(userDoc.id));
  }
  await db.collection("session").deleteMany({
    userId: { $in: candidates },
  });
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
      if (!trimmedName || trimmedName.length > 100) {
        return res.status(400).json({
          success: false,
          message: "Name must be between 1 and 100 characters",
        });
      }
      updates.name = trimmedName;
    }

    if (typeof body.image === "string") {
      const trimmedImage = body.image.trim();
      if (!isValidHttpUrl(trimmedImage)) {
        return res.status(400).json({
          success: false,
          message: "Profile image must be a valid http(s) URL",
        });
      }
      updates.image = trimmedImage;
    }

    if (typeof body.phone === "string") {
      const trimmedPhone = body.phone.trim();
      if (trimmedPhone && !PHONE_PATTERN.test(trimmedPhone)) {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid phone number",
        });
      }
      updates.phone = trimmedPhone;
    }

    if (typeof body.address === "string") {
      const trimmedAddress = body.address.trim();
      if (trimmedAddress.length > 300) {
        return res.status(400).json({
          success: false,
          message: "Address must not exceed 300 characters",
        });
      }
      updates.address = trimmedAddress;
    }

    if (req.user.role === "manager") {
      if (typeof body.businessName === "string") {
        const trimmedBizName = body.businessName.trim();
        if (trimmedBizName.length > 120) {
          return res.status(400).json({
            success: false,
            message: "Business name must not exceed 120 characters",
          });
        }
        updates.businessName = trimmedBizName;
      }
      if (typeof body.businessDescription === "string") {
        const trimmedBizDesc = body.businessDescription.trim();
        if (trimmedBizDesc.length > 1000) {
          return res.status(400).json({
            success: false,
            message: "Business description must not exceed 1000 characters",
          });
        }
        updates.businessDescription = trimmedBizDesc;
      }
      if (typeof body.businessImage === "string") {
        const trimmedBizImg = body.businessImage.trim();
        if (!isValidHttpUrl(trimmedBizImg)) {
          return res.status(400).json({
            success: false,
            message: "Business image must be a valid http(s) URL",
          });
        }
        updates.businessImage = trimmedBizImg;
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

    if (!name || name.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Manager name is required (max 100 characters)",
      });
    }

    if (!EMAIL_PATTERN.test(email)) {
      return res.status(400).json({
        success: false,
        message: "A valid email address is required",
      });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        success: false,
        message: "Password must be between 8 and 128 characters long",
      });
    }

    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    if (phone && !PHONE_PATTERN.test(phone)) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid phone number",
      });
    }

    const address =
      typeof body.address === "string" ? body.address.trim().slice(0, 300) : "";
    const businessName =
      typeof body.businessName === "string"
        ? body.businessName.trim().slice(0, 120)
        : "";
    const businessDescription =
      typeof body.businessDescription === "string"
        ? body.businessDescription.trim().slice(0, 1000)
        : "";
    const businessImage =
      typeof body.businessImage === "string" ? body.businessImage.trim() : "";

    if (!isValidHttpUrl(businessImage)) {
      return res.status(400).json({
        success: false,
        message: "Business image must be a valid http(s) URL",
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

    const signUpResult = await getAuth().api.signUpEmail({
      body: {
        name,
        email,
        password,
      },
    });

    if (!signUpResult?.user) {
      return res.status(500).json({
        success: false,
        message: "Failed to provision catering manager account",
      });
    }

    const createdUser = await userCollection.findOneAndUpdate(
      { email },
      {
        $set: {
          role: "manager",
          isActive: true,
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

    if (!createdUser) {
      return res.status(500).json({
        success: false,
        message: "Manager account was created inconsistently; please retry",
      });
    }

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
          .find({ ...managerMatch, isDeleted: { $ne: true } })
          .sort({ createdAt: -1 })
          .toArray(),
        db
          .collection("bookings")
          .find(managerMatch)
          .sort({ createdAt: -1 })
          .toArray(),
      ]);

      const uniqueCustomerIds = [
        ...new Set(
          bookings
            .map((b) => (b.customerId ? String(b.customerId) : ""))
            .filter(Boolean)
        ),
      ];
      const customerObjectIds = uniqueCustomerIds
        .filter((cid) => ObjectId.isValid(cid))
        .map((cid) => new ObjectId(cid));

      const customerDocs = uniqueCustomerIds.length
        ? await db
            .collection("user")
            .find({
              $or: [
                ...(customerObjectIds.length
                  ? [{ _id: { $in: customerObjectIds } }]
                  : []),
                { _id: { $in: uniqueCustomerIds } },
                { id: { $in: uniqueCustomerIds } },
              ],
            })
            .toArray()
        : [];

      const customerNameMap = {};
      for (const cust of customerDocs) {
        const resolvedName = cust.name || "";
        if (resolvedName) {
          customerNameMap[String(cust._id)] = resolvedName;
          if (cust.id) {
            customerNameMap[String(cust.id)] = resolvedName;
          }
        }
      }

      return res.status(200).json({
        success: true,
        data: {
          user: formattedUser,
          packages: packages.map((pkg) => ({
            id: String(pkg._id),
            name: pkg.name || "",
            pricePerPerson: Number(pkg.pricePerPerson) || 0,
            minGuests: Number(pkg.minGuests) || 1,
            isActive: pkg.isActive !== false && pkg.isAdminHidden !== true,
            isFeatured: pkg.isFeatured === true,
            menuCount: Array.isArray(pkg.menuItems) ? pkg.menuItems.length : 0,
            createdAt: pkg.createdAt || null,
          })),
          bookings: bookings.map((b) => ({
            id: String(b._id),
            packageName: b.packageNameSnapshot || "Package",
            customerName:
              customerNameMap[String(b.customerId)] || "Customer",
            eventDate: b.eventDate || null,
            guestCount: Number(b.guestCount) || 0,
            totalPrice: Number(b.totalAmount ?? 0) || 0,
            status: b.status || "pending",
            paymentStatus: b.paymentStatus || "unpaid",
            createdAt: b.createdAt || null,
          })),
          stats: {
            packageCount: packages.length,
            bookingCount: bookings.length,
          },
        },
      });
    }

    if (formattedUser.role === "customer") {
      const customerIdStr = formattedUser.id;
      const customerMatch = ObjectId.isValid(customerIdStr)
        ? { customerId: { $in: [customerIdStr, new ObjectId(customerIdStr)] } }
        : { customerId: customerIdStr };

      const bookingCount = await db
        .collection("bookings")
        .countDocuments(customerMatch);

      return res.status(200).json({
        success: true,
        data: {
          user: formattedUser,
          stats: {
            bookingCount,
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

    const db = getDB();
    const userCollection = db.collection("user");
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

    const db = getDB();
    const userCollection = db.collection("user");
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

    if (!isActive) {
      await revokeUserSessions(db, targetUser);
    }

    res.status(200).json({
      success: true,
      message: "User account status updated successfully",
      data: formatUser(updatedUser),
    });
  } catch (error) {
    next(error);
  }
}
