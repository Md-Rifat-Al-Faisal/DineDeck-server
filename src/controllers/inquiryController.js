import { getDB } from "../config/db.js";

const ALLOWED_INQUIRY_TYPES = ["general", "partner"];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^[0-9+\-\s()]{7,25}$/;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX = 10;

const inquiryRateStore = new Map();

function checkInquiryRateLimit(ip) {
  const now = Date.now();
  for (const [key, entry] of inquiryRateStore.entries()) {
    if (now >= entry.resetAt) {
      inquiryRateStore.delete(key);
    }
  }

  const existing = inquiryRateStore.get(ip);
  if (!existing || now >= existing.resetAt) {
    inquiryRateStore.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }

  if (existing.count >= RATE_LIMIT_MAX) {
    return false;
  }

  existing.count += 1;
  return true;
}

export async function submitInquiry(req, res, next) {
  try {
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    if (!checkInquiryRateLimit(ip)) {
      return res.status(429).json({
        success: false,
        message: "Too many inquiries submitted recently. Please wait and try again.",
      });
    }

    const body = req.body || {};
    const inquiryType =
      typeof body.inquiryType === "string"
        ? body.inquiryType.trim().toLowerCase()
        : "general";

    if (!ALLOWED_INQUIRY_TYPES.includes(inquiryType)) {
      return res.status(400).json({
        success: false,
        message: 'Inquiry type must be either "general" or "partner"',
      });
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Full name is required (max 100 characters)",
      });
    }

    const email =
      typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!EMAIL_PATTERN.test(email)) {
      return res.status(400).json({
        success: false,
        message: "A valid email address is required",
      });
    }

    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    if (!phone || !PHONE_PATTERN.test(phone)) {
      return res.status(400).json({
        success: false,
        message: "A valid contact phone number is required",
      });
    }

    const businessName =
      typeof body.businessName === "string" ? body.businessName.trim() : "";
    if (inquiryType === "partner" && (!businessName || businessName.length > 120)) {
      return res.status(400).json({
        success: false,
        message:
          "Catering business name is required for partner inquiries (max 120 characters)",
      });
    }

    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (message.length < 10 || message.length > 2000) {
      return res.status(400).json({
        success: false,
        message: "Message must be between 10 and 2000 characters",
      });
    }

    const now = new Date();
    const doc = {
      inquiryType,
      name,
      email,
      phone,
      businessName: inquiryType === "partner" ? businessName : "",
      message,
      status: "received",
      createdAt: now,
    };

    const result = await getDB().collection("inquiries").insertOne(doc);

    res.status(201).json({
      success: true,
      message: "Inquiry recorded successfully",
      data: {
        id: String(result.insertedId),
        inquiryType: doc.inquiryType,
        createdAt: now,
      },
    });
  } catch (error) {
    next(error);
  }
}
