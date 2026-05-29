const express = require("express");
const router = express.Router();
const pool = require("../db");
const { authMiddleware } = require("../middleware/auth");
const { getAvailableSlots } = require("../utils/doctorSchedule");
const {
  doctorAvailableWhere,
  refreshExpiredDoctorAvailability,
  withAvailabilityLabel
} = require("../utils/doctorAvailability");
const {
  cleanText,
  httpError,
  limitOffset,
  requireIsoDate,
  requirePositiveInt,
  searchLike,
  sendSafeError,
  toPositiveInt
} = require("../utils/security");

router.get("/", authMiddleware, async (req, res) => {
  try {
    await refreshExpiredDoctorAvailability();

    const params = [];
    const where = [];
    const role = req.user.role;
    const search = searchLike(req.query.search || req.query.q, 80);

    if (role === "patient") {
      where.push(doctorAvailableWhere("d"));
    }

    if (role === "doctor") {
      params.push(req.user.id);
      where.push(`d.user_id = $${params.length}`);
    }

    if (req.query.service_id && req.query.service_id !== "all") {
      const serviceId = toPositiveInt(req.query.service_id);
      if (!serviceId) throw httpError("Некорректная услуга", 400);
      params.push(serviceId);
      where.push(`EXISTS (
        SELECT 1 FROM doctor_services fds
        WHERE fds.doctor_id = d.id
          AND fds.service_id = $${params.length}
      )`);
    }

    const status = cleanText(req.query.status || "").toLowerCase();
    if (status && status !== "all") {
      if (!["active", "inactive"].includes(status)) throw httpError("Некорректный статус врача", 400);
      params.push(status);
      where.push(`COALESCE(d.status, 'active') = $${params.length}`);
    }

    if (search) {
      params.push(search);
      where.push(`(
        COALESCE(d.name, '') ILIKE $${params.length}
        OR COALESCE(d.email, '') ILIKE $${params.length}
        OR COALESCE(d.specialization, '') ILIKE $${params.length}
        OR COALESCE(d.status, '') ILIKE $${params.length}
        OR COALESCE(d.availability_status, '') ILIKE $${params.length}
        OR EXISTS (
          SELECT 1
          FROM doctor_services sds
          JOIN services s ON s.id = sds.service_id
          WHERE sds.doctor_id = d.id
            AND s.name ILIKE $${params.length}
        )
      )`);
    }

    const { limit, offset } = limitOffset(req.query, { defaultLimit: 100, maxLimit: 200 });
    params.push(limit);
    const limitIndex = params.length;
    params.push(offset);
    const offsetIndex = params.length;

    const result = await pool.query(
      `
        SELECT
          d.*,
          to_char(d.inactive_until, 'YYYY-MM-DD') AS inactive_until,
          u.email AS user_email,
          u.role AS user_role,
          COALESCE(array_remove(array_agg(ds.service_id), NULL), ARRAY[]::integer[]) AS service_ids,
          COALESCE(string_agg(s.name, ', ' ORDER BY s.name), '') AS services
        FROM doctors d
        LEFT JOIN users u ON u.id = d.user_id
        LEFT JOIN doctor_services ds ON ds.doctor_id = d.id
        LEFT JOIN services s ON s.id = ds.service_id
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        GROUP BY d.id, u.email, u.role
        ORDER BY d.id DESC
        LIMIT $${limitIndex} OFFSET $${offsetIndex}
      `,
      params
    );

    res.json(result.rows.map(withAvailabilityLabel));
  } catch (err) {
    sendSafeError(res, err, "Ошибка сервера", "GET DOCTORS SEARCH ERROR:");
  }
});

router.get("/:doctorId/available-slots", authMiddleware, async (req, res) => {
  try {
    const doctorId = requirePositiveInt(req.params.doctorId, "Некорректный врач");
    const serviceId = requirePositiveInt(req.query.service_id, "Некорректная услуга");
    const date = requireIsoDate(req.query.date, "Некорректная дата");
    await refreshExpiredDoctorAvailability();
    const slots = await getAvailableSlots({ doctorId, serviceId, date });
    res.json(slots);
  } catch (err) {
    sendSafeError(res, err, "Ошибка при загрузке свободных слотов", "GET AVAILABLE SLOTS ERROR:");
  }
});

module.exports = router;
