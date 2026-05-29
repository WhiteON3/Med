const jwt = require("jsonwebtoken");
const pool = require("../db");
const { recordAuditLog } = require("../utils/auditLog");
const { hashSessionToken } = require("../utils/sessionSecurity");

if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET не задан");
}

const VALID_ROLES = new Set(["admin", "doctor", "patient"]);

// ===== AUTH =====
const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || "";

    if (!authHeader.startsWith("Bearer ")) {
      await recordAuditLog(pool, req, {
        action: "AUTH_MISSING_TOKEN",
        entityType: "auth",
        success: false,
        details: { path: req.originalUrl, method: req.method }
      });
      return res.status(401).json({ error: "Не авторизован" });
    }

    const token = authHeader.slice("Bearer ".length).trim();

    if (!token) {
      await recordAuditLog(pool, req, {
        action: "AUTH_EMPTY_TOKEN",
        entityType: "auth",
        success: false,
        details: { path: req.originalUrl, method: req.method }
      });
      return res.status(401).json({ error: "Не авторизован" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const userId = Number(decoded.id || decoded.user_id);

    if (!Number.isInteger(userId) || userId <= 0) {
      await recordAuditLog(pool, req, {
        action: "AUTH_INVALID_TOKEN_PAYLOAD",
        entityType: "auth",
        success: false,
        details: { path: req.originalUrl, method: req.method }
      });
      return res.status(401).json({ error: "Не авторизован" });
    }

    const result = await pool.query(
      `
        SELECT
          id,
          name,
          first_name,
          last_name,
          email,
          role,
          token_version
        FROM users
        WHERE id = $1
        LIMIT 1
      `,
      [userId]
    );

    const user = result.rows[0];

    if (!user) {
      await recordAuditLog(pool, req, {
        userId,
        action: "AUTH_USER_NOT_FOUND",
        entityType: "auth",
        success: false,
        details: { path: req.originalUrl, method: req.method }
      });
      return res.status(401).json({ error: "Не авторизован" });
    }

    if (!VALID_ROLES.has(user.role)) {
      await recordAuditLog(pool, req, {
        userId: user.id,
        role: user.role,
        action: "AUTH_INVALID_ROLE",
        entityType: "auth",
        success: false,
        details: { path: req.originalUrl, method: req.method }
      });
      return res.status(403).json({ error: "Недостаточно прав" });
    }

    if (Number(decoded.token_version || 0) !== Number(user.token_version || 0)) {
      await recordAuditLog(pool, req, {
        userId: user.id,
        role: user.role,
        action: "AUTH_TOKEN_VERSION_REVOKED",
        entityType: "auth",
        success: false,
        details: { path: req.originalUrl, method: req.method }
      });
      return res.status(401).json({ error: "Не авторизован" });
    }

    if (decoded.sid) {
      const session = await pool.query(
        `
          SELECT id
          FROM user_sessions
          WHERE user_id = $1
            AND refresh_token_hash = $2
            AND is_active = true
            AND revoked_at IS NULL
            AND expires_at > NOW()
          LIMIT 1
        `,
        [user.id, hashSessionToken(decoded.sid)]
      );

      if (!session.rows.length) {
        await recordAuditLog(pool, req, {
          userId: user.id,
          role: user.role,
          action: "AUTH_SESSION_REVOKED",
          entityType: "auth",
          success: false,
          details: { path: req.originalUrl, method: req.method }
        });
        return res.status(401).json({ error: "Не авторизован" });
      }
    }

    req.user = {
      id: user.id,
      name: user.name || decoded.name || "",
      first_name: user.first_name || decoded.first_name || "",
      last_name: user.last_name || decoded.last_name || "",
      email: user.email,
      role: user.role
    };

    await pool.bindRequestContext(req, res, {
      userId: user.id,
      role: user.role
    }, () => {
      (async () => {
        const patientResult = await pool.query("SELECT id FROM patients WHERE user_id = $1 LIMIT 1", [user.id]);
        const doctorResult = await pool.query("SELECT id FROM doctors WHERE user_id = $1 LIMIT 1", [user.id]);

          req.user.patient_id = patientResult.rows[0]?.id || null;
          req.user.doctor_id = doctorResult.rows[0]?.id || null;

          await pool.updateRequestContext({
            patientId: req.user.patient_id,
            doctorId: req.user.doctor_id
          });

          next();
      })().catch(next);
    });
  } catch (err) {
    if (err.name === "TokenExpiredError") {
      await recordAuditLog(pool, req, {
        action: "AUTH_EXPIRED_TOKEN",
        entityType: "auth",
        success: false,
        details: { path: req.originalUrl, method: req.method }
      });
      return res.status(401).json({ error: "Не авторизован" });
    }

    if (err.name === "JsonWebTokenError" || err.name === "NotBeforeError") {
      await recordAuditLog(pool, req, {
        action: "AUTH_INVALID_TOKEN",
        entityType: "auth",
        success: false,
        details: { path: req.originalUrl, method: req.method }
      });
      return res.status(401).json({ error: "Не авторизован" });
    }

    console.error("AUTH ERROR:", err.message);
    return res.status(500).json({ error: "Ошибка сервера" });
  }
};

// ===== ROLE CHECK =====
const checkRole = (roles) => {
  const allowedRoles = Array.isArray(roles) ? roles : [roles];

  return async (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      await recordAuditLog(pool, req, {
        action: "ACCESS_DENIED",
        entityType: "auth",
        success: false,
        details: {
          path: req.originalUrl,
          method: req.method,
          required_roles: allowedRoles
        }
      });
      return res.status(403).json({ error: "Недостаточно прав" });
    }

    next();
  };
};

module.exports = {
  authenticateToken,
  authMiddleware: authenticateToken,
  checkRole,
  requireAdmin: checkRole("admin"),
  requireDoctor: checkRole("doctor"),
  requirePatient: checkRole("patient")
};
