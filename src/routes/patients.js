const express = require("express");
const router = express.Router();
const pool = require("../db");
const { authMiddleware, checkRole } = require("../middleware/auth");
const { recordAuditLog } = require("../utils/auditLog");
const { decryptFields, decryptRows, encryptText } = require("../utils/encryption");
const { validatePersonName } = require("../utils/userProfile");
const {
  assertInSet,
  cleanText,
  limitOffset,
  requireEmail,
  requirePhone,
  requirePositiveInt,
  searchLike,
  sendSafeError
} = require("../utils/security");

router.use(authMiddleware);

const PATIENT_STATUSES = new Set(["active", "inactive"]);
const PATIENT_ENCRYPTED_FIELDS = ["diagnosis", "notes"];

// ================= CREATE =================
router.post("/", checkRole("admin"), async (req, res) => {
  try {
    const { name, age, diagnosis, notes } = req.body;
    const email = requireEmail(req.body.email);
    const phone = requirePhone(req.body.phone);
    const patientName = name ? validatePersonName(name, "Имя пациента") : { ok: true, value: "" };

    if (!patientName.ok) {
      return res.status(400).json({ error: patientName.message });
    }

    const normalizedAge = age === undefined || age === "" ? null : Number(age);
    if (normalizedAge !== null && (!Number.isInteger(normalizedAge) || normalizedAge < 0 || normalizedAge > 130)) {
      return res.status(400).json({ error: "Некорректный возраст" });
    }

    // ищем пользователя
    const userRes = await pool.query(
      "SELECT id, name, email, role FROM users WHERE email = $1",
      [email]
    );

    if (userRes.rows.length === 0) {
      return res.status(400).json({ error: "Пользователь не найден" });
    }

    const user = userRes.rows[0];
    if (user.role !== "patient") {
      return res.status(400).json({ error: "Пользователь не является пациентом" });
    }

    const existingPatient = await pool.query(
      "SELECT id FROM patients WHERE user_id = $1 LIMIT 1",
      [user.id]
    );

    if (existingPatient.rows.length) {
      return res.status(409).json({ error: "Профиль пациента уже существует" });
    }

    const result = await pool.query(
      `INSERT INTO patients 
      (name, email, phone, age, diagnosis, notes, created_by, user_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *`,
      [
        patientName.value || user.name || user.email,
        user.email,
        phone,
        normalizedAge,
        encryptText(diagnosis || null),
        encryptText(notes || null),
        req.user.id,
        user.id
      ]
    );

    await recordAuditLog(pool, req, {
      action: "patient.created",
      entityType: "patient",
      entityId: result.rows[0].id,
      details: { user_id: user.id, email: user.email }
    });

    res.json(decryptFields(result.rows[0], PATIENT_ENCRYPTED_FIELDS));

  } catch (err) {
    sendSafeError(res, err, "Ошибка сервера", "CREATE PATIENT ERROR:");
  }
});


// ================= GET ALL =================
router.get("/", async (req, res) => {
  try {
    if (req.user.role === "patient") {
      return res.status(403).json({ error: "Недостаточно прав" });
    }

    const params = [];
    const where = ["COALESCE(u.role, 'patient') = 'patient'"];
    const search = searchLike(req.query.search || req.query.q, 80);
    const status = cleanText(req.query.status || "").toLowerCase();

    if (req.user.role === "doctor") {
      const doctor = await pool.query("SELECT id FROM doctors WHERE user_id = $1 LIMIT 1", [req.user.id]);
      if (!doctor.rows.length) return res.json([]);
      params.push(doctor.rows[0].id);
      where.push(`EXISTS (
        SELECT 1
        FROM appointments a
        WHERE a.patient_id = p.id
          AND a.doctor_id = $${params.length}
      )`);
    }

    if (search) {
      params.push(search);
      where.push(`(
        COALESCE(u.name, '') ILIKE $${params.length}
        OR COALESCE(u.first_name, '') ILIKE $${params.length}
        OR COALESCE(u.last_name, '') ILIKE $${params.length}
        OR COALESCE(u.email, '') ILIKE $${params.length}
        OR COALESCE(u.phone, '') ILIKE $${params.length}
        OR COALESCE(p.name, '') ILIKE $${params.length}
        OR COALESCE(p.email, '') ILIKE $${params.length}
        OR COALESCE(p.phone, '') ILIKE $${params.length}
        OR COALESCE(p.diagnosis, '') ILIKE $${params.length}
        OR COALESCE(p.notes, '') ILIKE $${params.length}
        OR to_char(u.date_of_birth, 'YYYY-MM-DD') ILIKE $${params.length}
      )`);
    }

    if (PATIENT_STATUSES.has(status)) {
      params.push(status);
      where.push(`COALESCE(p.status, 'active') = $${params.length}`);
    }

    const { limit, offset } = limitOffset(req.query, { defaultLimit: 100, maxLimit: 200 });
    params.push(limit);
    const limitIndex = params.length;
    params.push(offset);
    const offsetIndex = params.length;

    const result = await pool.query(
      `
        SELECT 
          u.id as user_id,
          p.id as patient_id,
          p.id as id,
          CASE
            WHEN NULLIF(TRIM(u.name), '') IS NOT NULL THEN u.name
            WHEN NULLIF(TRIM(p.name), '') IS NOT NULL THEN p.name
            ELSE split_part(u.email, '@', 1)
          END as name,
          COALESCE(NULLIF(u.first_name, ''), split_part(TRIM(COALESCE(u.name, p.name, '')), ' ', 1)) AS first_name,
          COALESCE(NULLIF(u.last_name, ''), NULLIF(TRIM(regexp_replace(TRIM(COALESCE(u.name, p.name, '')), '^\\S+\\s*', '')), '')) AS last_name,
          u.email,
          COALESCE(NULLIF(p.phone, ''), u.phone, '') AS phone,
          to_char(u.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
          p.age,
          p.diagnosis,
          p.notes,
          COALESCE(p.status, 'active') as status,
          COALESCE(u.role, 'patient') as role,
          to_char(COALESCE(p.created_at, u.created_at), 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at
        FROM users u
        LEFT JOIN patients p ON p.user_id = u.id
        WHERE ${where.join(" AND ")}
        ORDER BY u.id DESC
        LIMIT $${limitIndex} OFFSET $${offsetIndex}
      `,
      params
    );

    res.json(decryptRows(result.rows, PATIENT_ENCRYPTED_FIELDS));

  } catch (err) {
    sendSafeError(res, err, "Ошибка сервера", "GET PATIENTS ERROR:");
  }
});


// ================= GET ONE =================
router.get("/:id", checkRole("admin"), async (req, res) => {
  try {
    const id = requirePositiveInt(req.params.id, "Некорректный пациент");

    const result = await pool.query(
      "SELECT * FROM patients WHERE id = $1",
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Пациент не найден" });
    }

    res.json(decryptFields(result.rows[0], PATIENT_ENCRYPTED_FIELDS));

  } catch (err) {
    sendSafeError(res, err, "Ошибка сервера", "GET PATIENT ERROR:");
  }
});


// ================= UPDATE =================
router.put("/:id", checkRole("admin"), async (req, res) => {
  try {
    const id = requirePositiveInt(req.params.id, "Некорректный пациент");
    const { name, age, diagnosis, notes, status } = req.body;
    const patientStatus = assertInSet(status || "active", PATIENT_STATUSES, "Некорректный статус пациента");
    const patientName = validatePersonName(name, "Имя пациента");

    if (!patientName.ok) {
      return res.status(400).json({ error: patientName.message });
    }

    const normalizedAge = age === undefined || age === "" ? null : Number(age);
    if (normalizedAge !== null && (!Number.isInteger(normalizedAge) || normalizedAge < 0 || normalizedAge > 130)) {
      return res.status(400).json({ error: "Некорректный возраст" });
    }

    const result = await pool.query(
      `UPDATE patients 
         SET name=$1, age=$2, diagnosis=$3, notes=$4, status=$5, updated_at=NOW()
         WHERE id=$6
         RETURNING *`,
      [patientName.value, normalizedAge, encryptText(diagnosis || null), encryptText(notes || null), patientStatus, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Не найдено" });
    }

    await recordAuditLog(pool, req, {
      action: "patient.updated",
      entityType: "patient",
      entityId: id,
      details: { status: patientStatus }
    });

    res.json(decryptFields(result.rows[0], PATIENT_ENCRYPTED_FIELDS));

  } catch (err) {
    sendSafeError(res, err, "Ошибка сервера", "UPDATE PATIENT ERROR:");
  }
});


// ================= DELETE =================
router.delete("/:id", checkRole("admin"), async (req, res) => {
  try {
    const id = requirePositiveInt(req.params.id, "Некорректный пациент");

    const result = await pool.query(
      "DELETE FROM patients WHERE id = $1 RETURNING *",
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Не найдено" });
    }

    await recordAuditLog(pool, req, {
      action: "patient.deleted",
      entityType: "patient",
      entityId: id
    });

    res.json({ message: "Удалено" });

  } catch (err) {
    sendSafeError(res, err, "Ошибка сервера", "DELETE PATIENT ERROR:");
  }
});


module.exports = router;
