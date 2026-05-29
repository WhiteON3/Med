const express = require("express");
const router = express.Router();
const pool = require("../db");
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const { authMiddleware } = require("../middleware/auth");
const {
  buildFullName,
  ensureRoleProfile,
  normalizeRole,
  publicUser,
  splitLegacyName,
  validateDateOfBirth,
  validatePersonName
} = require("../utils/userProfile");
const { recordAuditLog } = require("../utils/auditLog");
const { hashSessionToken, jwtExpiryDate } = require("../utils/sessionSecurity");
const { exportAllData } = require("../utils/exportData");
const {
  requireEmail,
  requireStrongPassword,
  sendSafeError
} = require("../utils/security");

if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET не задан");
}

const DUMMY_PASSWORD_HASH = bcrypt.hashSync("invalid-password-0", 10);
const LOGIN_ERROR = "Неверный email или пароль";
const MAX_FAILED_LOGIN_ATTEMPTS = Number(process.env.LOGIN_LOCK_ATTEMPTS || 5);
const LOCK_MINUTES = Number(process.env.LOGIN_LOCK_MINUTES || 15);

function consentAccepted(value) {
  return value === true || value === "true" || value === "1" || value === "on";
}

function requestIp(req) {
  return String(
    req?.headers?.["x-forwarded-for"]?.split(",")[0] ||
      req?.ip ||
      req?.socket?.remoteAddress ||
      ""
  ).slice(0, 64);
}

function requestUserAgent(req) {
  return String(req?.headers?.["user-agent"] || "").slice(0, 500);
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => {
    void recordAuditLog(pool, req, {
      action: "LOGIN_RATE_LIMITED",
      entityType: "auth",
      success: false,
      details: { email: req.body?.email, path: req.originalUrl }
    });
    return res.status(429).json({
      error: "Слишком много попыток входа. Попробуйте позже."
    });
  }
});

/* ================= РЕГИСТРАЦИЯ ================= */
router.post("/register", async (req, res) => {
  let client;
  let transactionStarted = false;

  try {
    const legacyName = splitLegacyName(req.body.name);
    const firstNameRaw = req.body.first_name ?? legacyName.first_name;
    const lastNameRaw = req.body.last_name ?? legacyName.last_name;
    const firstName = validatePersonName(firstNameRaw, "Имя");
    const lastName = validatePersonName(lastNameRaw, "Фамилия");
    const birthDate = validateDateOfBirth(req.body.date_of_birth);
    const email = requireEmail(req.body.email);
    const password = requireStrongPassword(req.body.password);
    const hasConsent = consentAccepted(req.body.consent_to_personal_data);
    const role = "patient";

    if (!firstName.ok) {
      return res.status(400).json({ error: firstName.message });
    }

    if (!lastName.ok) {
      return res.status(400).json({ error: lastName.message });
    }

    if (!birthDate.ok) {
      return res.status(400).json({ error: birthDate.message });
    }

    if (!hasConsent) {
      return res.status(400).json({ error: "Необходимо согласие на обработку персональных данных" });
    }

    client = await pool.connect();

    // проверка существования
    const userCheck = await client.query(
      "SELECT id FROM users WHERE email = $1",
      [email]
    );

    if (userCheck.rows.length > 0) {
      return res.status(400).json({ error: "Пользователь уже существует" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const name = buildFullName(firstName.value, lastName.value);

    await client.query("BEGIN");
    transactionStarted = true;

    // создаем пользователя
    const result = await client.query(
      `INSERT INTO users (
         name,
         first_name,
         last_name,
         date_of_birth,
         email,
         password,
         role,
         consent_to_personal_data,
         consent_date,
         consent_ip,
         consent_user_agent
       )
       VALUES ($1, $2, $3, $4::date, $5, $6, $7, true, NOW(), $8, $9)
       RETURNING
         id,
         name,
         first_name,
         last_name,
         to_char(date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
         email,
         phone,
         role,
         to_char(created_at, 'YYYY-MM-DD') AS created_at`,
      [
        name,
        firstName.value,
        lastName.value,
        birthDate.value,
        email,
        hashedPassword,
        role,
        requestIp(req),
        requestUserAgent(req)
      ]
    );

    const user = result.rows[0];

    await pool.applySessionContext(client, {
      userId: user.id,
      role
    });

    await ensureRoleProfile(client, user.id, role);

    await recordAuditLog(client, req, {
      userId: user.id,
      role: user.role,
      action: "auth.register",
      entityType: "user",
      entityId: user.id,
      details: { email: user.email, role: user.role }
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json(publicUser(user));
    void exportAllData().catch((exportErr) => {
      console.error("[export] WHITEONE update after registration failed:", exportErr.message);
    });

  } catch (err) {
    if (client && transactionStarted) await client.query("ROLLBACK");
    if (err.code === "23505") {
      return res.status(400).json({ error: "Пользователь уже существует" });
    }
    sendSafeError(res, err, "Ошибка сервера", "REGISTER ERROR:");
  } finally {
    if (client) {
      await pool.applySessionContext(client, {}).catch(() => {});
      client.release();
    }
  }
});

/* ================= ЛОГИН ================= */
router.post("/login", loginLimiter, async (req, res) => {
  try {
    const email = requireEmail(req.body.email, "Введите email");
    const password = String(req.body.password || "");

    if (!password) {
      return res.status(400).json({ error: "Введите пароль" });
    }

    const result = await pool.query(
      `
        SELECT
          id,
          name,
          first_name,
          last_name,
          to_char(date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
          email,
          phone,
          password,
          role,
          failed_login_attempts,
          locked_until,
          token_version,
          to_char(created_at, 'YYYY-MM-DD') AS created_at
        FROM users
        WHERE email = $1
      `,
      [email]
    );

    const user = result.rows[0];
    if (user?.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      await recordAuditLog(pool, req, {
        userId: user.id,
        role: user.role,
        action: "LOGIN_LOCKED",
        entityType: "auth",
        entityId: user.id,
        success: false,
        details: { email }
      });
      return res.status(429).json({
        error: "Слишком много попыток входа. Попробуйте позже."
      });
    }

    const isMatch = await bcrypt.compare(password, user?.password || DUMMY_PASSWORD_HASH);

    if (!user || !isMatch) {
      let lockApplied = false;
      if (user) {
        const updated = await pool.query(
          `
            UPDATE users
            SET failed_login_attempts = failed_login_attempts + 1,
                last_failed_login_at = NOW(),
                locked_until = CASE
                  WHEN failed_login_attempts + 1 >= $2
                  THEN NOW() + ($3::text || ' minutes')::interval
                  ELSE locked_until
                END
            WHERE id = $1
            RETURNING failed_login_attempts, locked_until
          `,
          [user.id, MAX_FAILED_LOGIN_ATTEMPTS, LOCK_MINUTES]
        );
        lockApplied = Boolean(updated.rows[0]?.locked_until);
      }

      await recordAuditLog(pool, req, {
        userId: user?.id || null,
        role: user?.role || null,
        action: "LOGIN_FAILED",
        entityType: "auth",
        success: false,
        details: { email }
      });

      if (lockApplied) {
        await recordAuditLog(pool, req, {
          userId: user.id,
          role: user.role,
          action: "ACCOUNT_LOCKED",
          entityType: "user",
          entityId: user.id,
          success: false,
          details: { email, lock_minutes: LOCK_MINUTES }
        });
      }

      return res.status(401).json({ error: LOGIN_ERROR });
    }

    const safeUser = publicUser(user);

    if (!normalizeRole(user.role, "")) {
      await recordAuditLog(pool, req, {
        userId: user.id,
        role: user.role,
        action: "LOGIN_INVALID_ROLE",
        entityType: "user",
        entityId: user.id,
        success: false,
        details: { email }
      });
      return res.status(403).json({ error: "Недостаточно прав" });
    }

    const sessionId = crypto.randomUUID();
    const token = jwt.sign(
      {
        id: user.id,
        role: user.role,
        token_version: Number(user.token_version || 0),
        sid: sessionId
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || "1h" }
    );

    await pool.query(
      `
        UPDATE users
        SET failed_login_attempts = 0,
            locked_until = NULL,
            last_failed_login_at = NULL
        WHERE id = $1
      `,
      [user.id]
    );

    await pool.query(
      `
        INSERT INTO user_sessions (
          user_id,
          refresh_token_hash,
          ip_address,
          user_agent,
          expires_at,
          is_active
        )
        VALUES ($1, $2, $3, $4, $5, true)
      `,
      [
        user.id,
        hashSessionToken(sessionId),
        req.headers?.["x-forwarded-for"]?.split(",")[0] || req.ip || req.socket?.remoteAddress || "",
        req.headers?.["user-agent"] || "",
        jwtExpiryDate()
      ]
    );

    await recordAuditLog(pool, req, {
      userId: user.id,
      role: user.role,
      action: "LOGIN_SUCCESS",
      entityType: "user",
      entityId: user.id,
      details: { email: user.email, role: user.role }
    });

    res.json({
      token,
      user: safeUser
    });

  } catch (err) {
    sendSafeError(res, err, "Ошибка сервера", "LOGIN ERROR:");
  }
});

router.post("/logout", authMiddleware, async (req, res) => {
  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice("Bearer ".length).trim() : "";
    const decoded = token ? jwt.decode(token) : null;

    if (decoded?.sid) {
      await pool.query(
        `
          UPDATE user_sessions
          SET revoked_at = NOW(),
              is_active = false
          WHERE user_id = $1
            AND refresh_token_hash = $2
            AND revoked_at IS NULL
        `,
        [req.user.id, hashSessionToken(decoded.sid)]
      );
    }

    await recordAuditLog(pool, req, {
      action: "LOGOUT",
      entityType: "user",
      entityId: req.user.id
    });

    res.json({ message: "Сессия завершена" });
  } catch (err) {
    sendSafeError(res, err, "Ошибка сервера", "LOGOUT ERROR:");
  }
});

router.post("/logout-all", authMiddleware, async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query(
      `
        UPDATE user_sessions
        SET revoked_at = NOW(),
            is_active = false
        WHERE user_id = $1
          AND revoked_at IS NULL
      `,
      [req.user.id]
    );
    await client.query(
      "UPDATE users SET token_version = token_version + 1 WHERE id = $1",
      [req.user.id]
    );
    await recordAuditLog(client, req, {
      action: "SESSIONS_REVOKED",
      entityType: "user",
      entityId: req.user.id,
      details: { target_user_id: req.user.id }
    });
    await client.query("COMMIT");
    res.json({ message: "Все сессии завершены" });
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка сервера", "LOGOUT ALL ERROR:");
  } finally {
    client.release();
  }
});

module.exports = router;
