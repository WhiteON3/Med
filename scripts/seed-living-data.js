require("dotenv").config();

const bcrypt = require("bcrypt");
const pool = require("../src/db");

const PATIENT_COUNT = 320;
const APPOINTMENT_COUNT = 360;
const PATIENT_PASSWORD = "123456";

const maleFirstNames = [
  "Александр", "Дмитрий", "Максим", "Иван", "Артем", "Михаил", "Сергей", "Андрей",
  "Алексей", "Никита", "Егор", "Илья", "Кирилл", "Павел", "Роман", "Денис",
  "Антон", "Владимир", "Константин", "Виктор", "Олег", "Леонид", "Георгий", "Матвей",
  "Тимур", "Арсений", "Семен", "Глеб", "Юрий", "Николай", "Валерий", "Руслан",
  "Даниил", "Василий", "Борис", "Федор", "Вячеслав", "Станислав", "Анатолий", "Марк"
];

const femaleFirstNames = [
  "Елена", "Анна", "Мария", "Ольга", "Наталья", "Ирина", "Татьяна", "Светлана",
  "Екатерина", "Юлия", "Анастасия", "Дарья", "Полина", "Ксения", "Виктория", "Алина",
  "Валерия", "София", "Вероника", "Людмила", "Галина", "Надежда", "Любовь", "Марина",
  "Евгения", "Кристина", "Алла", "Яна", "Диана", "Вера", "Лариса", "Инна",
  "Карина", "Милана", "Таисия", "Оксана", "Раиса", "Зоя", "Эмилия", "Лилия"
];

const maleLastNames = [
  "Иванов", "Смирнов", "Кузнецов", "Попов", "Соколов", "Лебедев", "Козлов", "Новиков",
  "Морозов", "Петров", "Волков", "Соловьев", "Васильев", "Зайцев", "Павлов", "Семенов",
  "Голубев", "Виноградов", "Богданов", "Воробьев", "Федоров", "Михайлов", "Беляев", "Тарасов",
  "Белов", "Комаров", "Орлов", "Киселев", "Макаров", "Андреев", "Ковалев", "Ильин",
  "Гусев", "Титов", "Кузьмин", "Кудрявцев", "Баранов", "Куликов", "Алексеев", "Степанов",
  "Яковлев", "Сорокин", "Сергеев", "Романов", "Захаров", "Борисов", "Королев", "Герасимов"
];

const femaleLastNames = [
  "Иванова", "Смирнова", "Кузнецова", "Попова", "Соколова", "Лебедева", "Козлова", "Новикова",
  "Морозова", "Петрова", "Волкова", "Соловьева", "Васильева", "Зайцева", "Павлова", "Семенова",
  "Голубева", "Виноградова", "Богданова", "Воробьева", "Федорова", "Михайлова", "Беляева", "Тарасова",
  "Белова", "Комарова", "Орлова", "Киселева", "Макарова", "Андреева", "Ковалева", "Ильина",
  "Гусева", "Титова", "Кузьмина", "Кудрявцева", "Баранова", "Куликова", "Алексеева", "Степанова",
  "Яковлева", "Сорокина", "Сергеева", "Романова", "Захарова", "Борисова", "Королева", "Герасимова"
];

const translitMap = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
  и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya"
};

const diagnoses = [
  "Профилактическое наблюдение",
  "Артериальная гипертензия",
  "Мигрень",
  "Хронический гастрит",
  "Аллергический ринит",
  "Остеохондроз",
  "Нарушение зрения",
  "Дерматит",
  "Сахарный диабет второго типа",
  "Плановое стоматологическое наблюдение",
  "Восстановление после ОРВИ",
  "Контроль уровня холестерина"
];

const patientNotes = [
  "Аллергий не отмечает",
  "Наблюдается регулярно",
  "Нужен контроль показателей",
  "Рекомендовано повторное посещение",
  "Есть результаты прошлых обследований",
  "Принимает назначенные препараты",
  "Жалобы умеренные",
  "Состояние стабильное"
];

const appointmentComments = [
  "Первичный приём",
  "Повторный приём",
  "Плановый осмотр",
  "Контроль лечения",
  "Консультация"
];

const paymentComments = [
  "Оплата по записи",
  "Оплата услуги",
  "Оплата приёма",
  "Оплата медицинской услуги",
  "Платёж по назначению"
];

function pad(value) {
  return String(value).padStart(2, "0");
}

function formatDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function addDays(date, days) {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

function toWeekday(date, direction = 1) {
  const next = new Date(date.getTime());
  for (let i = 0; i < 3; i += 1) {
    const day = next.getDay();
    if (day !== 0 && day !== 6) return next;
    next.setDate(next.getDate() + direction);
  }
  return next;
}

function dateBetween(start, end, index, total) {
  if (total <= 1) return toWeekday(start);
  const span = end.getTime() - start.getTime();
  const date = new Date(start.getTime() + Math.round((span * index) / (total - 1)));
  const direction = date > end ? -1 : 1;
  const adjusted = toWeekday(date, direction);
  if (adjusted < start) return toWeekday(start, 1);
  if (adjusted > end) return toWeekday(end, -1);
  return adjusted;
}

function translit(value) {
  return String(value || "")
    .toLowerCase()
    .split("")
    .map((char) => translitMap[char] ?? char)
    .join("")
    .replace(/[^a-z]+/g, "");
}

function calcAge(birthDate, today) {
  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDiff = today.getMonth() - birthDate.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
    age -= 1;
  }
  return age;
}

function birthDateFor(index, today) {
  const age = 18 + (index % 53);
  const month = index % 4;
  const day = 1 + ((index * 7) % 28);
  return new Date(today.getFullYear() - age, month, day);
}

function createdAtFor(index, today) {
  const start = new Date(today.getFullYear(), 0, 2, 9, 0, 0);
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 14, 0, 0);
  const span = end.getTime() - start.getTime();
  return new Date(start.getTime() + Math.round((span * index) / Math.max(PATIENT_COUNT - 1, 1)));
}

function makePhone(index) {
  const number = String(9000000000 + 120000 + index * 137).slice(0, 10);
  return `+7 ${number.slice(1, 4)} ${number.slice(4, 7)}-${number.slice(7, 9)}-${number.slice(9, 10)}${index % 10}`;
}

function makeEmail(firstName, lastName, birthYear, index, usedEmails) {
  const first = translit(firstName);
  const last = translit(lastName);
  const domain = index % 2 === 0 ? "gmail.com" : "mail.ru";
  let suffix = birthYear;
  let email = `${first}.${last}${suffix}@${domain}`;
  let attempt = 2;

  while (usedEmails.has(email)) {
    suffix = `${birthYear}${attempt}`;
    email = `${first}.${last}${suffix}@${domain}`;
    attempt += 1;
  }

  usedEmails.add(email);
  return email;
}

function buildPatients(existingEmails, today) {
  const usedEmails = new Set(existingEmails);
  const rows = [];

  for (let index = 0; index < PATIENT_COUNT; index += 1) {
    const isFemale = index % 2 === 1;
    const firstNames = isFemale ? femaleFirstNames : maleFirstNames;
    const lastNames = isFemale ? femaleLastNames : maleLastNames;
    const firstName = firstNames[(index * 7 + Math.floor(index / 9)) % firstNames.length];
    const lastName = lastNames[(index * 11 + Math.floor(index / 5)) % lastNames.length];
    const birthDate = birthDateFor(index, today);
    const age = calcAge(birthDate, today);
    const email = makeEmail(firstName, lastName, birthDate.getFullYear(), index, usedEmails);
    const fullName = `${firstName} ${lastName}`;

    rows.push({
      index,
      firstName,
      lastName,
      fullName,
      email,
      phone: makePhone(index),
      birthDate: formatDate(birthDate),
      age,
      diagnosis: diagnoses[index % diagnoses.length],
      notes: patientNotes[(index * 3) % patientNotes.length],
      createdAt: createdAtFor(index, today)
    });
  }

  return rows;
}

function appointmentPatientIndexes() {
  const indexes = [];

  for (let index = 0; index < 285; index += 1) indexes.push(index);
  for (let index = 285; index < 315; index += 1) indexes.push(index, index);
  for (let index = 315; index < 320; index += 1) indexes.push(index, index, index);

  if (indexes.length !== APPOINTMENT_COUNT) {
    throw new Error(`Некорректное распределение пациентов: ${indexes.length}`);
  }

  return indexes;
}

function buildStatusDatePlans(today) {
  const plans = [];
  const year = today.getFullYear();
  const completedStart = new Date(year, 0, 5);
  const completedEnd = addDays(today, -1);
  const activeStart = new Date(year, today.getMonth(), today.getDate());
  const activeEnd = new Date(year, 11, 28);
  const cancelledStart = new Date(year, 0, 8);
  const cancelledEnd = new Date(year, 11, 29);

  for (let index = 0; index < 144; index += 1) {
    plans.push({
      status: "completed",
      date: formatDate(dateBetween(completedStart, completedEnd, index, 144))
    });
  }

  for (let index = 0; index < 144; index += 1) {
    const date = index < 8
      ? activeStart
      : dateBetween(addDays(activeStart, 1), activeEnd, index - 8, 136);
    plans.push({
      status: "active",
      date: formatDate(date)
    });
  }

  for (let index = 0; index < 72; index += 1) {
    plans.push({
      status: "cancelled",
      date: formatDate(dateBetween(cancelledStart, cancelledEnd, index, 72))
    });
  }

  return plans;
}

function timeSlots() {
  const slots = [];
  for (let hour = 9; hour <= 17; hour += 1) {
    for (const minute of [0, 15, 30, 45]) {
      slots.push(`${pad(hour)}:${pad(minute)}`);
    }
  }
  return slots;
}

function minutesFromTime(time) {
  const [hour, minute] = String(time).split(":").map(Number);
  return hour * 60 + minute;
}

function chooseSlot({
  plan,
  planIndex,
  pairStart,
  pairs,
  existingDoctorBusy,
  newDoctorBusy,
  newPatientBusy,
  patientKey,
  slots,
  todayString,
  currentMinutes
}) {
  for (let attempt = 0; attempt < pairs.length * slots.length * 2; attempt += 1) {
    const pair = pairs[(pairStart + attempt) % pairs.length];
    const time = slots[(planIndex * 7 + attempt * 5) % slots.length];
    if (plan.status === "active" && plan.date === todayString && minutesFromTime(time) <= currentMinutes) {
      continue;
    }

    const doctorKey = `${pair.doctor_id}|${plan.date}|${time}`;
    const patientTimeKey = `${patientKey}|${plan.date}|${time}`;

    if (existingDoctorBusy.has(doctorKey)) continue;
    if (newDoctorBusy.has(doctorKey)) continue;
    if (newPatientBusy.has(patientTimeKey)) continue;

    return { pair, time, doctorKey, patientTimeKey };
  }

  throw new Error(`Не удалось подобрать время для записи ${planIndex + 1}`);
}

function paymentStatusFor(appointment) {
  if (appointment.status === "completed") {
    return appointment.statusOrder < 130 ? "paid" : "pending";
  }

  if (appointment.status === "active") {
    return appointment.statusOrder < 74 ? "paid" : "pending";
  }

  if (appointment.status === "cancelled" && appointment.statusOrder < 52) {
    return "cancelled";
  }

  return null;
}

function paymentDateFor(appointment, today) {
  const date = new Date(`${appointment.date}T${appointment.time}:00`);
  if (appointment.status === "active") {
    const created = addDays(date, -14);
    return created > today ? today : created;
  }

  return date;
}

async function insertUsers(client, patients, passwordHash) {
  const values = [];
  const placeholders = patients.map((patient, index) => {
    const offset = index * 9;
    values.push(
      patient.fullName,
      patient.firstName,
      patient.lastName,
      patient.birthDate,
      patient.email,
      patient.phone,
      passwordHash,
      "patient",
      patient.createdAt
    );
    return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}::date, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9})`;
  });

  const result = await client.query(
    `
      INSERT INTO users (
        name,
        first_name,
        last_name,
        date_of_birth,
        email,
        phone,
        password,
        role,
        created_at
      )
      VALUES ${placeholders.join(", ")}
      RETURNING id, email
    `,
    values
  );

  const idsByEmail = new Map(result.rows.map((row) => [row.email, row.id]));
  return patients.map((patient) => ({
    ...patient,
    userId: idsByEmail.get(patient.email)
  }));
}

async function insertPatients(client, patientsWithUsers, adminId, appointmentCounts) {
  const values = [];
  const placeholders = patientsWithUsers.map((patient, index) => {
    const offset = index * 12;
    values.push(
      patient.userId,
      patient.fullName,
      patient.email,
      patient.phone,
      appointmentCounts.get(patient.index) || 0,
      patient.age,
      patient.diagnosis,
      patient.notes,
      "active",
      adminId,
      patient.createdAt,
      patient.createdAt
    );
    return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9}, $${offset + 10}, $${offset + 11}, $${offset + 12})`;
  });

  const result = await client.query(
    `
      INSERT INTO patients (
        user_id,
        name,
        email,
        phone,
        visits,
        age,
        diagnosis,
        notes,
        status,
        created_by,
        created_at,
        updated_at
      )
      VALUES ${placeholders.join(", ")}
      RETURNING id, user_id
    `,
    values
  );

  const idsByUser = new Map(result.rows.map((row) => [row.user_id, row.id]));
  return patientsWithUsers.map((patient) => ({
    ...patient,
    patientId: idsByUser.get(patient.userId)
  }));
}

async function insertAppointments(client, appointments) {
  const values = [];
  const placeholders = appointments.map((appointment, index) => {
    const offset = index * 9;
    values.push(
      appointment.patient_id,
      appointment.doctor_id,
      appointment.service_id,
      appointment.date,
      appointment.time,
      appointment.status,
      appointment.comment,
      appointment.createdAt,
      appointment.createdAt
    );
    return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}::date, $${offset + 5}::time, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9})`;
  });

  const result = await client.query(
    `
      INSERT INTO appointments (
        patient_id,
        doctor_id,
        service_id,
        date,
        time,
        status,
        comment,
        created_at,
        updated_at
      )
      VALUES ${placeholders.join(", ")}
      RETURNING id
    `,
    values
  );

  return appointments.map((appointment, index) => ({
    ...appointment,
    id: result.rows[index].id
  }));
}

async function insertAppointmentHistory(client, appointments, adminId) {
  const values = [];
  const placeholders = appointments.map((appointment, index) => {
    const offset = index * 7;
    values.push(
      appointment.id,
      "created",
      null,
      appointment.status,
      adminId,
      appointment.createdAt,
      "Запись создана при наполнении расписания"
    );
    return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7})`;
  });

  await client.query(
    `
      INSERT INTO appointment_history (
        appointment_id,
        action,
        old_status,
        new_status,
        changed_by_user_id,
        changed_at,
        comment
      )
      VALUES ${placeholders.join(", ")}
    `,
    values
  );
}

async function insertPayments(client, appointments) {
  const paymentRows = appointments
    .map((appointment) => ({
      appointment,
      status: paymentStatusFor(appointment)
    }))
    .filter((row) => row.status);

  const values = [];
  const placeholders = paymentRows.map((row, index) => {
    const appointment = row.appointment;
    const offset = index * 15;
    const paymentDate = paymentDateFor(appointment, new Date());
    const method = row.status === "paid"
      ? (index % 3 === 0 ? "card" : "cash")
      : "online";
    const paidAt = row.status === "paid" ? paymentDate : null;
    values.push(
      appointment.patient_id,
      appointment.id,
      appointment.service_id,
      appointment.patient_name,
      appointment.service_name,
      appointment.price,
      appointment.currency || "RUB",
      method,
      method,
      row.status,
      paidAt,
      paymentDate,
      paymentComments[index % paymentComments.length],
      paymentDate,
      paymentDate
    );
    return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9}, $${offset + 10}, $${offset + 11}, $${offset + 12}, $${offset + 13}, $${offset + 14}, $${offset + 15})`;
  });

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
        payment_date,
        comment,
        created_at,
        updated_at
      )
      VALUES ${placeholders.join(", ")}
      RETURNING id, status
    `,
    values
  );

  return paymentRows.map((row, index) => ({
    id: result.rows[index].id,
    status: result.rows[index].status,
    createdAt: paymentDateFor(row.appointment, new Date())
  }));
}

async function insertPaymentHistory(client, payments, adminId) {
  const values = [];
  const placeholders = payments.map((payment, index) => {
    const offset = index * 6;
    values.push(
      payment.id,
      null,
      payment.status,
      adminId,
      payment.createdAt,
      "Платёж создан по записи"
    );
    return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6})`;
  });

  await client.query(
    `
      INSERT INTO payment_history (
        payment_id,
        old_status,
        new_status,
        changed_by_user_id,
        changed_at,
        comment
      )
      VALUES ${placeholders.join(", ")}
    `,
    values
  );
}

async function verifyBeforeInsert(client) {
  const tables = await client.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('users', 'patients', 'doctors', 'services', 'doctor_services', 'appointments', 'payments')
  `);

  if (tables.rows.length < 7) {
    throw new Error("Не все таблицы найдены. Сначала запустите сервер для создания схемы.");
  }
}

async function main() {
  const client = await pool.connect();
  const nowResult = await client.query("SELECT CURRENT_DATE::text AS today, to_char(NOW(), 'HH24:MI') AS current_time");
  const todayString = nowResult.rows[0].today;
  const today = new Date(`${todayString}T00:00:00`);
  const currentMinutes = minutesFromTime(nowResult.rows[0].current_time);

  try {
    await client.query("BEGIN");
    await verifyBeforeInsert(client);

    const emailRows = await client.query("SELECT LOWER(email) AS email FROM users WHERE email IS NOT NULL");
    const adminRows = await client.query("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1");
    const pairsResult = await client.query(`
      SELECT
        d.id AS doctor_id,
        d.name AS doctor_name,
        s.id AS service_id,
        s.name AS service_name,
        s.price::numeric(12, 2) AS price,
        COALESCE(s.currency, 'RUB') AS currency
      FROM doctor_services ds
      JOIN doctors d ON d.id = ds.doctor_id
      JOIN services s ON s.id = ds.service_id
      WHERE COALESCE(d.status, 'active') = 'active'
        AND COALESCE(d.is_active, true) = true
        AND COALESCE(d.availability_status, 'active') = 'active'
        AND COALESCE(s.status, 'active') = 'active'
      ORDER BY d.id, s.id
    `);

    if (!pairsResult.rows.length) {
      throw new Error("Нет активных связок врач-услуга для создания записей.");
    }

    const busyResult = await client.query(`
      SELECT
        doctor_id,
        to_char(date, 'YYYY-MM-DD') AS date,
        to_char(time, 'HH24:MI') AS time
      FROM appointments
      WHERE doctor_id IS NOT NULL
    `);

    const existingDoctorBusy = new Set(
      busyResult.rows.map((row) => `${row.doctor_id}|${row.date}|${row.time}`)
    );

    const patients = buildPatients(emailRows.rows.map((row) => row.email), today);
    const passwordHash = await bcrypt.hash(PATIENT_PASSWORD, 10);
    const patientIndexes = appointmentPatientIndexes();
    const appointmentCounts = patientIndexes.reduce((acc, index) => {
      acc.set(index, (acc.get(index) || 0) + 1);
      return acc;
    }, new Map());

    const patientsWithUsers = await insertUsers(client, patients, passwordHash);
    const patientRows = await insertPatients(
      client,
      patientsWithUsers,
      adminRows.rows[0]?.id || null,
      appointmentCounts
    );

    const plans = buildStatusDatePlans(today);
    const slots = timeSlots();
    const newDoctorBusy = new Set();
    const newPatientBusy = new Set();
    const statusOrder = { completed: 0, active: 0, cancelled: 0 };
    const appointments = [];

    for (let index = 0; index < plans.length; index += 1) {
      const patient = patientRows[patientIndexes[index]];
      const plan = plans[index];
      const pairStart = (index * 13 + patient.index * 5) % pairsResult.rows.length;
      const slot = chooseSlot({
        plan,
        planIndex: index,
        pairStart,
        pairs: pairsResult.rows,
        existingDoctorBusy,
        newDoctorBusy,
        newPatientBusy,
        patientKey: patient.patientId,
        slots,
        todayString,
        currentMinutes
      });

      newDoctorBusy.add(slot.doctorKey);
      newPatientBusy.add(slot.patientTimeKey);

      const appointmentDate = new Date(`${plan.date}T${slot.time}:00`);
      const createdAt = addDays(appointmentDate, plan.status === "active" ? -10 : -21);

      appointments.push({
        patient_id: patient.patientId,
        patient_name: patient.fullName,
        doctor_id: slot.pair.doctor_id,
        service_id: slot.pair.service_id,
        service_name: slot.pair.service_name,
        price: slot.pair.price,
        currency: slot.pair.currency,
        date: plan.date,
        time: slot.time,
        status: plan.status,
        statusOrder: statusOrder[plan.status],
        comment: appointmentComments[index % appointmentComments.length],
        createdAt
      });

      statusOrder[plan.status] += 1;
    }

    const appointmentsWithIds = await insertAppointments(client, appointments);
    await insertAppointmentHistory(client, appointmentsWithIds, adminRows.rows[0]?.id || null);
    const payments = await insertPayments(client, appointmentsWithIds);
    await insertPaymentHistory(client, payments, adminRows.rows[0]?.id || null);

    const validation = await client.query(
      `
        WITH new_users AS (
          SELECT id, email, role
          FROM users
          WHERE id = ANY($1::int[])
        ),
        new_patients AS (
          SELECT id, user_id
          FROM patients
          WHERE id = ANY($2::int[])
        ),
        new_appointments AS (
          SELECT id, patient_id, doctor_id, service_id, date, time, status
          FROM appointments
          WHERE id = ANY($3::int[])
        ),
        new_payments AS (
          SELECT id, appointment_id, service_id, amount, status
          FROM payments
          WHERE id = ANY($4::int[])
        )
        SELECT
          (SELECT COUNT(*)::int FROM new_users) AS users_count,
          (SELECT COUNT(*)::int FROM new_users WHERE role = 'patient') AS patient_roles,
          (SELECT COUNT(*)::int FROM new_patients) AS patients_count,
          (SELECT COUNT(*)::int FROM new_patients p JOIN new_users u ON u.id = p.user_id) AS linked_patients,
          (SELECT COUNT(*)::int FROM new_appointments) AS appointments_count,
          (SELECT COUNT(*)::int FROM new_payments) AS payments_count,
          (
            SELECT COUNT(*)::int
            FROM new_payments p
            JOIN appointments a ON a.id = p.appointment_id
            JOIN services s ON s.id = p.service_id
            WHERE p.amount = s.price
              AND p.service_id = a.service_id
          ) AS valid_payments,
          (
            SELECT COUNT(*)::int
            FROM new_users
            WHERE email !~ '^[^@]+@(gmail[.]com|mail[.]ru)$'
          ) AS invalid_email_domains
      `,
      [
        patientsWithUsers.map((patient) => patient.userId),
        patientRows.map((patient) => patient.patientId),
        appointmentsWithIds.map((appointment) => appointment.id),
        payments.map((payment) => payment.id)
      ]
    );

    await client.query("COMMIT");

    const firstPatient = patientRows[0];
    console.log(JSON.stringify({
      inserted: {
        users: patientsWithUsers.length,
        patients: patientRows.length,
        appointments: appointmentsWithIds.length,
        payments: payments.length
      },
      validation: validation.rows[0],
      samplePatient: {
        email: firstPatient.email,
        password: PATIENT_PASSWORD
      }
    }, null, 2));
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
