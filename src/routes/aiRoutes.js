import { Router } from "express";
import { getAiStatus, chatWithAssistant } from "../controllers/aiController.js";

const router = Router();

router.get("/status", getAiStatus);
router.post("/chat", chatWithAssistant);

export default router;
