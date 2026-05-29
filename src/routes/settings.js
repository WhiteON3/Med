const express = require("express");
const bcrypt = require("bcrypt");
const pool = require("../db");
const { authMiddleware, checkRole } = require("../middleware/auth");
const { ensureRoleProfile, normalizeRole, publicUser } = require("../utils/userProfile");
const { recordAuditLog } = require("../utils/auditLog");
const {
  httpError,
  requireEmail,
  requirePhone,
  requireStrongPassword,
  sendSafeError
} = require("../utils/security");

const router = express.Router();

router.use(authMiddleware, checkRole("admin"));

const VALID_DAYS = new Set(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
const CURRENCIES = new Set(["RUB", "USD", "EUR"]);

function clean(value) {
  return String(value || "").trim();
}

function bool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw httpError("Boolean-поле должно быть true или false", 400);
  return value;
}

function parseWorkingDays(value) {
  if (!Array.isArray(value)) return null;

  const days = [...new Set(value.map(clean).filter((day) => VALID_DAYS.has(day)))];
  return days.length ? days : null;
}

function normalizeTime(value) {
  const text = clean(value);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : null;
}

function clinicPayload(row = {}) {
  const workingDays = Array.isArray(row.working_days)
    ? row.working_days
    : ["mon", "tue", "wed", "thu", "fri"];

  return {
    clinicName: row.clinic_name || "WHITE-ONE",
    clinicSubtitle: row.clinic_subtitle || "медицинская клиника",
    clinicDescription: row.clinic_description || "",
    clinicPhone: row.clinic_phone || "",
    clinicEmail: row.clinic_email || "",
    clinicAddress: row.clinic_address || "",
    clinicSite: row.clinic_site || "",
    theme: row.theme || "light",
    accent: row.accent || "#2f8cff",
    currency: row.currency || "RUB",
    workdayStart: row.workday_start || "09:00",
    workdayEnd: row.workday_end || "18:00",
    workingDays,
    notificationsEnabled: row.notifications_enabled !== false,
    emailNotifications: row.email_notifications !== false,
    smsNotifications: row.sms_notifications === true,
    appointmentReminders: row.appointment_reminders !== false,
    patientSelfBooking: row.patient_self_booking !== false,
    patientCanCancel: row.patient_can_cancel !== false,
    doctorCanComplete: row.doctor_can_complete !== false,
    strictRoleCheck: row.strict_role_check !== false
  };
}

async function loadClinicSettings(client = pool) {
  const result = await client.query(`
    SELECT
      clinic_name,
      clinic_subtitle,
      clinic_description,
      clinic_phone,
      clinic_email,
      clinic_address,
      clinic_site,
      theme,
      accent,
      currency,
      to_char(workday_start, 'HH24:MI') AS workday_start,
      to_char(workday_end, 'HH24:MI') AS workday_end,
      working_days,
      notifications_enabled,
      email_notifications,
      sms_notifications,
      appointment_reminders,
      patient_self_booking,
      patient_can_cancel,
      doctor_can_complete,
      strict_role_check
    FROM clinic_settings
    WHERE id = 1
  `);

  return clinicPayload(result.rows[0]);
}

async function loadAdminProfile(userId) {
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
        role,
        to_char(created_at, 'YYYY-MM-DD') AS created_at
      FROM users
      WHERE id = $1
      LIMIT 1
    `,
    [userId]
  );

  return result.rows[0] ? publicUser(result.rows[0]) : null;
}

router.get("/admin-profile", async (req, res) => {
  try {
    const profile = await loadAdminProfile(req.user.id);
    if (!profile) return res.status(404).json({ error: "Профиль администратора не найден" });

    res.json(profile);
  } catch (err) {
    sendSafeError(res, err, "Не удалось загрузить профиль администратора", "ADMIN PROFILE LOAD ERROR:");
  }
});

router.put("/admin-profile", async (req, res) => {
  const client = await pool.connect();

  try {
    const email = requireEmail(req.body.email);
    const phone = requirePhone(req.body.phone);

    await client.query("BEGIN");

    const duplicate = await client.query(
      "SELECT id FROM users WHERE email = $1 AND id <> $2 LIMIT 1",
      [email, req.user.id]
    );

    if (duplicate.rows.length) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Пользователь с таким email уже существует" });
    }

    await client.query(
      `
        UPDATE users
        SET email = $1,
            phone = $2
        WHERE id = $3
      `,
      [email, phone, req.user.id]
    );

    await client.query("COMMIT");

    const profile = await loadAdminProfile(req.user.id);
    res.json(profile);
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Не удалось сохранить профиль администратора", "ADMIN PROFILE UPDATE ERROR:");
  } finally {
    client.release();
  }
});

router.put("/password", async (req, res) => {
  try {
    const currentPassword = String(req.body.current_password || "");
    let newPassword = String(req.body.new_password || "");
    const confirmPassword = String(req.body.confirm_password || "");

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({ error: "Заполните все поля" });
    }

    newPassword = requireStrongPassword(newPassword, "Новый пароль");

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: "Новые пароли не совпадают" });
    }

    const result = await pool.query("SELECT password FROM users WHERE id = $1 LIMIT 1", [req.user.id]);
    if (!result.rows.length) return res.status(404).json({ error: "Пользователь не найден" });

    const isMatch = await bcrypt.compare(currentPassword, result.rows[0].password);
    if (!isMatch) {
      await recordAuditLog(pool, req, {
        action: "settings.password_failed",
        entityType: "user",
        entityId: req.user.id
      });
      return res.status(400).json({ error: "Текущий пароль неверный" });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await pool.query("UPDATE users SET password = $1 WHERE id = $2", [hashedPassword, req.user.id]);
    await recordAuditLog(pool, req, {
      action: "settings.password_changed",
      entityType: "user",
      entityId: req.user.id
    });

    res.json({ message: "Пароль изменён" });
  } catch (err) {
    sendSafeError(res, err, "Не удалось изменить пароль", "PASSWORD UPDATE ERROR:");
  }
});

router.get("/users", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        id,
        name,
        first_name,
        last_name,
        to_char(date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
        email,
        phone,
        role,
        to_char(created_at, 'YYYY-MM-DD') AS created_at
      FROM users
      ORDER BY id DESC
    `);

    res.json(result.rows.map(publicUser));
  } catch (err) {
    sendSafeError(res, err, "Не удалось загрузить пользователей", "SETTINGS USERS LOAD ERROR:");
  }
});

router.put("/users/:id/role", async (req, res) => {
  const client = await pool.connect();

  try {
    const userId = Number(req.params.id);
    const role = normalizeRole(req.body.role, "");

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: "Некорректный пользователь" });
    }

    if (!role) {
      return res.status(400).json({ error: "Недопустимая роль" });
    }

    await client.query("BEGIN");

    const current = await client.query("SELECT id, role FROM users WHERE id = $1 FOR UPDATE", [userId]);
    if (!current.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Пользователь не найден" });
    }

    if (current.rows[0].role === "admin" && role !== "admin") {
      const admins = await client.query("SELECT COUNT(*)::int AS count FROM users WHERE role = 'admin'");
      if (admins.rows[0].count <= 1) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Нельзя оставить систему без администратора" });
      }
    }

    await client.query("UPDATE users SET role = $1 WHERE id = $2", [role, userId]);
    await ensureRoleProfile(client, userId, role);
    await recordAuditLog(client, req, {
      action: "ROLE_CHANGED",
      entityType: "user",
      entityId: userId,
      details: {
        target_user_id: userId,
        old_role: current.rows[0].role,
        new_role: role,
        changed_by_user_id: req.user.id
      }
    });

    const updated = await client.query(
      `
        SELECT
          id,
          name,
          first_name,
          last_name,
          to_char(date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
          email,
          phone,
          role,
          to_char(created_at, 'YYYY-MM-DD') AS created_at
        FROM users
        WHERE id = $1
      `,
      [userId]
    );

    await client.query("COMMIT");
    res.json(publicUser(updated.rows[0]));
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Не удалось изменить роль", "ROLE UPDATE ERROR:");
  } finally {
    client.release();
  }
});

router.post("/users/:id/logout-all", async (req, res) => {
  const client = await pool.connect();

  try {
    const userId = Number(req.params.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: "Некорректный пользователь" });
    }

    await client.query("BEGIN");

    const target = await client.query("SELECT id FROM users WHERE id = $1 LIMIT 1", [userId]);
    if (!target.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Пользователь не найден" });
    }

    await client.query(
      `
        UPDATE user_sessions
        SET revoked_at = NOW(),
            is_active = false
        WHERE user_id = $1
          AND revoked_at IS NULL
      `,
      [userId]
    );
    await client.query("UPDATE users SET token_version = token_version + 1 WHERE id = $1", [userId]);
    await recordAuditLog(client, req, {
      action: "SESSIONS_REVOKED",
      entityType: "user",
      entityId: userId,
      details: {
        target_user_id: userId,
        changed_by_user_id: req.user.id
      }
    });

    await client.query("COMMIT");
    res.json({ message: "Сессии пользователя завершены" });
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Не удалось завершить сессии", "ADMIN LOGOUT ALL ERROR:");
  } finally {
    client.release();
  }
});

router.get("/clinic", async (req, res) => {
  try {
    res.json(await loadClinicSettings());
  } catch (err) {
    sendSafeError(res, err, "Не удалось загрузить настройки клиники", "CLINIC SETTINGS LOAD ERROR:");
  }
});

router.put("/clinic", async (req, res) => {
  try {
    const workdayStart = normalizeTime(req.body.workdayStart);
    const workdayEnd = normalizeTime(req.body.workdayEnd);
    const workingDays = parseWorkingDays(req.body.workingDays);
    const currency = CURRENCIES.has(clean(req.body.currency)) ? clean(req.body.currency) : "RUB";
    const theme = ["light", "dark"].includes(clean(req.body.theme)) ? clean(req.body.theme) : "light";

    if (!workdayStart || !workdayEnd || workdayStart >= workdayEnd || !workingDays) {
      return res.status(400).json({ error: "Проверьте рабочее время клиники" });
    }

    const clinicEmailRaw = clean(req.body.clinicEmail);
    const clinicEmail = clinicEmailRaw ? requireEmail(clinicEmailRaw, "Неверный email клиники") : "";
    const clinicPhone = requirePhone(req.body.clinicPhone, "Неверный телефон клиники");

    await pool.query(
      `
        INSERT INTO clinic_settings (
          id,
          clinic_name,
          clinic_subtitle,
          clinic_description,
          clinic_phone,
          clinic_email,
          clinic_address,
          clinic_site,
          theme,
          accent,
          currency,
          workday_start,
          workday_end,
          working_days,
          notifications_enabled,
          email_notifications,
          sms_notifications,
          appointment_reminders,
          patient_self_booking,
          patient_can_cancel,
          doctor_can_complete,
          strict_role_check,
          updated_at
        )
        VALUES (
          1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
          $11::time, $12::time, $13::jsonb, $14, $15, $16, $17, $18, $19, $20, $21, NOW()
        )
        ON CONFLICT (id) DO UPDATE
        SET clinic_name = EXCLUDED.clinic_name,
            clinic_subtitle = EXCLUDED.clinic_subtitle,
            clinic_description = EXCLUDED.clinic_description,
            clinic_phone = EXCLUDED.clinic_phone,
            clinic_email = EXCLUDED.clinic_email,
            clinic_address = EXCLUDED.clinic_address,
            clinic_site = EXCLUDED.clinic_site,
            theme = EXCLUDED.theme,
            accent = EXCLUDED.accent,
            currency = EXCLUDED.currency,
            workday_start = EXCLUDED.workday_start,
            workday_end = EXCLUDED.workday_end,
            working_days = EXCLUDED.working_days,
            notifications_enabled = EXCLUDED.notifications_enabled,
            email_notifications = EXCLUDED.email_notifications,
            sms_notifications = EXCLUDED.sms_notifications,
            appointment_reminders = EXCLUDED.appointment_reminders,
            patient_self_booking = EXCLUDED.patient_self_booking,
            patient_can_cancel = EXCLUDED.patient_can_cancel,
            doctor_can_complete = EXCLUDED.doctor_can_complete,
            strict_role_check = EXCLUDED.strict_role_check,
            updated_at = NOW()
      `,
      [
        clean(req.body.clinicName) || "WHITE-ONE",
        clean(req.body.clinicSubtitle) || "медицинская клиника",
        clean(req.body.clinicDescription),
        clinicPhone || "",
        clinicEmail,
        clean(req.body.clinicAddress),
        clean(req.body.clinicSite),
        theme,
        /^#[0-9a-fA-F]{6}$/.test(clean(req.body.accent)) ? clean(req.body.accent) : "#2f8cff",
        currency,
        workdayStart,
        workdayEnd,
        JSON.stringify(workingDays),
        bool(req.body.notificationsEnabled, true),
        bool(req.body.emailNotifications, true),
        bool(req.body.smsNotifications, false),
        bool(req.body.appointmentReminders, true),
        bool(req.body.patientSelfBooking, true),
        bool(req.body.patientCanCancel, true),
        bool(req.body.doctorCanComplete, true),
        bool(req.body.strictRoleCheck, true)
      ]
    );

    await recordAuditLog(pool, req, {
      action: "settings.clinic_updated",
      entityType: "clinic_settings",
      entityId: 1,
      details: { clinic_email: clinicEmail, currency, theme }
    });

    res.json(await loadClinicSettings());
  } catch (err) {
    sendSafeError(res, err, "Не удалось сохранить настройки клиники", "CLINIC SETTINGS UPDATE ERROR:");
  }
});

module.exports = router;
