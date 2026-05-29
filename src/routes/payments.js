const express = require("express");
const router = express.Router();
const pool = require("../db");
const { authMiddleware, checkRole } = require("../middleware/auth");
const {
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  changePaymentStatus,
  createPayment,
  getCurrentPatient,
  getPaymentById,
  getPaymentHistory,
  listPayments,
  toPositiveInt
} = require("../utils/payments");
const { recordAuditLog } = require("../utils/auditLog");
const {
  cleanText,
  httpError,
  isIsoDate,
  limitOffset,
  normalizeSort,
  searchLike,
  sendSafeError
} = require("../utils/security");
const {
  notifyPaymentCancelledForAdmins,
  notifyPaymentCreatedForAdmins,
  notifyPaymentPaidForAdmins
} = require("../utils/notifications");

function sendError(res, err, fallback = "Ошибка сервера") {
  return sendSafeError(res, err, "Ошибка сервера", fallback);
}

function optionalId(value, label) {
  if (value === undefined || value === null || value === "" || value === "all") return null;
  const id = toPositiveInt(value);
  if (!id) throw httpError(label, 400);
  return id;
}

function optionalAmount(value, label) {
  if (value === undefined || value === null || value === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw httpError(label, 400);
  return amount;
}

async function buildPaymentFilters(req) {
  const query = req.query || {};
  const where = [];
  const params = [];
  const role = req.user.role;

  if (role === "doctor") {
    throw httpError("Недостаточно прав", 403);
  }

  if (role === "patient") {
    const patient = await getCurrentPatient(req.user.id);
    if (!patient) {
      return {
        params: [],
        whereSql: "WHERE FALSE",
        orderSql: "ORDER BY p.created_at DESC, p.id DESC"
      };
    }

    params.push(patient.id);
    where.push(`p.patient_id = $${params.length}`);
  }

  if (query.status && query.status !== "all") {
    if (!PAYMENT_STATUSES.has(query.status)) throw httpError("Некорректный статус платежа", 400);
    params.push(query.status);
    where.push(`COALESCE(p.status, 'pending') = $${params.length}`);
  }

  const method = query.payment_method || query.method;
  if (method && method !== "all") {
    if (!PAYMENT_METHODS.has(method)) throw httpError("Некорректный способ оплаты", 400);
    params.push(method);
    where.push(`COALESCE(p.payment_method, p.method, 'cash') = $${params.length}`);
  }

  const patientId = optionalId(query.patient_id, "Некорректный пациент");
  if (patientId) {
    if (role === "patient" && Number(params[0]) !== patientId) {
      where.push("FALSE");
    } else {
      params.push(patientId);
      where.push(`p.patient_id = $${params.length}`);
    }
  }

  const serviceId = optionalId(query.service_id, "Некорректная услуга");
  if (serviceId) {
    params.push(serviceId);
    where.push(`COALESCE(p.service_id, a.service_id) = $${params.length}`);
  }

  if (query.date_from) {
    if (!isIsoDate(query.date_from)) throw httpError("Некорректная дата начала", 400);
    params.push(cleanText(query.date_from, { max: 10 }));
    where.push(`p.created_at::date >= $${params.length}::date`);
  }

  if (query.date_to) {
    if (!isIsoDate(query.date_to)) throw httpError("Некорректная дата окончания", 400);
    params.push(cleanText(query.date_to, { max: 10 }));
    where.push(`p.created_at::date <= $${params.length}::date`);
  }

  const minAmount = optionalAmount(query.min_amount, "Некорректная минимальная сумма");
  if (minAmount !== null) {
    params.push(minAmount);
    where.push(`p.amount >= $${params.length}`);
  }

  const maxAmount = optionalAmount(query.max_amount, "Некорректная максимальная сумма");
  if (maxAmount !== null) {
    params.push(maxAmount);
    where.push(`p.amount <= $${params.length}`);
  }

  if (minAmount !== null && maxAmount !== null && minAmount > maxAmount) {
    throw httpError("Минимальная сумма больше максимальной", 400);
  }

  const q = searchLike(query.q, 80);
  if (q) {
    params.push(q);
    where.push(`
      (
        COALESCE(NULLIF(p.patient_name, ''), pt.name, pu.name, pt.email, pu.email, '') ILIKE $${params.length}
        OR COALESCE(pt.email, pu.email, '') ILIKE $${params.length}
        OR COALESCE(NULLIF(p.service_name, ''), s.name, '') ILIKE $${params.length}
        OR CAST(p.appointment_id AS TEXT) ILIKE $${params.length}
        OR CAST(p.id AS TEXT) ILIKE $${params.length}
      )
    `);
  }

  const sort = normalizeSort(
    query,
    {
      name: "patient_name",
      created_at: "p.created_at",
      status: "COALESCE(p.status, 'pending')",
      date: "COALESCE(a.date, p.created_at::date)",
      amount: "p.amount",
      price: "p.amount"
    },
    "created_at",
    "DESC"
  );

  const { limit, offset } = limitOffset(query, { defaultLimit: 100, maxLimit: 300 });
  params.push(limit);
  const limitIndex = params.length;
  params.push(offset);
  const offsetIndex = params.length;

  return {
    params,
    whereSql: where.length ? `WHERE ${where.join(" AND ")}` : "",
    orderSql: `ORDER BY ${sort.column} ${sort.direction}, p.id DESC LIMIT $${limitIndex} OFFSET $${offsetIndex}`
  };
}

router.get("/", authMiddleware, async (req, res) => {
  try {
    const filters = await buildPaymentFilters(req);
    const payments = await listPayments(filters);
    res.json(payments);
  } catch (err) {
    sendError(res, err, "GET PAYMENTS ERROR:");
  }
});

router.get("/summary", authMiddleware, checkRole("admin"), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        COUNT(*)::int AS total_count,
        COUNT(*) FILTER (WHERE COALESCE(status, 'pending') = 'paid')::int AS paid_count,
        COUNT(*) FILTER (WHERE COALESCE(status, 'pending') = 'pending')::int AS pending_count,
        COALESCE(SUM(amount) FILTER (WHERE COALESCE(status, 'pending') = 'paid'), 0)::float AS paid_amount,
        COALESCE(SUM(amount) FILTER (WHERE COALESCE(status, 'pending') = 'pending'), 0)::float AS pending_amount,
        COALESCE(SUM(amount) FILTER (WHERE COALESCE(status, 'pending') = 'refunded'), 0)::float AS refunded_amount,
        COALESCE(SUM(amount) FILTER (WHERE COALESCE(status, 'pending') = 'cancelled'), 0)::float AS cancelled_amount,
        COALESCE(SUM(amount) FILTER (
          WHERE COALESCE(status, 'pending') = 'paid'
            AND paid_at::date = CURRENT_DATE
        ), 0)::float AS today_amount
      FROM payments
    `);

    res.json(result.rows[0]);
  } catch (err) {
    sendError(res, err, "GET PAYMENTS SUMMARY ERROR:");
  }
});

router.get("/:id/history", authMiddleware, checkRole("admin"), async (req, res) => {
  try {
    const payment = await getPaymentById(req.params.id);
    if (!payment) return res.status(404).json({ error: "Платёж не найден" });

    const history = await getPaymentHistory(req.params.id);
    res.json(history);
  } catch (err) {
    sendError(res, err, "GET PAYMENT HISTORY ERROR:");
  }
});

router.get("/:id", authMiddleware, checkRole("admin"), async (req, res) => {
  try {
    const payment = await getPaymentById(req.params.id);
    if (!payment) return res.status(404).json({ error: "Платёж не найден" });
    res.json(payment);
  } catch (err) {
    sendError(res, err, "GET PAYMENT ERROR:");
  }
});

router.post("/", authMiddleware, checkRole("admin"), async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const payment = await createPayment(req.body, client, req.user.id);
    await recordAuditLog(client, req, {
      action: "PAYMENT_CREATED",
      entityType: "payment",
      entityId: payment.id,
      details: {
        patient_id: payment.patient_id,
        appointment_id: payment.appointment_id,
        service_id: payment.service_id,
        status: payment.status
      }
    });
    await notifyPaymentCreatedForAdmins(client, payment.id);
    await client.query("COMMIT");
    res.status(201).json(payment);
  } catch (err) {
    await client.query("ROLLBACK");
    sendError(res, err, "CREATE PAYMENT ERROR:");
  } finally {
    client.release();
  }
});

async function updatePayment(req, res) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const existing = await getPaymentById(req.params.id, client);
    if (!existing) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Платёж не найден" });
    }

    const status = req.body.status || existing.status;
    const payment = await changePaymentStatus(
      client,
      req.params.id,
      {
        status,
        payment_method: req.body.payment_method || req.body.method || existing.payment_method,
        comment: req.body.comment
      },
      { role: req.user.role, userId: req.user.id }
    );

    await recordAuditLog(client, req, {
      action: payment.status === "paid" ? "PAYMENT_PAID" : payment.status === "cancelled" ? "PAYMENT_CANCELLED" : "PAYMENT_STATUS_CHANGED",
      entityType: "payment",
      entityId: payment.id,
      details: {
        old_status: existing.status,
        new_status: payment.status,
        payment_method: payment.payment_method
      }
    });
    if (existing.status !== payment.status) {
      if (payment.status === "paid") {
        await notifyPaymentPaidForAdmins(client, payment.id);
      }
      if (payment.status === "cancelled") {
        await notifyPaymentCancelledForAdmins(client, payment.id);
      }
    }

    await client.query("COMMIT");
    res.json(payment);
  } catch (err) {
    await client.query("ROLLBACK");
    sendError(res, err, "UPDATE PAYMENT ERROR:");
  } finally {
    client.release();
  }
}

router.put("/:id", authMiddleware, checkRole("admin"), updatePayment);
router.patch("/:id", authMiddleware, checkRole("admin"), updatePayment);

router.put("/:id/status", authMiddleware, checkRole("admin"), async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const existing = await getPaymentById(req.params.id, client);
    if (!existing) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Платёж не найден" });
    }

    const payment = await changePaymentStatus(
      client,
      req.params.id,
      req.body,
      { role: req.user.role, userId: req.user.id }
    );
    await recordAuditLog(client, req, {
      action: payment.status === "paid" ? "PAYMENT_PAID" : payment.status === "cancelled" ? "PAYMENT_CANCELLED" : "PAYMENT_STATUS_CHANGED",
      entityType: "payment",
      entityId: payment.id,
      details: {
        new_status: payment.status,
        payment_method: payment.payment_method
      }
    });
    if (existing.status !== payment.status) {
      if (payment.status === "paid") {
        await notifyPaymentPaidForAdmins(client, payment.id);
      }
      if (payment.status === "cancelled") {
        await notifyPaymentCancelledForAdmins(client, payment.id);
      }
    }
    await client.query("COMMIT");
    res.json(payment);
  } catch (err) {
    await client.query("ROLLBACK");
    sendError(res, err, "UPDATE PAYMENT STATUS ERROR:");
  } finally {
    client.release();
  }
});

router.delete("/:id", authMiddleware, checkRole("admin"), async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const paymentId = toPositiveInt(req.params.id);
    if (!paymentId) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Некорректный платёж" });
    }

    const payment = await getPaymentById(paymentId, client);
    if (!payment) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Платёж не найден" });
    }

    const history = await client.query(
      "SELECT id FROM payment_history WHERE payment_id = $1 LIMIT 1",
      [paymentId]
    );

    if (history.rows.length) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "Платёж связан с историей. Используйте отмену или возврат вместо удаления."
      });
    }

    if (payment.status === "paid") {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Оплаченный платёж нельзя удалить" });
    }

    await client.query("DELETE FROM payments WHERE id = $1", [paymentId]);
    await client.query("COMMIT");
    res.json({ message: "Удалено" });
  } catch (err) {
    await client.query("ROLLBACK");
    sendError(res, err, "DELETE PAYMENT ERROR:");
  } finally {
    client.release();
  }
});

module.exports = router;
