const express = require("express");
const router = express.Router();
const pool = require("../db");
const { authMiddleware, checkRole } = require("../middleware/auth");
const {
  loadAppointment,
  validateAppointment
} = require("../utils/appointmentValidation");
const {
  cancelPendingPaymentsForAppointment,
  createPaymentForAppointment,
  syncPendingPaymentForAppointment
} = require("../utils/payments");
const { recordAppointmentHistory } = require("../utils/appointmentHistory");
const { recordAuditLog } = require("../utils/auditLog");
const {
  notifyAppointmentCancelled,
  notifyAppointmentCompleted,
  notifyAppointmentCreated,
  notifyPaymentCreatedForAdmins
} = require("../utils/notifications");
const {
  cleanText,
  httpError,
  isIsoDate,
  limitOffset,
  requirePositiveInt,
  searchLike,
  sendSafeError,
  toPositiveInt
} = require("../utils/security");

const APPOINTMENT_STATUSES = new Set(["active", "completed", "cancelled"]);
const APPOINTMENT_PAYMENT_STATUSES = new Set(["pending", "paid", "cancelled", "failed", "refunded"]);

function appointmentSelect(whereSql = "", orderSql = "ORDER BY a.date ASC, a.time ASC, a.id ASC") {
  return `
    SELECT
      a.id,
      a.patient_id,
      a.doctor_id,
      a.service_id,
      to_char(a.date, 'YYYY-MM-DD') AS date,
      to_char(a.time, 'HH24:MI') AS time,
      COALESCE(a.status, 'active') AS status,
      a.comment,
      a.created_at,
      a.updated_at,
      COALESCE(p.name, pu.name, p.email, pu.email, 'Пациент') AS patient_name,
      p.email AS patient_email,
      d.name AS doctor_name,
      d.email AS doctor_email,
      d.specialization AS doctor_specialization,
      s.name AS service_name,
      s.price AS service_price,
      s.duration AS service_duration,
      COALESCE(pay.status, 'pending') AS payment_status
    FROM appointments a
    LEFT JOIN patients p ON p.id = a.patient_id
    LEFT JOIN users pu ON pu.id = p.user_id
    LEFT JOIN doctors d ON d.id = a.doctor_id
    LEFT JOIN services s ON s.id = a.service_id
    LEFT JOIN LATERAL (
      SELECT pmt.status
      FROM payments pmt
      WHERE pmt.appointment_id = a.id
      ORDER BY pmt.created_at DESC, pmt.id DESC
      LIMIT 1
    ) pay ON true
    ${whereSql}
    ${orderSql}
  `;
}

function sendRouteError(res, err, fallback = "Ошибка сервера") {
  return sendSafeError(res, err, "Ошибка сервера", fallback);
}

async function currentDoctorId(userId) {
  const result = await pool.query("SELECT id FROM doctors WHERE user_id = $1 LIMIT 1", [userId]);
  return result.rows[0]?.id || null;
}

async function currentPatientId(userId) {
  const result = await pool.query("SELECT id FROM patients WHERE user_id = $1 LIMIT 1", [userId]);
  return result.rows[0]?.id || null;
}

function optionalId(value, label) {
  if (value === undefined || value === null || value === "" || value === "all") return null;
  const id = toPositiveInt(value);
  if (!id) throw httpError(label, 400);
  return id;
}

async function buildAppointmentFilters(req) {
  const where = [];
  const params = [];
  const role = req.user.role;

  if (role === "doctor") {
    const doctorId = await currentDoctorId(req.user.id);
    if (!doctorId) return { whereSql: "WHERE FALSE", params: [] };
    params.push(doctorId);
    where.push(`a.doctor_id = $${params.length}`);
  }

  if (role === "patient") {
    const patientId = await currentPatientId(req.user.id);
    if (!patientId) return { whereSql: "WHERE FALSE", params: [] };
    params.push(patientId);
    where.push(`a.patient_id = $${params.length}`);
  }

  const doctorId = optionalId(req.query.doctor_id, "Некорректный врач");
  if (doctorId) {
    if (role === "doctor" && Number(params[0]) !== doctorId) {
      where.push("FALSE");
    } else {
      params.push(doctorId);
      where.push(`a.doctor_id = $${params.length}`);
    }
  }

  const patientId = optionalId(req.query.patient_id, "Некорректный пациент");
  if (patientId) {
    if (role === "patient" && Number(params[0]) !== patientId) {
      where.push("FALSE");
    } else {
      params.push(patientId);
      where.push(`a.patient_id = $${params.length}`);
    }
  }

  const serviceId = optionalId(req.query.service_id, "Некорректная услуга");
  if (serviceId) {
    params.push(serviceId);
    where.push(`a.service_id = $${params.length}`);
  }

  const status = cleanText(req.query.status || "").toLowerCase();
  if (status && status !== "all") {
    if (!APPOINTMENT_STATUSES.has(status)) throw httpError("Некорректный статус записи", 400);
    params.push(status);
    where.push(`COALESCE(a.status, 'active') = $${params.length}`);
  }

  const paymentStatus = cleanText(req.query.payment_status || "").toLowerCase();
  if (paymentStatus && paymentStatus !== "all") {
    if (!APPOINTMENT_PAYMENT_STATUSES.has(paymentStatus)) throw httpError("Некорректный статус оплаты", 400);
    params.push(paymentStatus);
    where.push(`COALESCE(pay.status, 'pending') = $${params.length}`);
  }

  if (req.query.date_from) {
    if (!isIsoDate(req.query.date_from)) throw httpError("Некорректная дата начала", 400);
    params.push(cleanText(req.query.date_from, { max: 10 }));
    where.push(`a.date >= $${params.length}::date`);
  }

  if (req.query.date_to) {
    if (!isIsoDate(req.query.date_to)) throw httpError("Некорректная дата окончания", 400);
    params.push(cleanText(req.query.date_to, { max: 10 }));
    where.push(`a.date <= $${params.length}::date`);
  }

  const q = searchLike(req.query.search || req.query.q, 80);
  if (q) {
    params.push(q);
    where.push(`(
      CAST(a.id AS TEXT) ILIKE $${params.length}
      OR COALESCE(p.name, '') ILIKE $${params.length}
      OR COALESCE(pu.name, '') ILIKE $${params.length}
      OR COALESCE(p.email, '') ILIKE $${params.length}
      OR COALESCE(pu.email, '') ILIKE $${params.length}
      OR COALESCE(d.name, '') ILIKE $${params.length}
      OR COALESCE(d.specialization, '') ILIKE $${params.length}
      OR COALESCE(s.name, '') ILIKE $${params.length}
      OR COALESCE(a.comment, '') ILIKE $${params.length}
      OR to_char(a.date, 'YYYY-MM-DD') ILIKE $${params.length}
    )`);
  }

  const { limit, offset } = limitOffset(req.query, { defaultLimit: 500, maxLimit: 1000 });
  params.push(limit);
  const limitIndex = params.length;
  params.push(offset);
  const offsetIndex = params.length;

  return {
    whereSql: where.length ? `WHERE ${where.join(" AND ")}` : "",
    params,
    orderSql: `ORDER BY a.date ASC, a.time ASC, a.id ASC LIMIT $${limitIndex} OFFSET $${offsetIndex}`
  };
}

router.get("/", authMiddleware, async (req, res) => {
  try {
    const filters = await buildAppointmentFilters(req);
    const result = await pool.query(
      appointmentSelect(filters.whereSql, filters.orderSql),
      filters.params
    );
    res.json(result.rows);
  } catch (err) {
    sendRouteError(res, err, "GET APPOINTMENTS ERROR:");
  }
});

router.post("/", authMiddleware, checkRole("admin"), async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const appointment = await validateAppointment({
      ...req.body,
      status: req.body.status || "active"
    }, { client });

    const result = await client.query(
      `INSERT INTO appointments
       (patient_id, doctor_id, service_id, date, time, comment, status)
       VALUES ($1, $2, $3, $4::date, $5::time, $6, $7)
       RETURNING id`,
      [
        appointment.patient_id,
        appointment.doctor_id,
        appointment.service_id,
        appointment.date,
        appointment.time,
        appointment.comment,
        appointment.status
      ]
    );

    const payment = await createPaymentForAppointment(client, result.rows[0].id, {
      status: req.body.payment_status === "paid" ? "paid" : "pending",
      payment_method: req.body.payment_method || (req.body.payment_status === "paid" ? "cash" : "online"),
      actorUserId: req.user.id,
      comment: "Платёж создан после записи администратором"
    });
    await recordAppointmentHistory(client, result.rows[0].id, {
      action: "created",
      newStatus: appointment.status,
      actorUserId: req.user.id,
      comment: "Запись создана администратором"
    });
    await recordAuditLog(client, req, {
      action: "appointment.created",
      entityType: "appointment",
      entityId: result.rows[0].id,
      details: {
        patient_id: appointment.patient_id,
        doctor_id: appointment.doctor_id,
        service_id: appointment.service_id,
        status: appointment.status
      }
    });
    await notifyAppointmentCreated(client, result.rows[0].id);
    if (payment?.id) {
      await notifyPaymentCreatedForAdmins(client, payment.id);
    }

    const rows = await client.query(appointmentSelect("WHERE a.id = $1"), [result.rows[0].id]);
    await client.query("COMMIT");
    res.status(201).json(rows.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "CREATE APPOINTMENT ERROR:");
  } finally {
    client.release();
  }
});

router.put("/:id", authMiddleware, checkRole("admin"), async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const id = requirePositiveInt(req.params.id, "Некорректная запись");
    const existing = await loadAppointment(id, client);

    if (!existing) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Запись не найдена" });
    }

    const appointment = await validateAppointment(req.body, {
      existing,
      appointmentId: id,
      client
    });

    const result = await client.query(
      `UPDATE appointments
       SET patient_id = $1,
           doctor_id = $2,
           service_id = $3,
           date = $4::date,
           time = $5::time,
           comment = $6,
           status = $7,
           updated_at = NOW()
       WHERE id = $8
       RETURNING id`,
      [
        appointment.patient_id,
        appointment.doctor_id,
        appointment.service_id,
        appointment.date,
        appointment.time,
        appointment.comment,
        appointment.status,
        id
      ]
    );

    if (!result.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Запись не найдена" });
    }

    await syncPendingPaymentForAppointment(client, id, req.user.id);
    await recordAppointmentHistory(client, id, {
      action: "updated",
      oldStatus: existing.status,
      newStatus: appointment.status,
      actorUserId: req.user.id,
      comment: "Запись обновлена администратором"
    });
    await recordAuditLog(client, req, {
      action: "appointment.updated",
      entityType: "appointment",
      entityId: id,
      details: {
        old_status: existing.status,
        new_status: appointment.status,
        patient_id: appointment.patient_id,
        doctor_id: appointment.doctor_id,
        service_id: appointment.service_id
      }
    });

    const rows = await client.query(appointmentSelect("WHERE a.id = $1"), [id]);
    await client.query("COMMIT");
    res.json(rows.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "UPDATE APPOINTMENT ERROR:");
  } finally {
    client.release();
  }
});

router.put("/:id/cancel", authMiddleware, checkRole("admin"), async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const id = requirePositiveInt(req.params.id, "Некорректная запись");

    const result = await client.query(
      `
        UPDATE appointments
        SET status = 'cancelled',
            updated_at = NOW()
        WHERE id = $1
        RETURNING id
      `,
      [id]
    );

    if (!result.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Запись не найдена" });
    }

    await cancelPendingPaymentsForAppointment(
      client,
      id,
      req.user.id,
      "Администратор отменил запись"
    );
    await recordAppointmentHistory(client, id, {
      action: "cancelled",
      oldStatus: "active",
      newStatus: "cancelled",
      actorUserId: req.user.id,
      comment: "Администратор отменил запись"
    });
    await recordAuditLog(client, req, {
      action: "appointment.cancelled",
      entityType: "appointment",
      entityId: id
    });
    await notifyAppointmentCancelled(client, id);

    const rows = await client.query(appointmentSelect("WHERE a.id = $1"), [id]);
    await client.query("COMMIT");
    res.json(rows.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "CANCEL APPOINTMENT ERROR:");
  } finally {
    client.release();
  }
});

router.put("/:id/complete", authMiddleware, checkRole("admin"), async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const id = requirePositiveInt(req.params.id, "Некорректная запись");
    const result = await client.query(
      `
        UPDATE appointments
        SET status = 'completed',
            updated_at = NOW()
        WHERE id = $1
        RETURNING id
      `,
      [id]
    );

    if (!result.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Запись не найдена" });
    }

    await recordAppointmentHistory(client, id, {
      action: "completed",
      oldStatus: "active",
      newStatus: "completed",
      actorUserId: req.user.id,
      comment: "Администратор завершил запись"
    });
    await recordAuditLog(client, req, {
      action: "appointment.completed",
      entityType: "appointment",
      entityId: id
    });
    await notifyAppointmentCompleted(client, id);

    const rows = await client.query(appointmentSelect("WHERE a.id = $1"), [id]);
    await client.query("COMMIT");
    res.json(rows.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "COMPLETE APPOINTMENT ERROR:");
  } finally {
    client.release();
  }
});

router.delete("/:id", authMiddleware, checkRole("admin"), async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const id = requirePositiveInt(req.params.id, "Некорректная запись");

    await cancelPendingPaymentsForAppointment(
      client,
      id,
      req.user.id,
      "Запись удалена администратором"
    );

    const result = await client.query(
      "DELETE FROM appointments WHERE id = $1 RETURNING id",
      [id]
    );

    if (!result.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Запись не найдена" });
    }

    await recordAuditLog(client, req, {
      action: "appointment.deleted",
      entityType: "appointment",
      entityId: id
    });

    await client.query("COMMIT");
    res.json({ message: "Удалено" });
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DELETE APPOINTMENT ERROR:");
  } finally {
    client.release();
  }
});

module.exports = {
  router,
  appointmentSelect
};
