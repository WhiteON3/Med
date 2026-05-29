const express = require("express");
const router = express.Router();
const pool = require("../db");
const { authMiddleware, checkRole } = require("../middleware/auth");
const {
  doctorAvailableWhere,
  refreshExpiredDoctorAvailability,
  withAvailabilityLabel
} = require("../utils/doctorAvailability");
const { recordAuditLog } = require("../utils/auditLog");
const {
  cleanText,
  limitOffset,
  normalizeSort,
  nullableText,
  searchLike,
  sendSafeError
} = require("../utils/security");

const SERVICE_STATUSES = new Set(["active", "inactive"]);
const SERVICE_CURRENCIES = new Set(["RUB", "USD", "EUR"]);

const SERVICE_COLUMNS = `
  s.id,
  s.name,
  s.category,
  s.description,
  s.requirements,
  s.preparation,
  s.suitable_for,
  COALESCE(s.process, s.process_description) AS process,
  COALESCE(s.process_description, s.process) AS process_description,
  s.price::float AS price,
  COALESCE(s.currency, 'RUB') AS currency,
  COALESCE(s.duration, 30)::int AS duration,
  COALESCE(s.status, 'active') AS status,
  s.created_at,
  s.updated_at
`;

function serviceId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function normalizeCurrency(value) {
  return cleanText(value || "RUB").toUpperCase();
}

function normalizeStatus(value) {
  return cleanText(value || "active").toLowerCase();
}

function normalizeServicePayload(body = {}, existing = null) {
  const payload = existing
    ? { ...existing }
    : {
        name: "",
        category: "Консультации",
        description: null,
        requirements: null,
        preparation: null,
        suitable_for: null,
        process: null,
        process_description: null,
        price: undefined,
        currency: "RUB",
        duration: undefined,
        status: "active"
      };

  if (body.name !== undefined) payload.name = cleanText(body.name);
  if (body.category !== undefined) payload.category = cleanText(body.category) || "Консультации";
  if (body.description !== undefined) payload.description = nullableText(body.description);
  if (body.requirements !== undefined) payload.requirements = nullableText(body.requirements);
  if (body.preparation !== undefined) payload.preparation = nullableText(body.preparation);
  if (body.suitable_for !== undefined) payload.suitable_for = nullableText(body.suitable_for);
  const processValue = body.process_description !== undefined ? body.process_description : body.process;
  if (processValue !== undefined) {
    payload.process = nullableText(processValue);
    payload.process_description = nullableText(processValue);
  }
  if (body.price !== undefined) payload.price = body.price;
  if (body.currency !== undefined) payload.currency = normalizeCurrency(body.currency);
  if (body.duration !== undefined) payload.duration = body.duration;
  if (body.status !== undefined) payload.status = normalizeStatus(body.status);

  const errors = [];
  const price = Number(payload.price);
  const duration = Number(payload.duration);

  if (!payload.name) errors.push("Название услуги обязательно");
  if (!payload.category) errors.push("Категория услуги обязательна");
  if (!Number.isFinite(price) || price < 0) errors.push("Цена должна быть неотрицательным числом");
  if (!Number.isInteger(duration) || duration <= 0) errors.push("Длительность должна быть целым числом больше 0");
  if (!SERVICE_CURRENCIES.has(payload.currency)) errors.push("Некорректная валюта услуги");
  if (!SERVICE_STATUSES.has(payload.status)) errors.push("Некорректный статус услуги");

  if (errors.length) {
    const error = new Error(errors.join(". "));
    error.status = 400;
    throw error;
  }

  return {
    name: payload.name,
    category: payload.category || "Консультации",
    description: payload.description || null,
    requirements: payload.requirements || null,
    preparation: payload.preparation || null,
    suitable_for: payload.suitable_for || null,
    process: payload.process || null,
    process_description: payload.process_description || payload.process || null,
    price,
    currency: payload.currency,
    duration,
    status: payload.status
  };
}

function serviceRow(row) {
  if (!row) return null;
  return {
    ...row,
    price: Number(row.price || 0),
    duration: Number(row.duration || 0),
    doctors_count: Number(row.doctors_count || 0)
  };
}

function patientDoctorRow(doctor) {
  return {
    id: doctor.id,
    name: doctor.name,
    specialization: doctor.specialization || "",
    status: doctor.status || "active",
    is_active: doctor.is_active !== false,
    availability_status: doctor.availability_status || "active",
    availability_label: doctor.availability_label || "Работает",
    experience: Number(doctor.experience || 0)
  };
}

function sendError(res, err, fallback = "Ошибка сервера") {
  return sendSafeError(res, err, "Ошибка сервера", fallback);
}

async function loadService(id, userRole = "patient") {
  const where = userRole === "admin"
    ? "WHERE s.id = $1"
    : "WHERE s.id = $1 AND COALESCE(s.status, 'active') = 'active'";

  const result = await pool.query(
    `
      SELECT ${SERVICE_COLUMNS}, COUNT(ds.doctor_id)::int AS doctors_count
      FROM services s
      LEFT JOIN doctor_services ds ON ds.service_id = s.id
      ${where}
      GROUP BY s.id
      LIMIT 1
    `,
    [id]
  );

  return serviceRow(result.rows[0]);
}

function buildListFilters(req) {
  const role = req.user.role;
  const where = [];
  const params = [];

  if (role !== "admin") {
    where.push("COALESCE(s.status, 'active') = 'active'");
  } else if (SERVICE_STATUSES.has(req.query.status)) {
    params.push(req.query.status);
    where.push(`COALESCE(s.status, 'active') = $${params.length}`);
  }

  if (req.query.category) {
    params.push(cleanText(req.query.category));
    where.push(`s.category = $${params.length}`);
  }

  const q = searchLike(req.query.search || req.query.q, 80);
  if (q) {
    params.push(q);
    where.push(`
      (
        s.name ILIKE $${params.length}
        OR COALESCE(s.category, '') ILIKE $${params.length}
        OR COALESCE(s.description, '') ILIKE $${params.length}
        OR COALESCE(s.requirements, '') ILIKE $${params.length}
        OR COALESCE(s.preparation, '') ILIKE $${params.length}
        OR COALESCE(s.suitable_for, '') ILIKE $${params.length}
        OR COALESCE(s.process, '') ILIKE $${params.length}
        OR COALESCE(s.process_description, '') ILIKE $${params.length}
        OR EXISTS (
          SELECT 1
          FROM doctor_services search_ds
          JOIN doctors search_d ON search_d.id = search_ds.doctor_id
          WHERE search_ds.service_id = s.id
            AND (
              COALESCE(search_d.name, '') ILIKE $${params.length}
              OR COALESCE(search_d.specialization, '') ILIKE $${params.length}
            )
        )
      )
    `);
  }

  const sort = normalizeSort(
    req.query,
    {
      name: "s.name",
      created_at: "s.created_at",
      status: "COALESCE(s.status, 'active')",
      date: "s.created_at",
      amount: "s.price",
      price: "s.price"
    },
    role === "admin" ? "created_at" : "name",
    role === "admin" ? "DESC" : "ASC"
  );

  return {
    params,
    whereSql: where.length ? `WHERE ${where.join(" AND ")}` : "",
    orderSql: `ORDER BY ${sort.column} ${sort.direction}, s.id DESC`
  };
}

/* ================= GET ALL SERVICES ================= */
router.get("/", authMiddleware, async (req, res) => {
  try {
    const { whereSql, params, orderSql } = buildListFilters(req);
    const { limit, offset } = limitOffset(req.query, { defaultLimit: 100, maxLimit: 300 });
    params.push(limit);
    const limitIndex = params.length;
    params.push(offset);
    const offsetIndex = params.length;

    const result = await pool.query(
      `
        SELECT ${SERVICE_COLUMNS}, COUNT(ds.doctor_id)::int AS doctors_count
        FROM services s
        LEFT JOIN doctor_services ds ON ds.service_id = s.id
        ${whereSql}
        GROUP BY s.id
        ${orderSql}
        LIMIT $${limitIndex} OFFSET $${offsetIndex}
      `,
      params
    );

    res.json(result.rows.map(serviceRow));
  } catch (err) {
    sendError(res, err, "GET SERVICES ERROR:");
  }
});

/* ================= CREATE SERVICE ================= */
router.post("/", authMiddleware, checkRole("admin"), async (req, res) => {
  try {
    const service = normalizeServicePayload(req.body);

    const result = await pool.query(
      `
        INSERT INTO services (
          name,
          category,
          description,
          requirements,
          preparation,
          suitable_for,
          process,
          process_description,
          price,
          currency,
          duration,
          status
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        RETURNING id
      `,
      [
        service.name,
        service.category,
        service.description,
        service.requirements,
        service.preparation,
        service.suitable_for,
        service.process,
        service.process_description,
        service.price,
        service.currency,
        service.duration,
        service.status
      ]
    );

    const created = await loadService(result.rows[0].id, "admin");
    await recordAuditLog(pool, req, {
      action: "service.created",
      entityType: "service",
      entityId: created.id,
      details: { name: created.name, price: created.price, status: created.status }
    });
    res.status(201).json(created);
  } catch (err) {
    sendError(res, err, "CREATE SERVICE ERROR:");
  }
});

/* ================= GET DOCTORS BY SERVICE ================= */
router.get("/:serviceId/doctors", authMiddleware, async (req, res) => {
  try {
    const id = serviceId(req.params.serviceId);
    const includeAll = req.user.role === "admin" && req.query.include === "all";

    if (!id) {
      return res.status(400).json({ error: "Некорректная услуга" });
    }

    await refreshExpiredDoctorAvailability();

    const service = await loadService(id, req.user.role);
    if (!service) {
      return res.status(404).json({ error: "Услуга не найдена или неактивна" });
    }

    const result = await pool.query(
      `
        SELECT
          d.id,
          d.name,
          d.email,
          d.specialization,
          d.experience,
          COALESCE(d.status, 'active') AS status,
          COALESCE(d.is_active, true) AS is_active,
          COALESCE(d.availability_status, 'active') AS availability_status,
          to_char(d.inactive_until, 'YYYY-MM-DD') AS inactive_until,
          d.inactive_reason
        FROM doctor_services ds
        JOIN doctors d ON d.id = ds.doctor_id
        WHERE ds.service_id = $1
          ${includeAll ? "" : `AND ${doctorAvailableWhere("d")}`}
        ORDER BY d.name ASC
      `,
      [id]
    );

    const doctors = result.rows.map(withAvailabilityLabel);
    res.json(req.user.role === "admin" ? doctors : doctors.map(patientDoctorRow));
  } catch (err) {
    sendError(res, err, "GET SERVICE DOCTORS ERROR:");
  }
});

/* ================= GET SERVICE BY ID ================= */
router.get("/:id", authMiddleware, async (req, res) => {
  try {
    const id = serviceId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: "Некорректная услуга" });
    }

    const service = await loadService(id, req.user.role);
    if (!service) {
      return res.status(404).json({ error: "Услуга не найдена" });
    }

    await refreshExpiredDoctorAvailability();
    const doctors = await pool.query(
      `
        SELECT
          d.id,
          d.name,
          d.specialization,
          d.experience,
          COALESCE(d.status, 'active') AS status,
          COALESCE(d.is_active, true) AS is_active,
          COALESCE(d.availability_status, 'active') AS availability_status,
          to_char(d.inactive_until, 'YYYY-MM-DD') AS inactive_until
        FROM doctor_services ds
        JOIN doctors d ON d.id = ds.doctor_id
        WHERE ds.service_id = $1
          AND ${doctorAvailableWhere("d")}
        ORDER BY d.name ASC
      `,
      [id]
    );

    const doctorRows = doctors.rows.map(withAvailabilityLabel);

    res.json({
      ...service,
      doctors: req.user.role === "admin" ? doctorRows : doctorRows.map(patientDoctorRow)
    });
  } catch (err) {
    sendError(res, err, "GET SERVICE ERROR:");
  }
});

/* ================= UPDATE SERVICE ================= */
router.put("/:id", authMiddleware, checkRole("admin"), async (req, res) => {
  try {
    const id = serviceId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: "Некорректная услуга" });
    }

    const existing = await loadService(id, "admin");
    if (!existing) {
      return res.status(404).json({ error: "Услуга не найдена" });
    }

    const service = normalizeServicePayload(req.body, existing);
    await pool.query(
      `
        UPDATE services
        SET name = $1,
            category = $2,
            description = $3,
            requirements = $4,
            preparation = $5,
            suitable_for = $6,
            process = $7,
            process_description = $8,
            price = $9,
            currency = $10,
            duration = $11,
            status = $12,
            updated_at = NOW()
        WHERE id = $13
      `,
      [
        service.name,
        service.category,
        service.description,
        service.requirements,
        service.preparation,
        service.suitable_for,
        service.process,
        service.process_description,
        service.price,
        service.currency,
        service.duration,
        service.status,
        id
      ]
    );

    const updated = await loadService(id, "admin");
    await recordAuditLog(pool, req, {
      action: "service.updated",
      entityType: "service",
      entityId: id,
      details: { name: updated.name, price: updated.price, status: updated.status }
    });
    res.json(updated);
  } catch (err) {
    sendError(res, err, "UPDATE SERVICE ERROR:");
  }
});

/* ================= DELETE SERVICE ================= */
router.delete("/:id", authMiddleware, checkRole("admin"), async (req, res) => {
  try {
    const id = serviceId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: "Некорректная услуга" });
    }

    const existing = await loadService(id, "admin");
    if (!existing) {
      return res.status(404).json({ error: "Услуга не найдена" });
    }

    const used = await pool.query(
      "SELECT id FROM appointments WHERE service_id = $1 LIMIT 1",
      [id]
    );

    if (used.rows.length) {
      const updated = await pool.query(
        `
          UPDATE services
          SET status = 'inactive',
              updated_at = NOW()
          WHERE id = $1
          RETURNING id
        `,
        [id]
      );

      await recordAuditLog(pool, req, {
        action: "service.inactivated",
        entityType: "service",
        entityId: id,
        details: { reason: "linked_appointments" }
      });

      return res.json({
        message: "Услуга используется в записях и переведена в inactive",
        softDeleted: true,
        service: await loadService(updated.rows[0].id, "admin")
      });
    }

    await pool.query("DELETE FROM services WHERE id = $1", [id]);
    await recordAuditLog(pool, req, {
      action: "service.deleted",
      entityType: "service",
      entityId: id
    });
    res.json({ message: "Удалено", softDeleted: false });
  } catch (err) {
    sendError(res, err, "DELETE SERVICE ERROR:");
  }
});

module.exports = router;
