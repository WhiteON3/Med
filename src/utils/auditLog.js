const pool = require("../db");
const { cleanText } = require("./security");

const SENSITIVE_KEYS = [
  "authorization",
  "card",
  "cvv",
  "jwt",
  "password",
  "secret",
  "token"
];

function isSensitiveKey(key = "") {
  const normalized = String(key).toLowerCase();
  return SENSITIVE_KEYS.some((item) => normalized.includes(item));
}

function sanitizeDetails(value, depth = 0) {
  if (depth > 4) return "[truncated]";
  if (value === null || value === undefined) return null;

  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeDetails(item, depth + 1));
  }

  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !isSensitiveKey(key))
        .map(([key, item]) => [key, sanitizeDetails(item, depth + 1)])
    );
  }

  if (typeof value === "string") {
    return cleanText(value, { max: 500 });
  }

  return value;
}

function requestIp(req) {
  return cleanText(
    req?.headers?.["x-forwarded-for"]?.split(",")[0] ||
      req?.ip ||
      req?.socket?.remoteAddress ||
      "",
    { max: 64 }
  );
}

function requestUserAgent(req) {
  return cleanText(req?.headers?.["user-agent"] || "", { max: 500 });
}

async function recordAuditLog(client = pool, req = null, event = {}) {
  try {
    const db = client || pool;
    const details = sanitizeDetails(event.details || {});
    const sql = `
      INSERT INTO audit_logs (
        user_id,
        role,
        action,
        entity_type,
        entity_id,
        ip_address,
        user_agent,
        success,
        details
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
    `;
    const values = [
      event.userId || req?.user?.id || null,
      event.role || req?.user?.role || null,
      cleanText(event.action, { max: 80 }) || "unknown",
      cleanText(event.entityType, { max: 80 }) || null,
      event.entityId || null,
      event.ipAddress || requestIp(req),
      event.userAgent || requestUserAgent(req),
      event.success !== undefined ? Boolean(event.success) : true,
      JSON.stringify(details)
    ];

    try {
      await db.query(sql, values);
    } catch (err) {
      if (err.code !== "23503") throw err;
      values[0] = null;
      await db.query(sql, values);
    }
  } catch (err) {
    console.error("AUDIT LOG ERROR:", err.message);
  }
}

module.exports = {
  recordAuditLog,
  sanitizeDetails
};
