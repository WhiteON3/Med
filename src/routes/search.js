const express = require("express");
const router = express.Router();
const pool = require("../db");
const { authMiddleware } = require("../middleware/auth");
const { cleanText, searchLike, sendSafeError } = require("../utils/security");

const GROUP_LIMIT = 7;
const MAX_QUERY_LENGTH = 120;

router.use(authMiddleware);

async function getContext(userId) {
  const [patientResult, doctorResult] = await Promise.all([
    pool.query("SELECT id FROM patients WHERE user_id = $1 LIMIT 1", [userId]),
    pool.query("SELECT id FROM doctors WHERE user_id = $1 LIMIT 1", [userId])
  ]);

  return {
    patientId: patientResult.rows[0]?.id || null,
    doctorId: doctorResult.rows[0]?.id || null
  };
}

function group(key, label, rows) {
  const items = rows.map((row) => ({
    id: row.id,
    type: key,
    title: row.title || "",
    subtitle: row.subtitle || "",
    meta: row.meta || "",
    url: row.url || "#"
  }));

  return items.length ? { key, label, items } : null;
}

async function searchPatients(role, context, like) {
  if (role === "patient") return [];

  const params = [like, GROUP_LIMIT];
  const scope = [];

  if (role === "doctor") {
    if (!context.doctorId) return [];
    params.push(context.doctorId);
    scope.push(`EXISTS (
      SELECT 1
      FROM appointments da
      WHERE da.patient_id = COALESCE(p.id, 0)
        AND da.doctor_id = $3
    )`);
  }

  const result = await pool.query(
    `
      SELECT
        COALESCE(p.id, u.id) AS id,
        COALESCE(NULLIF(TRIM(CONCAT_WS(' ', NULLIF(u.first_name, ''), NULLIF(u.last_name, ''))), ''), NULLIF(p.name, ''), u.name, u.email, 'Пациент') AS title,
        COALESCE(NULLIF(p.email, ''), u.email, '') AS subtitle,
        COALESCE(NULLIF(p.phone, ''), u.phone, '') AS meta,
        '/patient-details.html?id=' || COALESCE(p.id, u.id) AS url
      FROM users u
      LEFT JOIN patients p ON p.user_id = u.id
      WHERE COALESCE(u.role, 'patient') = 'patient'
        ${scope.length ? `AND ${scope.join(" AND ")}` : ""}
        AND (
          COALESCE(u.name, '') ILIKE $1
          OR COALESCE(u.first_name, '') ILIKE $1
          OR COALESCE(u.last_name, '') ILIKE $1
          OR COALESCE(u.email, '') ILIKE $1
          OR COALESCE(u.phone, '') ILIKE $1
          OR COALESCE(p.name, '') ILIKE $1
          OR COALESCE(p.email, '') ILIKE $1
          OR COALESCE(p.phone, '') ILIKE $1
          OR COALESCE(p.diagnosis, '') ILIKE $1
          OR COALESCE(p.notes, '') ILIKE $1
          OR to_char(u.date_of_birth, 'YYYY-MM-DD') ILIKE $1
        )
      ORDER BY title ASC, id DESC
      LIMIT $2
    `,
    params
  );

  return result.rows;
}

async function searchDoctors(role, context, like) {
  if (role === "patient") return [];

  const params = [like, GROUP_LIMIT];
  const scope = [];

  if (role === "doctor") {
    if (!context.doctorId) return [];
    params.push(context.doctorId);
    scope.push("d.id = $3");
  }

  const result = await pool.query(
    `
      SELECT
        d.id,
        COALESCE(NULLIF(d.name, ''), u.name, d.email, u.email, 'Врач') AS title,
        COALESCE(d.specialization, '') AS subtitle,
        COALESCE(d.status, 'active') AS meta,
        '/doctor-details.html?id=' || d.id AS url
      FROM doctors d
      LEFT JOIN users u ON u.id = d.user_id
      WHERE ${scope.length ? scope.join(" AND ") : "TRUE"}
        AND (
          COALESCE(d.name, '') ILIKE $1
          OR COALESCE(d.email, '') ILIKE $1
          OR COALESCE(d.specialization, '') ILIKE $1
          OR COALESCE(d.status, '') ILIKE $1
          OR COALESCE(d.availability_status, '') ILIKE $1
          OR COALESCE(u.name, '') ILIKE $1
          OR COALESCE(u.email, '') ILIKE $1
        )
      ORDER BY d.id DESC
      LIMIT $2
    `,
    params
  );

  return result.rows;
}

async function searchServices(role, like) {
  const params = [like, GROUP_LIMIT];
  const activeOnly = role !== "admin" ? "AND COALESCE(s.status, 'active') = 'active'" : "";
  const href = role === "patient" ? "/patient-services.html" : "/moneysevice.html";

  const result = await pool.query(
    `
      SELECT
        s.id,
        s.name AS title,
        COALESCE(s.category, 'Услуга') AS subtitle,
        (COALESCE(s.price, 0)::text || ' ' || COALESCE(s.currency, 'RUB')) AS meta,
        $3 || '?service_id=' || s.id AS url
      FROM services s
      WHERE TRUE
        ${activeOnly}
        AND (
          s.name ILIKE $1
          OR COALESCE(s.category, '') ILIKE $1
          OR COALESCE(s.description, '') ILIKE $1
          OR COALESCE(s.requirements, '') ILIKE $1
          OR COALESCE(s.preparation, '') ILIKE $1
          OR COALESCE(s.suitable_for, '') ILIKE $1
          OR COALESCE(s.process, '') ILIKE $1
          OR COALESCE(s.process_description, '') ILIKE $1
          OR EXISTS (
            SELECT 1
            FROM doctor_services ds
            JOIN doctors d ON d.id = ds.doctor_id
            WHERE ds.service_id = s.id
              AND (
                COALESCE(d.name, '') ILIKE $1
                OR COALESCE(d.specialization, '') ILIKE $1
              )
          )
        )
      ORDER BY s.name ASC, s.id DESC
      LIMIT $2
    `,
    [like, GROUP_LIMIT, href]
  );

  return result.rows;
}

async function searchAppointments(role, context, like) {
  const params = [like, GROUP_LIMIT];
  const scope = [];

  if (role === "doctor") {
    if (!context.doctorId) return [];
    params.push(context.doctorId);
    scope.push(`a.doctor_id = $${params.length}`);
  }

  if (role === "patient") {
    if (!context.patientId) return [];
    params.push(context.patientId);
    scope.push(`a.patient_id = $${params.length}`);
  }

  const result = await pool.query(
    `
      SELECT
        a.id,
        ('Запись #' || a.id) AS title,
        (to_char(a.date, 'YYYY-MM-DD') || ' ' || to_char(a.time, 'HH24:MI')) AS subtitle,
        (COALESCE(p.name, pu.name, 'Пациент') || ' · ' || COALESCE(d.name, 'Врач') || ' · ' || COALESCE(s.name, 'Услуга')) AS meta,
        '/appointment-details.html?id=' || a.id AS url
      FROM appointments a
      LEFT JOIN patients p ON p.id = a.patient_id
      LEFT JOIN users pu ON pu.id = p.user_id
      LEFT JOIN doctors d ON d.id = a.doctor_id
      LEFT JOIN services s ON s.id = a.service_id
      WHERE ${scope.length ? scope.join(" AND ") : "TRUE"}
        AND (
          CAST(a.id AS TEXT) ILIKE $1
          OR to_char(a.date, 'YYYY-MM-DD') ILIKE $1
          OR COALESCE(a.status, '') ILIKE $1
          OR COALESCE(a.comment, '') ILIKE $1
          OR COALESCE(p.name, '') ILIKE $1
          OR COALESCE(pu.name, '') ILIKE $1
          OR COALESCE(d.name, '') ILIKE $1
          OR COALESCE(d.specialization, '') ILIKE $1
          OR COALESCE(s.name, '') ILIKE $1
        )
      ORDER BY a.date DESC, a.time DESC, a.id DESC
      LIMIT $2
    `,
    params
  );

  return result.rows;
}

async function searchPayments(role, context, like) {
  if (role === "doctor") return [];

  const params = [like, GROUP_LIMIT];
  const scope = [];

  if (role === "patient") {
    if (!context.patientId) return [];
    params.push(context.patientId);
    scope.push(`pay.patient_id = $${params.length}`);
  }

  const result = await pool.query(
    `
      SELECT
        pay.id,
        ('Платёж #' || pay.id) AS title,
        (COALESCE(pay.status, 'pending') || ' · ' || COALESCE(pay.amount, 0)::text || ' ' || COALESCE(pay.currency, 'RUB')) AS subtitle,
        (COALESCE(pay.patient_name, p.name, pu.name, 'Пациент') || ' · ' || COALESCE(pay.service_name, s.name, 'Услуга')) AS meta,
        '/payment-details.html?id=' || pay.id AS url
      FROM payments pay
      LEFT JOIN patients p ON p.id = pay.patient_id
      LEFT JOIN users pu ON pu.id = p.user_id
      LEFT JOIN appointments a ON a.id = pay.appointment_id
      LEFT JOIN services s ON s.id = COALESCE(pay.service_id, a.service_id)
      WHERE ${scope.length ? scope.join(" AND ") : "TRUE"}
        AND (
          CAST(pay.id AS TEXT) ILIKE $1
          OR CAST(pay.appointment_id AS TEXT) ILIKE $1
          OR COALESCE(pay.status, '') ILIKE $1
          OR COALESCE(pay.payment_method, pay.method, '') ILIKE $1
          OR COALESCE(pay.patient_name, '') ILIKE $1
          OR COALESCE(pay.service_name, '') ILIKE $1
          OR COALESCE(p.name, '') ILIKE $1
          OR COALESCE(pu.name, '') ILIKE $1
          OR COALESCE(pu.email, '') ILIKE $1
          OR COALESCE(s.name, '') ILIKE $1
        )
      ORDER BY pay.created_at DESC, pay.id DESC
      LIMIT $2
    `,
    params
  );

  return result.rows;
}

async function searchDocuments(role, context, like) {
  const params = [like, GROUP_LIMIT];
  const scope = [];

  if (role === "doctor") {
    if (!context.doctorId) return [];
    params.push(context.doctorId);
    scope.push(`(
      md.doctor_id = $${params.length}
      OR EXISTS (
        SELECT 1
        FROM appointments da
        WHERE da.doctor_id = $${params.length}
          AND da.patient_id = md.patient_id
      )
    )`);
  }

  if (role === "patient") {
    if (!context.patientId) return [];
    params.push(context.patientId);
    scope.push(`md.patient_id = $${params.length}`);
  }

  const result = await pool.query(
    `
      SELECT
        md.id,
        COALESCE(NULLIF(md.title, ''), 'Медицинский документ') AS title,
        COALESCE(md.document_type, '') AS subtitle,
        (COALESCE(p.name, pu.name, 'Пациент') || ' · ' || COALESCE(d.name, 'Врач')) AS meta
      FROM medical_documents md
      JOIN patients p ON p.id = md.patient_id
      LEFT JOIN users pu ON pu.id = p.user_id
      LEFT JOIN doctors d ON d.id = md.doctor_id
      WHERE ${scope.length ? scope.join(" AND ") : "TRUE"}
        AND (
          COALESCE(md.title, '') ILIKE $1
          OR COALESCE(md.content, '') ILIKE $1
          OR COALESCE(md.diagnosis, '') ILIKE $1
          OR COALESCE(md.recommendations, '') ILIKE $1
          OR COALESCE(md.document_type, '') ILIKE $1
          OR COALESCE(p.name, '') ILIKE $1
          OR COALESCE(pu.name, '') ILIKE $1
          OR COALESCE(d.name, '') ILIKE $1
        )
      ORDER BY md.created_at DESC, md.id DESC
      LIMIT $2
    `,
    params
  );

  const href = role === "patient"
    ? "/patient-documents.html"
    : role === "doctor"
      ? "/doctor-documents.html"
      : "/documents.html";

  return result.rows.map((row) => ({
    ...row,
    url: `${href}?document_id=${row.id}`
  }));
}

router.get("/", async (req, res) => {
  try {
    const rawQuery = String(req.query.q ?? "");

    if (!rawQuery.trim()) {
      return res.json([]);
    }

    if (rawQuery.length > MAX_QUERY_LENGTH) {
      return res.status(400).json({ error: "Поисковый запрос слишком длинный" });
    }

    const q = cleanText(rawQuery, { max: MAX_QUERY_LENGTH });
    const like = searchLike(q, MAX_QUERY_LENGTH);
    const context = await getContext(req.user.id);
    const role = req.user.role;

    const [
      patients,
      doctors,
      services,
      appointments,
      payments,
      documents
    ] = await Promise.all([
      searchPatients(role, context, like),
      searchDoctors(role, context, like),
      searchServices(role, like),
      searchAppointments(role, context, like),
      searchPayments(role, context, like),
      searchDocuments(role, context, like)
    ]);

    res.json([
      group("patients", "Пациенты", patients),
      group("doctors", "Врачи", doctors),
      group("services", "Услуги", services),
      group("appointments", "Записи", appointments),
      group("payments", "Платежи", payments),
      group("documents", "Документы", documents)
    ].filter(Boolean));
  } catch (err) {
    sendSafeError(res, err, "Ошибка поиска", "GLOBAL SEARCH ERROR:");
  }
});

module.exports = router;
