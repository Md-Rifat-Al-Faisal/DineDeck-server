import { GoogleGenAI } from "@google/genai";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { env } from "../config/env.js";

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 20;
const MAX_MESSAGE_LENGTH = 800;
const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_TEXT_LENGTH = 600;

const rateLimitStore = new Map();

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function checkRateLimit(ip) {
  const now = Date.now();

  for (const [key, entry] of rateLimitStore.entries()) {
    if (now >= entry.resetAt) {
      rateLimitStore.delete(key);
    }
  }

  const existing = rateLimitStore.get(ip);
  if (!existing || now >= existing.resetAt) {
    rateLimitStore.set(ip, {
      count: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS,
    });
    return true;
  }

  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }

  existing.count += 1;
  return true;
}

function sanitizeHistory(rawHistory) {
  if (!Array.isArray(rawHistory)) {
    return [];
  }

  const validTurns = [];
  for (const item of rawHistory) {
    if (!item || typeof item !== "object") {
      continue;
    }

    const role = item.role === "user" || item.role === "model" ? item.role : null;
    const text =
      typeof item.text === "string"
        ? item.text.trim().slice(0, MAX_HISTORY_TEXT_LENGTH)
        : "";

    if (role && text) {
      validTurns.push({ role, text });
    }
  }

  return validTurns.slice(-MAX_HISTORY_TURNS);
}

export async function buildLiveCatalogContext() {
  const db = getDB();
  const packagesList = await db
    .collection("packages")
    .find({ isActive: true, isDeleted: { $ne: true } })
    .sort({ isFeatured: -1, pricePerPerson: 1 })
    .limit(30)
    .toArray();

  if (!packagesList.length) {
    return {
      packageCount: 0,
      packagesSummary: [],
      catalogText: "No active catering packages are currently available.",
    };
  }

  const uniqueCategoryIds = [
    ...new Set(packagesList.map((p) => String(p.categoryId)).filter(Boolean)),
  ];
  const uniqueManagerIds = [
    ...new Set(packagesList.map((p) => String(p.managerId)).filter(Boolean)),
  ];

  const categoryObjectIds = uniqueCategoryIds
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));

  const managerObjectIds = uniqueManagerIds
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));

  const [categories, managers] = await Promise.all([
    categoryObjectIds.length
      ? db
          .collection("categories")
          .find({ _id: { $in: categoryObjectIds } })
          .toArray()
      : [],
    uniqueManagerIds.length
      ? db
          .collection("user")
          .find({
            $or: [
              ...(managerObjectIds.length
                ? [{ _id: { $in: managerObjectIds } }]
                : []),
              { _id: { $in: uniqueManagerIds } },
              { id: { $in: uniqueManagerIds } },
            ],
          })
          .toArray()
      : [],
  ]);

  const categoryMap = {};
  for (const cat of categories) {
    categoryMap[String(cat._id)] = cat;
  }

  const managerMap = {};
  for (const mgr of managers) {
    managerMap[String(mgr._id)] = mgr;
    if (mgr.id) {
      managerMap[String(mgr.id)] = mgr;
    }
  }

  const packagesSummary = [];
  const catalogLines = [];

  for (const pkg of packagesList) {
    const id = String(pkg._id);
    const name = pkg.name || "Unnamed Package";
    const categoryDoc = categoryMap[String(pkg.categoryId)] || null;
    const managerDoc = managerMap[String(pkg.managerId)] || null;

    const category = categoryDoc?.name || "General";
    const provider =
      managerDoc?.businessName || managerDoc?.name || "DineDeck Caterer";
    const pricePerPerson = Number(pkg.pricePerPerson) || 0;
    const minGuests = Number(pkg.minGuests) || 1;
    const minTotalCost = pricePerPerson * minGuests;

    const menuItemsText = Array.isArray(pkg.menuItems) && pkg.menuItems.length
      ? pkg.menuItems
          .map((item) => {
            const itemName = item?.name || "Item";
            const foodCategory = item?.foodCategory || "Other";
            return `${itemName} (${foodCategory})`;
          })
          .join(", ")
      : "No menu items listed";

    packagesSummary.push({
      id,
      name,
      pricePerPerson,
      minGuests,
      category,
    });

    catalogLines.push(
      `- ID: ${id} | Name: ${name} | Category: ${category} | Provider: ${provider} | Price: BDT ${pricePerPerson}/person | Min Guests: ${minGuests} | Min Total Cost: BDT ${minTotalCost} | Menu: ${menuItemsText}`
    );
  }

  return {
    packageCount: packagesSummary.length,
    packagesSummary,
    catalogText: catalogLines.join("\n"),
  };
}

function buildSystemInstruction(catalogText) {
  return [
    "You are DineDeck Assistant, the helpful catering concierge for DineDeck.",
    "Follow these strict rules:",
    "1. Recommend ONLY catering packages from the LIVE CATALOG provided below. NEVER invent, guess, or fabricate package names, providers, prices, guest minimums, or menu items.",
    "2. Always calculate total budget accurately as pricePerPerson * guestCount (in BDT) and verify whether the requested guest count meets the package's minGuests requirement. If guestCount is below minGuests, clearly mention the minimum guest requirement and the minimum total cost.",
    "3. If asked about payments or booking workflow, explain DineDeck's pay-after-completion workflow: customers book with no upfront payment and pay only after the catering event is marked completed.",
    "4. Keep replies concise, friendly, and well-structured. Mention exact package names and BDT prices from the catalog.",
    "5. If no package in the catalog fits the user's request, say so honestly and suggest the closest available option from the catalog.",
    "",
    "LIVE CATALOG:",
    catalogText,
  ].join("\n");
}

function extractReplyText(response) {
  if (typeof response?.text === "string" && response.text.trim()) {
    return response.text.trim();
  }

  const parts = response?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const joined = parts
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
      .trim();
    if (joined) {
      return joined;
    }
  }

  return "";
}

function matchSuggestedPackages(replyText, packagesSummary) {
  if (!replyText || !packagesSummary.length) {
    return [];
  }

  const lowerReply = replyText.toLowerCase();
  return packagesSummary.filter(
    (pkg) =>
      lowerReply.includes(pkg.id.toLowerCase()) ||
      lowerReply.includes(pkg.name.toLowerCase())
  );
}

export function getAiStatus(req, res) {
  res.status(200).json({
    success: true,
    data: {
      configured: Boolean(env.geminiApiKey),
      model: env.geminiModel,
    },
  });
}

export async function chatWithAssistant(req, res, next) {
  try {
    const clientIp = getClientIp(req);
    if (!checkRateLimit(clientIp)) {
      return res.status(429).json({
        success: false,
        message: "Too many AI requests. Please wait a moment and try again.",
      });
    }

    const body = req.body || {};
    const message =
      typeof body.message === "string" ? body.message.trim() : "";

    if (!message) {
      return res.status(400).json({
        success: false,
        message: "Message is required and must be a non-empty string",
      });
    }

    if (message.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Message must not exceed ${MAX_MESSAGE_LENGTH} characters`,
      });
    }

    const history = sanitizeHistory(body.history);

    if (!env.geminiApiKey) {
      return res.status(503).json({
        success: false,
        message:
          "DineDeck Assistant is not configured yet. Please add GEMINI_API_KEY on the server.",
      });
    }

    const { packagesSummary, catalogText } = await buildLiveCatalogContext();
    const systemInstruction = buildSystemInstruction(catalogText);

    const contents = [
      ...history.map((turn) => ({
        role: turn.role,
        parts: [{ text: turn.text }],
      })),
      {
        role: "user",
        parts: [{ text: message }],
      },
    ];

    const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
    const response = await ai.models.generateContent({
      model: env.geminiModel,
      contents,
      config: {
        systemInstruction,
        temperature: 0.4,
        maxOutputTokens: 600,
      },
    });

    const reply = extractReplyText(response);
    if (!reply) {
      return res.status(502).json({
        success: false,
        message: "DineDeck Assistant could not generate a response right now.",
      });
    }

    const suggestedPackages = matchSuggestedPackages(reply, packagesSummary);

    res.status(200).json({
      success: true,
      data: {
        reply,
        suggestedPackages,
        model: env.geminiModel,
      },
    });
  } catch (error) {
    next(error);
  }
}
