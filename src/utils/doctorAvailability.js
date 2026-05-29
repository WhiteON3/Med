const pool = require("../db");

const AVAILABILITY_STATUSES = new Set([
  "active",
  "inactive",
  "vacation",
  "sick_leave"
]);

const STATUS_LABELS = {
  active: "Работает",
  inactive: "Не работает",
  vacation: "В отпуске",
  sick_leave: "Больничный"
};

function dateOnly(value) {
  if (!value) return null;
  const raw = String(value).slice(0, 10);
  const date = new Date(`${raw}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return raw;
}

function todayLocal() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function formatDateRu(value) {
  const raw = dateOnly(value);
  if (!raw) return "";
  return new Date(`${raw}T00:00:00`).toLocaleDateString("ru-RU");
}

function daysFromToday(value) {
  const raw = dateOnly(value);
  if (!raw) return null;
  const target = new Date(`${raw}T00:00:00`);
  return Math.round((target.getTime() - todayLocal().getTime()) / 86400000);
}

function normalizeAvailabilityPayload(body = {}) {
  const requestedStatus = body.availability_status || (body.is_active === false ? "inactive" : "active");
  const availabilityStatus = AVAILABILITY_STATUSES.has(requestedStatus)
    ? requestedStatus
    : null;

  if (!availabilityStatus) {
    return { error: "Некорректный статус доступности врача" };
  }

  if (availabilityStatus === "active" || body.is_active === true) {
    return {
      value: {
        is_active: true,
        availability_status: "active",
        inactive_until: null,
        inactive_reason: null
      }
    };
  }

  const inactiveUntil = dateOnly(body.inactive_until);
  if (!inactiveUntil) {
    return { error: "Укажите дату окончания недоступности врача" };
  }

  const dayDiff = daysFromToday(inactiveUntil);
  if (dayDiff < 0) {
    return { error: "Дата окончания недоступности не может быть в прошлом" };
  }

  if (dayDiff > 14) {
    return { error: "Врач не может быть неактивен больше 14 дней подряд" };
  }

  return {
    value: {
      is_active: false,
      availability_status: availabilityStatus,
      inactive_until: inactiveUntil,
      inactive_reason: body.inactive_reason?.trim() || null
    }
  };
}

async function refreshExpiredDoctorAvailability(client = pool) {
  await client.query(`
    UPDATE doctors
    SET is_active = true,
        availability_status = 'active',
        inactive_until = NULL,
        inactive_reason = NULL,
        updated_at = NOW()
    WHERE COALESCE(availability_status, 'active') <> 'active'
      AND inactive_until IS NOT NULL
      AND inactive_until < CURRENT_DATE
  `);
}

async function updateDoctorAvailability(doctorId, body, client = pool) {
  const normalized = normalizeAvailabilityPayload(body);
  if (normalized.error) {
    const error = new Error(normalized.error);
    error.status = 400;
    throw error;
  }

  const value = normalized.value;
  const result = await client.query(
    `
      UPDATE doctors
      SET is_active = $1,
          availability_status = $2,
          inactive_until = $3::date,
          inactive_reason = $4,
          updated_at = NOW()
      WHERE id = $5
      RETURNING *
    `,
    [
      value.is_active,
      value.availability_status,
      value.inactive_until,
      value.inactive_reason,
      doctorId
    ]
  );

  if (!result.rows.length) {
    const error = new Error("Врач не найден");
    error.status = 404;
    throw error;
  }

  return withAvailabilityLabel(result.rows[0]);
}

function withAvailabilityLabel(doctor) {
  const status = doctor.availability_status || "active";
  const until = dateOnly(doctor.inactive_until);
  let label = STATUS_LABELS[status] || "Не работает";

  if (status === "vacation" && until) label = `В отпуске до ${formatDateRu(until)}`;
  if (status === "sick_leave" && until) label = `Больничный до ${formatDateRu(until)}`;
  if (status === "inactive" && until) label = `Не работает до ${formatDateRu(until)}`;
  if (doctor.status && doctor.status !== "active") label = "Не работает";

  return {
    ...doctor,
    is_active: doctor.is_active !== false,
    availability_status: status,
    inactive_until: until,
    availability_label: label
  };
}

function doctorAvailableWhere(alias = "d") {
  return `
    COALESCE(${alias}.status, 'active') = 'active'
    AND COALESCE(${alias}.is_active, true) = true
    AND COALESCE(${alias}.availability_status, 'active') = 'active'
  `;
}

function doctorUnavailableMessage(doctor) {
  if (!doctor || doctor.status !== "active") {
    return "Врач сейчас не работает";
  }

  const status = doctor.availability_status || "active";
  const until = dateOnly(doctor.inactive_until);

  if (status === "vacation" && until) return `Врач недоступен до ${formatDateRu(until)}`;
  if (status === "sick_leave" && until) return `Врач недоступен до ${formatDateRu(until)}`;
  if (status !== "active" || doctor.is_active === false) return "Врач сейчас не работает";

  return null;
}

module.exports = {
  AVAILABILITY_STATUSES,
  doctorAvailableWhere,
  doctorUnavailableMessage,
  normalizeAvailabilityPayload,
  refreshExpiredDoctorAvailability,
  updateDoctorAvailability,
  withAvailabilityLabel
};
