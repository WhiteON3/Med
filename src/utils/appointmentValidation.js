const pool = require("../db");
const {
  refreshExpiredDoctorAvailability
} = require("./doctorAvailability");
const {
  assertAppointmentBookable,
  lockDoctorDaySchedule
} = require("./doctorSchedule");

const APPOINTMENT_STATUSES = new Set(["active", "completed", "cancelled"]);

function toPositiveInt(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function dateOnly(value) {
  if (!value) return null;
  const raw = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) return null;
  return raw;
}

function timeOnly(value) {
  if (!value) return null;
  const raw = String(value).trim().slice(0, 5);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : null;
}

function isPastAppointment(date, time) {
  const value = new Date(`${date}T${time}`);
  return Number.isNaN(value.getTime()) || value.getTime() < Date.now();
}

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function mergeAppointmentPayload(payload = {}, existing = null) {
  const status = payload.status || existing?.status || "active";

  return {
    patient_id: toPositiveInt(payload.patient_id ?? existing?.patient_id),
    doctor_id: toPositiveInt(payload.doctor_id ?? existing?.doctor_id),
    service_id: toPositiveInt(payload.service_id ?? existing?.service_id),
    date: dateOnly(payload.date ?? existing?.date),
    time: timeOnly(payload.time ?? existing?.time),
    comment: payload.comment !== undefined ? String(payload.comment || "").trim() || null : existing?.comment || null,
    status: APPOINTMENT_STATUSES.has(status) ? status : null
  };
}

async function loadAppointment(id, client = pool) {
  const appointmentId = toPositiveInt(id);
  if (!appointmentId) return null;

  const result = await client.query(
    `
      SELECT
        id,
        patient_id,
        doctor_id,
        service_id,
        to_char(date, 'YYYY-MM-DD') AS date,
        to_char(time, 'HH24:MI') AS time,
        COALESCE(status, 'active') AS status,
        comment
      FROM appointments
      WHERE id = $1
      LIMIT 1
    `,
    [appointmentId]
  );

  return result.rows[0] || null;
}

async function validateAppointment(payload, options = {}) {
  const client = options.client || pool;
  const existing = options.existing || null;
  const appointmentId = options.appointmentId || existing?.id || null;
  const data = mergeAppointmentPayload(payload, existing);

  if (!data.status) {
    throw httpError("Некорректный статус записи");
  }

  if (!data.patient_id) throw httpError("Пациент обязателен");
  if (!data.service_id) throw httpError("Услуга обязательна");
  if (!data.doctor_id) throw httpError("Врач обязателен");
  if (!data.date || !data.time) throw httpError("Дата и время обязательны");

  await refreshExpiredDoctorAvailability(client);

  const patientResult = await client.query("SELECT id FROM patients WHERE id = $1 LIMIT 1", [data.patient_id]);
  const serviceResult = await client.query(
    "SELECT id, name, COALESCE(status, 'active') AS status, COALESCE(duration, 30)::int AS duration FROM services WHERE id = $1 LIMIT 1",
    [data.service_id]
  );
  const doctorResult = await client.query(
    `
      SELECT
        id,
        name,
        specialization,
        COALESCE(status, 'active') AS status,
        COALESCE(is_active, true) AS is_active,
        COALESCE(availability_status, 'active') AS availability_status,
        to_char(inactive_until, 'YYYY-MM-DD') AS inactive_until
      FROM doctors
      WHERE id = $1
      LIMIT 1
    `,
    [data.doctor_id]
  );
  const linkResult = await client.query(
    "SELECT id FROM doctor_services WHERE doctor_id = $1 AND service_id = $2 LIMIT 1",
    [data.doctor_id, data.service_id]
  );

  if (!patientResult.rows.length) throw httpError("Пациент не найден", 404);
  if (!serviceResult.rows.length) throw httpError("Услуга не найдена", 404);
  if (serviceResult.rows[0].status !== "active" && data.status === "active") {
    throw httpError("Услуга недоступна");
  }

  const doctor = doctorResult.rows[0];
  if (!doctor) throw httpError("Врач не найден", 404);

  if (!linkResult.rows.length) {
    throw httpError("Этот врач не выполняет выбранную услугу");
  }

  if (data.status === "active") {
    if (isPastAppointment(data.date, data.time)) {
      throw httpError("Нельзя создать запись в прошлом");
    }

    await lockDoctorDaySchedule(data.doctor_id, data.date, client);

    await assertAppointmentBookable({
      doctorId: data.doctor_id,
      serviceId: data.service_id,
      date: data.date,
      time: data.time,
      appointmentId,
      client
    });
  }

  return data;
}

module.exports = {
  APPOINTMENT_STATUSES,
  loadAppointment,
  validateAppointment
};
