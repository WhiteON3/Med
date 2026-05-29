const pool = require("../db");
const {
  cleanText,
  httpError,
  requireIsoDate,
  requirePositiveInt
} = require("./security");

const ABSENCE_TYPES = new Set(["vacation", "sick_leave", "personal", "training", "unavailable"]);
const ABSENCE_LABELS = {
  vacation: "Врач находится в отпуске",
  sick_leave: "Врач находится на больничном",
  personal: "Врач недоступен по личным обстоятельствам",
  training: "Врач находится на обучении",
  unavailable: "Врач недоступен"
};

const DAY_NAMES = {
  1: "Понедельник",
  2: "Вторник",
  3: "Среда",
  4: "Четверг",
  5: "Пятница",
  6: "Суббота",
  7: "Воскресенье"
};

const DEFAULT_SLOT_STEP_MINUTES = 30;

function timeOnly(value, label = "Некорректное время") {
  const raw = String(value || "").trim().slice(0, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) {
    throw httpError(label, 400);
  }
  return raw;
}

function optionalTime(value) {
  if (value === undefined || value === null || value === "") return null;
  return timeOnly(value);
}

function dayOfWeek(value) {
  const day = Number(value);
  if (!Number.isInteger(day) || day < 1 || day > 7) {
    throw httpError("Некорректный день недели", 400);
  }
  return day;
}

function dateToDayOfWeek(value) {
  const raw = requireIsoDate(value);
  const day = new Date(`${raw}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

function timeToMinutes(value) {
  const [hours, minutes] = String(value || "00:00").slice(0, 5).split(":").map(Number);
  return hours * 60 + minutes;
}

function minutesToTime(value) {
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function intervalsOverlap(startA, endA, startB, endB) {
  return startA < endB && endA > startB;
}

function todayInput() {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 10);
}

function isPastDateTime(date, time) {
  const value = new Date(`${date}T${time}:00`);
  return Number.isNaN(value.getTime()) || value.getTime() < Date.now();
}

function isDoctorUnavailableOnDate(doctor, date) {
  if (!doctor || doctor.status !== "active") {
    return "Врач сейчас не работает";
  }

  if (doctor.is_active === false) {
    const status = doctor.availability_status || "inactive";
    if (status === "vacation") return "Врач находится в отпуске";
    if (status === "sick_leave") return "Врач находится на больничном";
    return "Врач сейчас не работает";
  }

  const status = doctor.availability_status || "active";
  const inactiveUntil = doctor.inactive_until ? String(doctor.inactive_until).slice(0, 10) : null;
  const appliesToDate = inactiveUntil ? date <= inactiveUntil : status !== "active";

  if (!appliesToDate) return null;
  if (status === "vacation") return "Врач находится в отпуске";
  if (status === "sick_leave") return "Врач находится на больничном";
  if (status !== "active") return "Врач сейчас не работает";
  return null;
}

function normalizeDuration(value) {
  const duration = Number(value || 30);
  if (!Number.isInteger(duration) || duration <= 0 || duration > 12 * 60) {
    throw httpError("Некорректная длительность услуги", 400);
  }
  return duration;
}

async function ensureDoctorWorkingHours(doctorId, client = pool) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  await client.query(
    `
      INSERT INTO doctor_working_hours (doctor_id, day_of_week, start_time, end_time, is_working)
      SELECT
        $1,
        day.day_of_week,
        CASE WHEN day.day_of_week BETWEEN 1 AND 5 THEN COALESCE(cs.workday_start, '09:00'::time) ELSE NULL END,
        CASE WHEN day.day_of_week BETWEEN 1 AND 5 THEN COALESCE(cs.workday_end, '18:00'::time) ELSE NULL END,
        day.day_of_week BETWEEN 1 AND 5
      FROM generate_series(1, 7) AS day(day_of_week)
      LEFT JOIN clinic_settings cs ON cs.id = 1
      ON CONFLICT (doctor_id, day_of_week) DO NOTHING
    `,
    [id]
  );
}

async function loadDoctorCore(doctorId, client = pool) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  const result = await client.query(
    `
      SELECT
        id,
        user_id,
        COALESCE(NULLIF(name, ''), 'Врач') AS name,
        COALESCE(status, 'active') AS status,
        COALESCE(is_active, true) AS is_active,
        COALESCE(availability_status, 'active') AS availability_status,
        to_char(inactive_until, 'YYYY-MM-DD') AS inactive_until,
        COALESCE(inactive_reason, '') AS inactive_reason
      FROM doctors
      WHERE id = $1
      LIMIT 1
    `,
    [id]
  );

  return result.rows[0] || null;
}

async function loadServiceCore(serviceId, client = pool) {
  const id = requirePositiveInt(serviceId, "Некорректная услуга");
  const result = await client.query(
    `
      SELECT
        id,
        name,
        COALESCE(status, 'active') AS status,
        COALESCE(duration, 30)::int AS duration
      FROM services
      WHERE id = $1
      LIMIT 1
    `,
    [id]
  );

  return result.rows[0] || null;
}

async function loadDoctorSchedule(doctorId, client = pool, options = {}) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  await ensureDoctorWorkingHours(id, client);

  const doctor = await loadDoctorCore(id, client);
  const workingHours = await client.query(
    `
      SELECT
        id,
        doctor_id,
        day_of_week,
        to_char(start_time, 'HH24:MI') AS start_time,
        to_char(end_time, 'HH24:MI') AS end_time,
        COALESCE(is_working, false) AS is_working
      FROM doctor_working_hours
      WHERE doctor_id = $1
      ORDER BY day_of_week ASC
    `,
    [id]
  );
  const breaks = await client.query(
    `
      SELECT
        id,
        doctor_id,
        day_of_week,
        to_char(start_time, 'HH24:MI') AS start_time,
        to_char(end_time, 'HH24:MI') AS end_time,
        COALESCE(title, 'Перерыв') AS title,
        to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at
      FROM doctor_breaks
      WHERE doctor_id = $1
      ORDER BY day_of_week ASC, start_time ASC, id ASC
    `,
    [id]
  );
  const absences = await client.query(
    `
      SELECT
        id,
        doctor_id,
        type,
        to_char(start_date, 'YYYY-MM-DD') AS start_date,
        to_char(end_date, 'YYYY-MM-DD') AS end_date,
        COALESCE(reason, '') AS reason,
        created_by,
        to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
        to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at
      FROM doctor_absences
      WHERE doctor_id = $1
        AND end_date >= CURRENT_DATE
      ORDER BY start_date ASC, id ASC
    `,
    [id]
  );
  const exceptions = await client.query(
    `
      SELECT
        id,
        doctor_id,
        to_char(date, 'YYYY-MM-DD') AS date,
        to_char(start_time, 'HH24:MI') AS start_time,
        to_char(end_time, 'HH24:MI') AS end_time,
        COALESCE(is_working, false) AS is_working,
        COALESCE(reason, '') AS reason,
        to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at
      FROM doctor_schedule_exceptions
      WHERE doctor_id = $1
        AND date >= CURRENT_DATE
      ORDER BY date ASC, id ASC
    `,
    [id]
  );
  const futureAppointments = options.includeAppointments === false
    ? { rows: [] }
    : await client.query(
        `
          SELECT
            a.id,
            a.patient_id,
            a.service_id,
            to_char(a.date, 'YYYY-MM-DD') AS date,
            to_char(a.time, 'HH24:MI') AS time,
            COALESCE(a.status, 'active') AS status,
            COALESCE(p.name, pu.name, p.email, pu.email, 'Пациент') AS patient_name,
            COALESCE(s.name, 'Услуга') AS service_name,
            COALESCE(s.duration, 30)::int AS service_duration
          FROM appointments a
          LEFT JOIN patients p ON p.id = a.patient_id
          LEFT JOIN users pu ON pu.id = p.user_id
          LEFT JOIN services s ON s.id = a.service_id
          WHERE a.doctor_id = $1
            AND COALESCE(a.status, 'active') = 'active'
            AND (a.date > CURRENT_DATE OR (a.date = CURRENT_DATE AND a.time >= CURRENT_TIME::time))
          ORDER BY a.date ASC, a.time ASC, a.id ASC
        `,
        [id]
      );

  if (!doctor) {
    throw httpError("Врач не найден", 404);
  }

  return {
    doctor,
    working_hours: workingHours.rows.map((row) => ({
      ...row,
      day_name: DAY_NAMES[row.day_of_week] || ""
    })),
    breaks: breaks.rows.map((row) => ({
      ...row,
      day_name: DAY_NAMES[row.day_of_week] || ""
    })),
    absences: absences.rows.map((row) => ({
      ...row,
      label: ABSENCE_LABELS[row.type] || "Недоступен"
    })),
    exceptions: exceptions.rows,
    future_appointments: futureAppointments.rows
  };
}

function normalizeWorkingHours(rows) {
  if (!Array.isArray(rows)) {
    throw httpError("Передайте расписание на 7 дней", 400);
  }

  const byDay = new Map();
  for (const row of rows) {
    const day = dayOfWeek(row.day_of_week);
    if (byDay.has(day)) {
      throw httpError("Каждый день недели должен быть указан один раз", 400);
    }

    const isWorking = Boolean(row.is_working);
    const start = isWorking ? timeOnly(row.start_time, "Укажите начало рабочего дня") : optionalTime(row.start_time);
    const end = isWorking ? timeOnly(row.end_time, "Укажите окончание рабочего дня") : optionalTime(row.end_time);

    if (isWorking && timeToMinutes(start) >= timeToMinutes(end)) {
      throw httpError("Начало рабочего дня должно быть раньше окончания", 400);
    }

    if (isWorking && timeToMinutes(end) - timeToMinutes(start) < 30) {
      throw httpError("Рабочий день должен длиться минимум 30 минут", 400);
    }

    byDay.set(day, {
      day_of_week: day,
      start_time: isWorking ? start : null,
      end_time: isWorking ? end : null,
      is_working: isWorking
    });
  }

  for (let day = 1; day <= 7; day += 1) {
    if (!byDay.has(day)) {
      throw httpError("У врача должно быть расписание на 7 дней", 400);
    }
  }

  return Array.from(byDay.values()).sort((left, right) => left.day_of_week - right.day_of_week);
}

async function saveDoctorWorkingHours(doctorId, rows, client = pool) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  const normalized = normalizeWorkingHours(rows);
  await ensureDoctorWorkingHours(id, client);

  for (const row of normalized) {
    await client.query(
      `
        INSERT INTO doctor_working_hours (doctor_id, day_of_week, start_time, end_time, is_working, updated_at)
        VALUES ($1, $2, $3::time, $4::time, $5, NOW())
        ON CONFLICT (doctor_id, day_of_week)
        DO UPDATE SET
          start_time = EXCLUDED.start_time,
          end_time = EXCLUDED.end_time,
          is_working = EXCLUDED.is_working,
          updated_at = NOW()
      `,
      [id, row.day_of_week, row.start_time, row.end_time, row.is_working]
    );
  }
}

async function loadDayAvailability(doctorId, date, client = pool) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  const rawDate = requireIsoDate(date);
  const dow = dateToDayOfWeek(rawDate);
  await ensureDoctorWorkingHours(id, client);

  const absenceResult = await client.query(
    `
      SELECT
        id,
        type,
        to_char(start_date, 'YYYY-MM-DD') AS start_date,
        to_char(end_date, 'YYYY-MM-DD') AS end_date,
        COALESCE(reason, '') AS reason
      FROM doctor_absences
      WHERE doctor_id = $1
        AND $2::date BETWEEN start_date AND end_date
      ORDER BY start_date ASC, id ASC
      LIMIT 1
    `,
    [id, rawDate]
  );

  const absence = absenceResult.rows[0] || null;
  if (absence) {
    return {
      date: rawDate,
      day_of_week: dow,
      is_working: false,
      reason: ABSENCE_LABELS[absence.type] || "Врач недоступен",
      absence,
      breaks: []
    };
  }

  const exceptionResult = await client.query(
    `
      SELECT
        id,
        to_char(date, 'YYYY-MM-DD') AS date,
        to_char(start_time, 'HH24:MI') AS start_time,
        to_char(end_time, 'HH24:MI') AS end_time,
        COALESCE(is_working, false) AS is_working,
        COALESCE(reason, '') AS reason
      FROM doctor_schedule_exceptions
      WHERE doctor_id = $1
        AND date = $2::date
      LIMIT 1
    `,
    [id, rawDate]
  );
  const exception = exceptionResult.rows[0] || null;

  let work = null;
  if (exception) {
    work = {
      is_working: exception.is_working,
      start_time: exception.start_time,
      end_time: exception.end_time,
      source: "exception",
      exception
    };
  } else {
    const workResult = await client.query(
      `
        SELECT
          id,
          day_of_week,
          to_char(start_time, 'HH24:MI') AS start_time,
          to_char(end_time, 'HH24:MI') AS end_time,
          COALESCE(is_working, false) AS is_working
        FROM doctor_working_hours
        WHERE doctor_id = $1
          AND day_of_week = $2
        LIMIT 1
      `,
      [id, dow]
    );
    work = {
      ...(workResult.rows[0] || { is_working: false }),
      source: "weekly"
    };
  }

  if (!work.is_working) {
    return {
      date: rawDate,
      day_of_week: dow,
      is_working: false,
      reason: "Врач не работает в выбранный день",
      exception,
      breaks: []
    };
  }

  const breaks = await client.query(
    `
      SELECT
        id,
        day_of_week,
        to_char(start_time, 'HH24:MI') AS start_time,
        to_char(end_time, 'HH24:MI') AS end_time,
        COALESCE(title, 'Перерыв') AS title
      FROM doctor_breaks
      WHERE doctor_id = $1
        AND day_of_week = $2
      ORDER BY start_time ASC, id ASC
    `,
    [id, dow]
  );

  return {
    date: rawDate,
    day_of_week: dow,
    is_working: true,
    start_time: work.start_time,
    end_time: work.end_time,
    source: work.source,
    exception,
    breaks: breaks.rows
  };
}

async function activeAppointmentsForDay(doctorId, date, client = pool, appointmentId = null) {
  const params = [doctorId, date];
  let excludeSql = "";
  if (appointmentId) {
    params.push(appointmentId);
    excludeSql = `AND a.id <> $${params.length}`;
  }

  const result = await runWithScheduleReadContext(client, () => (
    client.query(
      `
        SELECT
          a.id,
          to_char(a.time, 'HH24:MI') AS time,
          COALESCE(s.duration, 30)::int AS duration
        FROM appointments a
        LEFT JOIN services s ON s.id = a.service_id
        WHERE a.doctor_id = $1
          AND a.date = $2::date
          AND COALESCE(a.status, 'active') = 'active'
          ${excludeSql}
        ORDER BY a.time ASC, a.id ASC
      `,
      params
    )
  ));

  return result.rows;
}

async function runWithScheduleReadContext(client, fn) {
  const store = pool.currentStore?.();
  if (!store?.context || store.context.role === "admin") {
    return fn();
  }

  await pool.applySessionContext(client, {
    ...store.context,
    role: "admin"
  });

  try {
    return await fn();
  } finally {
    await pool.applySessionContext(client, store.context);
  }
}

async function lockDoctorDaySchedule(doctorId, date, client = pool) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  const rawDate = requireIsoDate(date);
  await client.query(
    "SELECT pg_advisory_xact_lock($1::integer, ($2::date - DATE '2000-01-01')::integer)",
    [id, rawDate]
  );
}

async function assertSlotFitsSchedule({ doctorId, date, time, duration, appointmentId = null, client = pool }) {
  const rawDate = requireIsoDate(date);
  const rawTime = timeOnly(time);
  const serviceDuration = normalizeDuration(duration);
  const availability = await loadDayAvailability(doctorId, rawDate, client);

  if (!availability.is_working) {
    throw httpError(availability.reason || "Врач не работает в выбранный день", 400);
  }

  const start = timeToMinutes(rawTime);
  const end = start + serviceDuration;
  const workStart = timeToMinutes(availability.start_time);
  const workEnd = timeToMinutes(availability.end_time);

  if (start < workStart || start >= workEnd) {
    throw httpError("Врач не работает в выбранное время", 400);
  }

  if (end > workEnd) {
    throw httpError("Выбранная услуга занимает больше времени, чем доступный интервал", 400);
  }

  const overlappingBreak = availability.breaks.find((item) => (
    intervalsOverlap(start, end, timeToMinutes(item.start_time), timeToMinutes(item.end_time))
  ));
  if (overlappingBreak) {
    throw httpError("На это время у врача перерыв", 400);
  }

  const appointments = await activeAppointmentsForDay(doctorId, rawDate, client, appointmentId);
  const busy = appointments.find((item) => {
    const itemStart = timeToMinutes(item.time);
    const itemEnd = itemStart + normalizeDuration(item.duration);
    return intervalsOverlap(start, end, itemStart, itemEnd);
  });

  if (busy) {
    throw httpError("Это время уже занято", 400);
  }

  return availability;
}

async function assertAppointmentBookable({ doctorId, serviceId, date, time, appointmentId = null, client = pool }) {
  const rawDate = requireIsoDate(date);
  const rawTime = timeOnly(time);
  const doctor = await loadDoctorCore(doctorId, client);
  const service = await loadServiceCore(serviceId, client);

  if (!doctor) throw httpError("Врач не найден", 404);
  if (!service) throw httpError("Услуга не найдена", 404);
  if (service.status !== "active") throw httpError("Услуга недоступна", 400);

  const link = await client.query(
    "SELECT id FROM doctor_services WHERE doctor_id = $1 AND service_id = $2 LIMIT 1",
    [doctor.id, service.id]
  );
  if (!link.rows.length) {
    throw httpError("Врач не выполняет выбранную услугу", 400);
  }

  const legacyUnavailable = isDoctorUnavailableOnDate(doctor, rawDate);
  if (legacyUnavailable) {
    throw httpError(legacyUnavailable, 400);
  }

  if (isPastDateTime(rawDate, rawTime)) {
    throw httpError("Нельзя создать запись в прошлом", 400);
  }

  const availability = await assertSlotFitsSchedule({
    doctorId: doctor.id,
    date: rawDate,
    time: rawTime,
    duration: service.duration,
    appointmentId,
    client
  });

  return { doctor, service, availability };
}

async function getAvailableSlots({ doctorId, serviceId, date, client = pool }) {
  const rawDate = requireIsoDate(date);
  const doctor = await loadDoctorCore(doctorId, client);
  const service = await loadServiceCore(serviceId, client);

  if (!doctor) throw httpError("Врач не найден", 404);
  if (!service) throw httpError("Услуга не найдена", 404);
  if (service.status !== "active") throw httpError("Услуга недоступна", 400);

  const link = await client.query(
    "SELECT id FROM doctor_services WHERE doctor_id = $1 AND service_id = $2 LIMIT 1",
    [doctor.id, service.id]
  );
  if (!link.rows.length) {
    throw httpError("Врач не выполняет выбранную услугу", 400);
  }

  if (rawDate < todayInput()) {
    return [];
  }

  if (isDoctorUnavailableOnDate(doctor, rawDate)) {
    return [];
  }

  const availability = await loadDayAvailability(doctor.id, rawDate, client);
  if (!availability.is_working) {
    return [];
  }

  const duration = normalizeDuration(service.duration);
  const workStart = timeToMinutes(availability.start_time);
  const workEnd = timeToMinutes(availability.end_time);
  const breaks = availability.breaks.map((item) => ({
    start: timeToMinutes(item.start_time),
    end: timeToMinutes(item.end_time)
  }));
  const appointments = await activeAppointmentsForDay(doctor.id, rawDate, client);
  const busy = appointments.map((item) => {
    const start = timeToMinutes(item.time);
    return { start, end: start + normalizeDuration(item.duration) };
  });

  const slots = [];
  for (let start = workStart; start + duration <= workEnd; start += DEFAULT_SLOT_STEP_MINUTES) {
    const end = start + duration;
    const slot = minutesToTime(start);
    if (rawDate === todayInput() && isPastDateTime(rawDate, slot)) continue;
    if (breaks.some((item) => intervalsOverlap(start, end, item.start, item.end))) continue;
    if (busy.some((item) => intervalsOverlap(start, end, item.start, item.end))) continue;
    slots.push(slot);
  }

  return slots;
}

async function normalizeBreakPayload(doctorId, body = {}, client = pool, breakId = null) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  const day = dayOfWeek(body.day_of_week);
  const start = timeOnly(body.start_time, "Укажите начало перерыва");
  const end = timeOnly(body.end_time, "Укажите окончание перерыва");

  if (timeToMinutes(start) >= timeToMinutes(end)) {
    throw httpError("Начало перерыва должно быть раньше окончания", 400);
  }

  await ensureDoctorWorkingHours(id, client);
  const workResult = await client.query(
    `
      SELECT
        COALESCE(is_working, false) AS is_working,
        to_char(start_time, 'HH24:MI') AS start_time,
        to_char(end_time, 'HH24:MI') AS end_time
      FROM doctor_working_hours
      WHERE doctor_id = $1
        AND day_of_week = $2
      LIMIT 1
    `,
    [id, day]
  );
  const work = workResult.rows[0];
  if (!work?.is_working) {
    throw httpError("Перерыв должен попадать внутрь рабочего дня", 400);
  }

  const breakStart = timeToMinutes(start);
  const breakEnd = timeToMinutes(end);
  if (breakStart < timeToMinutes(work.start_time) || breakEnd > timeToMinutes(work.end_time)) {
    throw httpError("Перерыв должен попадать внутрь рабочего дня", 400);
  }

  const params = [id, day, start, end];
  let excludeSql = "";
  if (breakId) {
    params.push(breakId);
    excludeSql = `AND id <> $${params.length}`;
  }

  const overlap = await client.query(
    `
      SELECT id
      FROM doctor_breaks
      WHERE doctor_id = $1
        AND day_of_week = $2
        AND start_time < $4::time
        AND end_time > $3::time
        ${excludeSql}
      LIMIT 1
    `,
    params
  );
  if (overlap.rows.length) {
    throw httpError("Перерывы не должны пересекаться", 400);
  }

  return {
    day_of_week: day,
    start_time: start,
    end_time: end,
    title: cleanText(body.title || "Перерыв", { max: 80 }) || "Перерыв"
  };
}

function normalizeAbsencePayload(body = {}) {
  const type = cleanText(body.type || "unavailable", { max: 40 }).toLowerCase();
  if (!ABSENCE_TYPES.has(type)) {
    throw httpError("Некорректный тип отсутствия", 400);
  }

  const startDate = requireIsoDate(body.start_date, "Укажите дату начала отсутствия");
  const endDate = requireIsoDate(body.end_date, "Укажите дату окончания отсутствия");
  if (startDate > endDate) {
    throw httpError("Дата начала не может быть позже даты окончания", 400);
  }

  const diff = Math.round((new Date(`${endDate}T00:00:00Z`) - new Date(`${startDate}T00:00:00Z`)) / 86400000) + 1;
  if (diff > 14) {
    throw httpError("Отсутствие не может быть больше 14 дней", 400);
  }

  return {
    type,
    start_date: startDate,
    end_date: endDate,
    reason: cleanText(body.reason || "", { max: 240 }) || null
  };
}

function normalizeExceptionPayload(body = {}) {
  const date = requireIsoDate(body.date, "Укажите дату исключения");
  const isWorking = Boolean(body.is_working);
  const start = isWorking ? timeOnly(body.start_time, "Укажите начало рабочего дня") : optionalTime(body.start_time);
  const end = isWorking ? timeOnly(body.end_time, "Укажите окончание рабочего дня") : optionalTime(body.end_time);

  if (isWorking && timeToMinutes(start) >= timeToMinutes(end)) {
    throw httpError("Начало рабочего дня должно быть раньше окончания", 400);
  }

  return {
    date,
    start_time: isWorking ? start : null,
    end_time: isWorking ? end : null,
    is_working: isWorking,
    reason: cleanText(body.reason || "", { max: 160 }) || null
  };
}

async function createBreak(doctorId, body, client = pool) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  const payload = await normalizeBreakPayload(id, body, client);
  const result = await client.query(
    `
      INSERT INTO doctor_breaks (doctor_id, day_of_week, start_time, end_time, title)
      VALUES ($1, $2, $3::time, $4::time, $5)
      RETURNING id
    `,
    [id, payload.day_of_week, payload.start_time, payload.end_time, payload.title]
  );
  return result.rows[0];
}

async function updateBreak(doctorId, breakId, body, client = pool) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  const targetId = requirePositiveInt(breakId, "Некорректный перерыв");
  const payload = await normalizeBreakPayload(id, body, client, targetId);
  const result = await client.query(
    `
      UPDATE doctor_breaks
      SET day_of_week = $1,
          start_time = $2::time,
          end_time = $3::time,
          title = $4
      WHERE id = $5
        AND doctor_id = $6
      RETURNING id
    `,
    [payload.day_of_week, payload.start_time, payload.end_time, payload.title, targetId, id]
  );
  if (!result.rows.length) throw httpError("Перерыв не найден", 404);
  return result.rows[0];
}

async function deleteBreak(doctorId, breakId, client = pool) {
  const result = await client.query(
    "DELETE FROM doctor_breaks WHERE id = $1 AND doctor_id = $2 RETURNING id",
    [requirePositiveInt(breakId, "Некорректный перерыв"), requirePositiveInt(doctorId, "Некорректный врач")]
  );
  if (!result.rows.length) throw httpError("Перерыв не найден", 404);
}

async function createAbsence(doctorId, body, actorUserId, client = pool) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  const payload = normalizeAbsencePayload(body);
  const result = await client.query(
    `
      INSERT INTO doctor_absences (doctor_id, type, start_date, end_date, reason, created_by)
      VALUES ($1, $2, $3::date, $4::date, $5, $6)
      RETURNING id
    `,
    [id, payload.type, payload.start_date, payload.end_date, payload.reason, actorUserId || null]
  );
  return result.rows[0];
}

async function updateAbsence(doctorId, absenceId, body, client = pool) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  const targetId = requirePositiveInt(absenceId, "Некорректное отсутствие");
  const payload = normalizeAbsencePayload(body);
  const result = await client.query(
    `
      UPDATE doctor_absences
      SET type = $1,
          start_date = $2::date,
          end_date = $3::date,
          reason = $4,
          updated_at = NOW()
      WHERE id = $5
        AND doctor_id = $6
      RETURNING id
    `,
    [payload.type, payload.start_date, payload.end_date, payload.reason, targetId, id]
  );
  if (!result.rows.length) throw httpError("Отсутствие не найдено", 404);
  return result.rows[0];
}

async function deleteAbsence(doctorId, absenceId, client = pool) {
  const result = await client.query(
    "DELETE FROM doctor_absences WHERE id = $1 AND doctor_id = $2 RETURNING id",
    [requirePositiveInt(absenceId, "Некорректное отсутствие"), requirePositiveInt(doctorId, "Некорректный врач")]
  );
  if (!result.rows.length) throw httpError("Отсутствие не найдено", 404);
}

async function createOrUpdateException(doctorId, body, client = pool) {
  const id = requirePositiveInt(doctorId, "Некорректный врач");
  const payload = normalizeExceptionPayload(body);
  const result = await client.query(
    `
      INSERT INTO doctor_schedule_exceptions (doctor_id, date, start_time, end_time, is_working, reason)
      VALUES ($1, $2::date, $3::time, $4::time, $5, $6)
      ON CONFLICT (doctor_id, date)
      DO UPDATE SET
        start_time = EXCLUDED.start_time,
        end_time = EXCLUDED.end_time,
        is_working = EXCLUDED.is_working,
        reason = EXCLUDED.reason
      RETURNING id
    `,
    [id, payload.date, payload.start_time, payload.end_time, payload.is_working, payload.reason]
  );
  return result.rows[0];
}

async function deleteException(doctorId, exceptionId, client = pool) {
  const result = await client.query(
    "DELETE FROM doctor_schedule_exceptions WHERE id = $1 AND doctor_id = $2 RETURNING id",
    [requirePositiveInt(exceptionId, "Некорректное исключение"), requirePositiveInt(doctorId, "Некорректный врач")]
  );
  if (!result.rows.length) throw httpError("Исключение не найдено", 404);
}

async function futureConflicts(doctorId, client = pool) {
  const result = await client.query(
    `
      SELECT
        a.id,
        a.service_id,
        to_char(a.date, 'YYYY-MM-DD') AS date,
        to_char(a.time, 'HH24:MI') AS time,
        COALESCE(s.duration, 30)::int AS duration,
        COALESCE(s.name, 'Услуга') AS service_name,
        COALESCE(p.name, pu.name, p.email, pu.email, 'Пациент') AS patient_name
      FROM appointments a
      LEFT JOIN services s ON s.id = a.service_id
      LEFT JOIN patients p ON p.id = a.patient_id
      LEFT JOIN users pu ON pu.id = p.user_id
      WHERE a.doctor_id = $1
        AND COALESCE(a.status, 'active') = 'active'
        AND (a.date > CURRENT_DATE OR (a.date = CURRENT_DATE AND a.time >= CURRENT_TIME::time))
      ORDER BY a.date ASC, a.time ASC, a.id ASC
    `,
    [requirePositiveInt(doctorId, "Некорректный врач")]
  );

  const conflicts = [];
  for (const appointment of result.rows) {
    try {
      await assertSlotFitsSchedule({
        doctorId,
        date: appointment.date,
        time: appointment.time,
        duration: appointment.duration,
        appointmentId: appointment.id,
        client
      });
    } catch (err) {
      conflicts.push({
        ...appointment,
        reason: err.message || "Конфликт с расписанием"
      });
    }
  }

  return conflicts;
}

async function absenceFutureConflicts(doctorId, startDate, endDate, client = pool) {
  const result = await client.query(
    `
      SELECT
        a.id,
        to_char(a.date, 'YYYY-MM-DD') AS date,
        to_char(a.time, 'HH24:MI') AS time,
        COALESCE(s.name, 'Услуга') AS service_name,
        COALESCE(p.name, pu.name, p.email, pu.email, 'Пациент') AS patient_name
      FROM appointments a
      LEFT JOIN services s ON s.id = a.service_id
      LEFT JOIN patients p ON p.id = a.patient_id
      LEFT JOIN users pu ON pu.id = p.user_id
      WHERE a.doctor_id = $1
        AND COALESCE(a.status, 'active') = 'active'
        AND a.date BETWEEN $2::date AND $3::date
        AND (a.date > CURRENT_DATE OR (a.date = CURRENT_DATE AND a.time >= CURRENT_TIME::time))
      ORDER BY a.date ASC, a.time ASC, a.id ASC
    `,
    [requirePositiveInt(doctorId, "Некорректный врач"), startDate, endDate]
  );

  return result.rows;
}

module.exports = {
  ABSENCE_LABELS,
  ABSENCE_TYPES,
  DAY_NAMES,
  absenceFutureConflicts,
  assertAppointmentBookable,
  assertSlotFitsSchedule,
  createAbsence,
  createBreak,
  createOrUpdateException,
  deleteAbsence,
  deleteBreak,
  deleteException,
  futureConflicts,
  getAvailableSlots,
  lockDoctorDaySchedule,
  loadDoctorCore,
  loadDoctorSchedule,
  normalizeAbsencePayload,
  saveDoctorWorkingHours,
  updateAbsence,
  updateBreak
};
