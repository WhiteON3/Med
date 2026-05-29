const express = require("express");
const rateLimit = require("express-rate-limit");
const { authenticateToken } = require("../middleware/auth");
const { getStatus, postChat } = require("./aiController");

const router = express.Router();

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    reply: "Слишком много запросов к AI-помощнику. Попробуйте через минуту.",
    actions: []
  }
});

router.get("/status", getStatus);
router.post("/chat", authenticateToken, chatLimiter, postChat);

module.exports = router;
