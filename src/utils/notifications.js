const pool = require("../db");
const { cleanText, toPositiveInt } = require("./security");

const NOTIFICATION_TYPES = new Set([
  "appointment_created",
  "appointment_cancelled",
  "appointment_completed",
  "new_payment",
  "payment_paid",
  "payment_cancelled",
  "doctor_new_appointment",
  "system_notification"
]);

const ENTITY_TYPES = new Set(["appointment", "payment", "system"]);

function publicText(value, max, fallback) {
  const text = cleanText(value, { max }).replace(/\u0000/g, "");
  return text || fallback;
}

function normalizeType(type) {
  const normalized = cleanText(type, { max: 80 });
  return NOTIFICATION_TYPES.has(normalized) ? normalized : "system_notification";
}

function normalizeEntityType(entityType) {
  const normalized = cleanText(entityType, { max: 40 });
  return ENTITY_TYPES.has(normalized) ? normalized : "system";
}

function formatDateRu(value) {
  if (!value) return "указанную дату";
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "long",
    year: "numeric"
  });
}

function formatTime(value) {
  return value ? String(value).slice(0, 5) : "указанное время";
}

function formatMoney(value, currency = "RUB") {
  return Number(value || 0).toLocaleString("ru-RU", {
    style: "currency",
    currency: currency || "RUB",
    maximumFractionDigits: currency === "RUB" ? 0 : 2
  });
}

async function createNotification(client = pool, payload = {}) {
  const userId = toPositiveInt(payload.userId || payload.user_id);
  if (!userId) return null;

  const title = publicText(payload.title, 140, "Уведомление");
  const message = publicText(payload.message, 700, "Новое уведомление");
  const type = normalizeType(payload.type);
  const entityType = normalizeEntityType(payload.entityType || payload.entity_type);
  const entityId = toPositiveInt(payload.entityId || payload.entity_id);

  const result = await client.query(
    `
      INSERT INTO notifications (
        user_id,
        title,
        message,
        type,
        entity_type,
        entity_id
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING
        id,
        user_id,
        title,
        message,
        type,
        is_read,
        entity_type,
        entity_id,
        to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at
    `,
    [userId, title, message, type, entityType, entityId || null]
  );

  return result.rows[0] || null;
}

async function getAdminUserIds(client = pool) {
  const result = await client.query(
    "SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC"
  );

  return result.rows.map((row) => row.id);
}

async function createNotificationsForUsers(client, userIds, payload) {
  const created = [];
  const uniqueUserIds = [...new Set((userIds || []).map(toPositiveInt).filter(Boolean))];

  for (const userId of uniqueUserIds) {
    const notification = await createNotification(client, {
      ...payload,
      userId
    });
    if (notification) created.push(notification);
  }

  return created;
}

async function notifyAdmins(client, payload) {
  const adminUserIds = await getAdminUserIds(client);
  return createNotificationsForUsers(client, adminUserIds, payload);
}

async function loadAppointmentNotificationContext(client, appointmentId) {
  const id = toPositiveInt(appointmentId);
  if (!id) return null;

  const result = await client.query(
    `
      SELECT
        a.id,
        a.patient_id,
        a.doctor_id,
        a.service_id,
        to_char(a.date, 'YYYY-MM-DD') AS date,
        to_char(a.time, 'HH24:MI') AS time,
        p.user_id AS patient_user_id,
        d.user_id AS doctor_user_id,
        COALESCE(NULLIF(p.name, ''), pu.name, p.email, pu.email, 'Пациент') AS patient_name,
        COALESCE(NULLIF(d.name, ''), du.name, d.email, du.email, 'Врач') AS doctor_name,
        COALESCE(s.name, 'услугу') AS service_name
      FROM appointments a
      LEFT JOIN patients p ON p.id = a.patient_id
      LEFT JOIN users pu ON pu.id = p.user_id
      LEFT JOIN doctors d ON d.id = a.doctor_id
      LEFT JOIN users du ON du.id = d.user_id
      LEFT JOIN services s ON s.id = a.service_id
      WHERE a.id = $1
      LIMIT 1
    `,
    [id]
  );

  return result.rows[0] || null;
}

async function notifyAppointmentCreated(client, appointmentId) {
  const appointment = await loadAppointmentNotificationContext(client, appointmentId);
  if (!appointment) return [];

  const date = formatDateRu(appointment.date);
  const time = formatTime(appointment.time);
  const created = [];

  if (appointment.patient_user_id) {
    const patientNotification = await createNotification(client, {
      userId: appointment.patient_user_id,
      title: "Запись создана",
      message: `Вы успешно записались на приём к врачу ${appointment.doctor_name} на ${date} в ${time}.`,
      type: "appointment_created",
      entityType: "appointment",
      entityId: appointment.id
    });
    if (patientNotification) created.push(patientNotification);
  }

  if (appointment.doctor_user_id) {
    const doctorNotification = await createNotification(client, {
      userId: appointment.doctor_user_id,
      title: "Новая запись",
      message: `Пациент ${appointment.patient_name} записался к вам на ${date} в ${time}.`,
      type: "doctor_new_appointment",
      entityType: "appointment",
      entityId: appointment.id
    });
    if (doctorNotification) created.push(doctorNotification);
  }

  return created;
}

async function notifyAppointmentCancelled(client, appointmentId) {
  const appointment = await loadAppointmentNotificationContext(client, appointmentId);
  if (!appointment?.patient_user_id) return [];

  const date = formatDateRu(appointment.date);
  return createNotificationsForUsers(client, [appointment.patient_user_id], {
    title: "Запись отменена",
    message: `Ваша запись на ${date} была отменена.`,
    type: "appointment_cancelled",
    entityType: "appointment",
    entityId: appointment.id
  });
}

async function notifyAppointmentCompleted(client, appointmentId) {
  const appointment = await loadAppointmentNotificationContext(client, appointmentId);
  if (!appointment?.patient_user_id) return [];

  const date = formatDateRu(appointment.date);
  return createNotificationsForUsers(client, [appointment.patient_user_id], {
    title: "Приём завершён",
    message: `Ваш приём у врача ${appointment.doctor_name} на ${date} завершён.`,
    type: "appointment_completed",
    entityType: "appointment",
    entityId: appointment.id
  });
}

async function loadPaymentNotificationContext(client, paymentId) {
  const id = toPositiveInt(paymentId);
  if (!id) return null;

  const result = await client.query(
    `
      SELECT
        p.id,
        p.patient_id,
        p.appointment_id,
        p.service_id,
        COALESCE(NULLIF(p.patient_name, ''), pt.name, pu.name, pt.email, pu.email, 'Пациент') AS patient_name,
        COALESCE(NULLIF(p.service_name, ''), s.name, 'услугу') AS service_name,
        p.amount::float AS amount,
        COALESCE(p.currency, s.currency, 'RUB') AS currency,
        COALESCE(p.status, 'pending') AS status
      FROM payments p
      LEFT JOIN patients pt ON pt.id = p.patient_id
      LEFT JOIN users pu ON pu.id = pt.user_id
      LEFT JOIN appointments a ON a.id = p.appointment_id
      LEFT JOIN services s ON s.id = COALESCE(p.service_id, a.service_id)
      WHERE p.id = $1
      LIMIT 1
    `,
    [id]
  );

  return result.rows[0] || null;
}

async function notifyPaymentCreatedForAdmins(client, paymentId) {
  const payment = await loadPaymentNotificationContext(client, paymentId);
  if (!payment) return [];

  return notifyAdmins(client, {
    title: "Новый платёж",
    message: `Создан платёж пациента ${payment.patient_name} за услугу "${payment.service_name}" на сумму ${formatMoney(payment.amount, payment.currency)}.`,
    type: "new_payment",
    entityType: "payment",
    entityId: payment.id
  });
}

async function notifyPaymentPaidForAdmins(client, paymentId) {
  const payment = await loadPaymentNotificationContext(client, paymentId);
  if (!payment) return [];

  return notifyAdmins(client, {
    title: "Платёж оплачен",
    message: `Пациент ${payment.patient_name} оплатил услугу "${payment.service_name}" на сумму ${formatMoney(payment.amount, payment.currency)}.`,
    type: "payment_paid",
    entityType: "payment",
    entityId: payment.id
  });
}

async function notifyPaymentCancelledForAdmins(client, paymentId) {
  const payment = await loadPaymentNotificationContext(client, paymentId);
  if (!payment) return [];

  return notifyAdmins(client, {
    title: "Платёж отменён",
    message: `Платёж пациента ${payment.patient_name} за услугу "${payment.service_name}" был отменён.`,
    type: "payment_cancelled",
    entityType: "payment",
    entityId: payment.id
  });
}

module.exports = {
  ENTITY_TYPES,
  NOTIFICATION_TYPES,
  createNotification,
  createNotificationsForUsers,
  notifyAdmins,
  notifyAppointmentCancelled,
  notifyAppointmentCompleted,
  notifyAppointmentCreated,
  notifyPaymentCancelledForAdmins,
  notifyPaymentCreatedForAdmins,
  notifyPaymentPaidForAdmins
};
