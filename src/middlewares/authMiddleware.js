import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyBetterAuthJwt } from "../utils/verifyJwt.js";

export async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      message: "Authentication token is required",
    });
  }

  const token = authHeader.slice(7).trim();

  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Authentication token is required",
    });
  }

  let payload;
  try {
    payload = await verifyBetterAuthJwt(token);
  } catch {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired authentication token",
    });
  }

  const userId = payload.sub || payload.id;

  if (!userId) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired authentication token",
    });
  }

  try {
    const userCollection = getDB().collection("user");
    const query = ObjectId.isValid(userId)
      ? { $or: [{ _id: new ObjectId(userId) }, { id: userId }] }
      : { $or: [{ _id: userId }, { id: userId }] };

    const user = await userCollection.findOne(query);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User account not found",
      });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        message: "Account is deactivated. Please contact admin.",
      });
    }

    req.user = {
      id: String(user._id),
      name: user.name || "",
      email: user.email || "",
      role: user.role || "customer",
      isActive: user.isActive !== false,
      image: user.image || "",
    };

    next();
  } catch (error) {
    next(error);
  }
}
