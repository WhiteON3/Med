const pool = require("../db");
const { notifyPaymentCancelledForAdmins } = require("./notifications");

const PAYMENT_STATUSES = new Set(["pending", "paid", "cancelled", "failed", "refunded"]);
const PAYMENT_METHODS = new Set(["cash", "card", "online", "balance"]);

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function toPositiveInt(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function cleanText(value) {
  return String(value || "").trim();
}

function normalizePaymentStatus(value, fallback = "pending") {
  const status = cleanText(value || fallback).toLowerCase();
  return PAYMENT_STATUSES.has(status) ? status : null;
}

function normalizePaymentMethod(value, fallback = "cash") {
  const method = cleanText(value || fallback).toLowerCase();
  return PAYMENT_METHODS.has(method) ? method : null;
}

function paymentSelect(whereSql = "", orderSql = "ORDER BY p.created_at DESC, p.id DESC") {
  return `
    SELECT
      p.id,
      p.patient_id,
      p.appointment_id,
      p.service_id,
      COALESCE(NULLIF(p.patient_name, ''), pt.name, pu.name, pt.email, pu.email, 'Пациент') AS patient_name,
      COALESCE(pt.email, pu.email, '') AS patient_email,
      COALESCE(NULLIF(p.service_name, ''), s.name, 'Услуга') AS service_name,
      p.amount::float AS amount,
      COALESCE(p.currency, s.currency, 'RUB') AS currency,
      COALESCE(p.status, 'pending') AS status,
      COALESCE(p.payment_method, p.method, 'cash') AS payment_method,
      COALESCE(p.payment_method, p.method, 'cash') AS method,
      to_char(p.paid_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS paid_at,
      to_char(p.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
      to_char(p.created_at, 'YYYY-MM-DD') AS payment_date,
      to_char(p.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at,
      COALESCE(p.comment, '') AS comment,
      to_char(a.date, 'YYYY-MM-DD') AS appointment_date,
      to_char(a.time, 'HH24:MI') AS appointment_time,
      COALESCE(a.status, '') AS appointment_status,
      d.id AS doctor_id,
      COALESCE(d.name, '') AS doctor_name
    FROM payments p
    LEFT JOIN patients pt ON pt.id = p.patient_id
    LEFT JOIN users pu ON pu.id = pt.user_id
    LEFT JOIN appointments a ON a.id = p.appointment_id
    LEFT JOIN services s ON s.id = COALESCE(p.service_id, a.service_id)
    LEFT JOIN doctors d ON d.id = a.doctor_id
    ${whereSql}
    ${orderSql}
  `;
}

async function listPayments({ whereSql = "", params = [], orderSql } = {}, client = pool) {
  const result = await client.query(
    paymentSelect(whereSql, orderSql || "ORDER BY p.created_at DESC, p.id DESC"),
    params
  );
  return result.rows;
}

async function getPaymentById(paymentId, client = pool) {
  const id = toPositiveInt(paymentId);
  if (!id) return null;
  const rows = await listPayments({ whereSql: "WHERE p.id = $1", params: [id] }, client);
  return rows[0] || null;
}

async function getCurrentPatient(userId, client = pool) {
  const result = await client.query(
    `
      SELECT p.id, p.user_id, COALESCE(NULLIF(p.name, ''), u.name) AS name, COALESCE(p.email, u.email) AS email
      FROM patients p
      JOIN users u ON u.id = p.user_id
      WHERE p.user_id = $1
      LIMIT 1
    `,
    [userId]
  );

  return result.rows[0] || null;
}

async function loadAppointmentPaymentData(appointmentId, client = pool) {
  const id = toPositiveInt(appointmentId);
  if (!id) throw httpError("Некорректная запись");

  const result = await client.query(
    `
      SELECT
        a.id,
        a.patient_id,
        a.service_id,
        COALESCE(pt.name, pu.name, pt.email, pu.email, 'Пациент') AS patient_name,
        COALESCE(s.name, 'Услуга') AS service_name,
        COALESCE(s.price, 0)::numeric(12, 2) AS amount,
        COALESCE(s.currency, 'RUB') AS currency
      FROM appointments a
      JOIN patients pt ON pt.id = a.patient_id
      LEFT JOIN users pu ON pu.id = pt.user_id
      JOIN services s ON s.id = a.service_id
      WHERE a.id = $1
      LIMIT 1
    `,
    [id]
  );

  if (!result.rows.length) {
    throw httpError("Запись, пациент или услуга не найдены", 404);
  }

  return result.rows[0];
}

async function loadServicePaymentData(serviceId, patientId, client = pool) {
  const service = toPositiveInt(serviceId);
  const patient = toPositiveInt(patientId);

  if (!patient) throw httpError("Пациент обязателен");
  if (!service) throw httpError("Услуга обязательна");

  const result = await client.query(
    `
      SELECT
        pt.id AS patient_id,
        s.id AS service_id,
        COALESCE(pt.name, pu.name, pt.email, pu.email, 'Пациент') AS patient_name,
        COALESCE(s.name, 'Услуга') AS service_name,
        COALESCE(s.price, 0)::numeric(12, 2) AS amount,
        COALESCE(s.currency, 'RUB') AS currency
      FROM patients pt
      LEFT JOIN users pu ON pu.id = pt.user_id
      CROSS JOIN services s
      WHERE pt.id = $1
        AND s.id = $2
      LIMIT 1
    `,
    [patient, service]
  );

  if (!result.rows.length) {
    throw httpError("Пациент или услуга не найдены", 404);
  }

  return result.rows[0];
}

async function recordPaymentHistory(client, paymentId, oldStatus, newStatus, userId, comment = null) {
  await client.query(
    `
      INSERT INTO payment_history (
        payment_id,
        old_status,
        new_status,
        changed_by_user_id,
        comment
      )
      VALUES ($1, $2, $3, $4, $5)
    `,
    [
      paymentId,
      oldStatus || null,
      newStatus || null,
      userId || null,
      cleanText(comment) || null
    ]
  );
}

async function createPayment(payload = {}, client = pool, actorUserId = null) {
  const status = normalizePaymentStatus(payload.status || "pending");
  if (!status) throw httpError("Некорректный статус платежа");
  if (status === "refunded") throw httpError("Нельзя создать платёж сразу в статусе возврата");

  const method = normalizePaymentMethod(payload.payment_method || payload.method || (status === "paid" ? "cash" : "online"));
  if (!method) throw httpError("Некорректный способ оплаты");

  let data;
  const appointmentId = toPositiveInt(payload.appointment_id);

  if (appointmentId) {
    data = await loadAppointmentPaymentData(appointmentId, client);
  } else {
    data = await loadServicePaymentData(payload.service_id, payload.patient_id, client);
  }

  if (Number(data.amount) < 0) {
    throw httpError("Цена услуги некорректна");
  }

  const comment = cleanText(payload.comment) || null;
  const paidAtSql = status === "paid" ? "NOW()" : "NULL";

  const result = await client.query(
    `
      INSERT INTO payments (
        patient_id,
        appointment_id,
        service_id,
        patient_name,
        service_name,
        amount,
        currency,
        payment_method,
        method,
        status,
        paid_at,
        comment
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, ${paidAtSql}, $10)
      RETURNING id, status
    `,
    [
      data.patient_id,
      appointmentId || null,
      data.service_id,
      data.patient_name,
      data.service_name,
      data.amount,
      data.currency,
      method,
      status,
      comment
    ]
  );

  await recordPaymentHistory(
    client,
    result.rows[0].id,
    null,
    result.rows[0].status,
    actorUserId,
    comment || "Платёж создан"
  );

  return getPaymentById(result.rows[0].id, client);
}

async function createPaymentForAppointment(client, appointmentId, options = {}) {
  const existing = await client.query(
    "SELECT id FROM payments WHERE appointment_id = $1 LIMIT 1",
    [appointmentId]
  );

  if (existing.rows.length) {
    return getPaymentById(existing.rows[0].id, client);
  }

  return createPayment(
    {
      appointment_id: appointmentId,
      status: options.status || "pending",
      payment_method: options.payment_method || options.method || (options.status === "paid" ? "cash" : "online"),
      comment: options.comment || "Платёж создан автоматически после записи"
    },
    client,
    options.actorUserId || null
  );
}

async function syncPendingPaymentForAppointment(client, appointmentId, actorUserId = null) {
  const data = await loadAppointmentPaymentData(appointmentId, client);
  const result = await client.query(
    `
      UPDATE payments
      SET patient_id = $1,
          service_id = $2,
          patient_name = $3,
          service_name = $4,
          amount = $5,
          currency = $6,
          updated_at = NOW()
      WHERE appointment_id = $7
        AND COALESCE(status, 'pending') = 'pending'
      RETURNING id
    `,
    [
      data.patient_id,
      data.service_id,
      data.patient_name,
      data.service_name,
      data.amount,
      data.currency,
      appointmentId
    ]
  );

  for (const row of result.rows) {
    await recordPaymentHistory(
      client,
      row.id,
      "pending",
      "pending",
      actorUserId,
      "Платёж пересчитан по обновлённой записи"
    );
  }
}

async function changePaymentStatus(client, paymentId, payload = {}, actor = {}) {
  const id = toPositiveInt(paymentId);
  if (!id) throw httpError("Некорректный платёж");

  const status = normalizePaymentStatus(payload.status);
  if (!status) throw httpError("Некорректный статус платежа");

  const currentResult = await client.query(
    `
      SELECT
        p.*,
        COALESCE(p.payment_method, p.method, 'cash') AS current_method
      FROM payments p
      WHERE p.id = $1
      FOR UPDATE
    `,
    [id]
  );

  const payment = currentResult.rows[0];
  if (!payment) throw httpError("Платёж не найден", 404);

  const oldStatus = payment.status || "pending";
  const method = normalizePaymentMethod(payload.payment_method || payload.method || payment.current_method || "cash");
  if (!method) throw httpError("Некорректный способ оплаты");

  if (actor.role !== "admin") {
    throw httpError("Недостаточно прав", 403);
  }

  if (status === "refunded" && oldStatus !== "paid") {
    throw httpError("Возврат доступен только для оплаченного платежа");
  }

  let paidAtExpression = "paid_at";
  if (status === "paid") paidAtExpression = "COALESCE(paid_at, NOW())";
  if (["pending", "cancelled", "failed"].includes(status)) paidAtExpression = "NULL";

  await client.query(
    `
      UPDATE payments
      SET status = $1,
          payment_method = $2,
          method = $2,
          paid_at = ${paidAtExpression},
          comment = COALESCE($3, comment),
          updated_at = NOW()
      WHERE id = $4
    `,
    [status, method, cleanText(payload.comment) || null, id]
  );

  if (oldStatus !== status) {
    await recordPaymentHistory(
      client,
      id,
      oldStatus,
      status,
      actor.userId || null,
      cleanText(payload.comment) || `Статус изменён: ${oldStatus} → ${status}`
    );
  }

  return getPaymentById(id, client);
}

async function payPatientPayment(paymentId, userId, client = pool) {
  const patient = await getCurrentPatient(userId, client);
  if (!patient) throw httpError("Профиль пациента не найден", 404);

  const id = toPositiveInt(paymentId);
  if (!id) throw httpError("Некорректный платёж");

  const currentResult = await client.query(
    "SELECT * FROM payments WHERE id = $1 FOR UPDATE",
    [id]
  );

  const payment = currentResult.rows[0];
  if (!payment) throw httpError("Платёж не найден", 404);
  if (Number(payment.patient_id) !== Number(patient.id)) throw httpError("Недостаточно прав", 403);

  const status = payment.status || "pending";
  if (status === "paid") throw httpError("Платёж уже оплачен");
  if (status !== "pending") throw httpError("Оплатить можно только платеж в ожидании оплаты");

  await client.query(
    `
      UPDATE payments
      SET status = 'paid',
          payment_method = 'online',
          method = 'online',
          paid_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
    `,
    [id]
  );

  await recordPaymentHistory(
    client,
    id,
    "pending",
    "paid",
    userId,
    "Пациент подтвердил онлайн-оплату"
  );

  return getPaymentById(id, client);
}

async function cancelPendingPaymentsForAppointment(client, appointmentId, actorUserId = null, comment = "Запись отменена") {
  const result = await client.query(
    `
      UPDATE payments
      SET status = 'cancelled',
          paid_at = NULL,
          updated_at = NOW(),
          comment = COALESCE(NULLIF(comment, ''), $2)
      WHERE appointment_id = $1
        AND COALESCE(status, 'pending') = 'pending'
      RETURNING id
    `,
    [appointmentId, comment]
  );

  for (const row of result.rows) {
    await recordPaymentHistory(
      client,
      row.id,
      "pending",
      "cancelled",
      actorUserId,
      comment
    );
    await notifyPaymentCancelledForAdmins(client, row.id);
  }

  return result.rows.length;
}

async function getPaymentHistory(paymentId, client = pool) {
  const id = toPositiveInt(paymentId);
  if (!id) throw httpError("Некорректный платёж");

  const result = await client.query(
    `
      SELECT
        h.id,
        h.payment_id,
        h.old_status,
        h.new_status,
        h.changed_by_user_id,
        COALESCE(u.name, u.email, '') AS changed_by_name,
        to_char(h.changed_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS changed_at,
        COALESCE(h.comment, '') AS comment
      FROM payment_history h
      LEFT JOIN users u ON u.id = h.changed_by_user_id
      WHERE h.payment_id = $1
      ORDER BY h.changed_at DESC, h.id DESC
    `,
    [id]
  );

  return result.rows;
}

module.exports = {
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  cancelPendingPaymentsForAppointment,
  changePaymentStatus,
  createPayment,
  createPaymentForAppointment,
  getCurrentPatient,
  getPaymentById,
  getPaymentHistory,
  httpError,
  listPayments,
  normalizePaymentMethod,
  normalizePaymentStatus,
  paymentSelect,
  payPatientPayment,
  recordPaymentHistory,
  syncPendingPaymentForAppointment,
  toPositiveInt
};
