const express = require("express");
const router = express.Router();
const pool = require("../db");
const { authMiddleware, checkRole } = require("../middleware/auth");
const { validateAppointment } = require("../utils/appointmentValidation");
const {
  doctorAvailableWhere,
  refreshExpiredDoctorAvailability
} = require("../utils/doctorAvailability");
const {
  cancelPendingPaymentsForAppointment,
  createPaymentForAppointment,
  getPaymentById,
  getPaymentHistory,
  payPatientPayment
} = require("../utils/payments");
const { recordAppointmentHistory } = require("../utils/appointmentHistory");
const { recordAuditLog } = require("../utils/auditLog");
const { decryptFields } = require("../utils/encryption");
const {
  notifyAppointmentCancelled,
  notifyAppointmentCreated,
  notifyPaymentCreatedForAdmins,
  notifyPaymentPaidForAdmins
} = require("../utils/notifications");
const {
  httpError,
  isIsoDate,
  limitOffset,
  requireEmail,
  requirePhone,
  requirePositiveInt,
  searchLike,
  toPositiveInt,
  sendSafeError
} = require("../utils/security");

router.use(authMiddleware, checkRole("patient"));

async function getCurrentPatient(userId, client = pool) {
  const result = await client.query(
    `
      SELECT
        p.id,
        p.user_id,
        COALESCE(
          NULLIF(TRIM(CONCAT_WS(' ', NULLIF(u.first_name, ''), NULLIF(u.last_name, ''))), ''),
          NULLIF(p.name, ''),
          u.name
        ) AS name,
        COALESCE(NULLIF(u.first_name, ''), split_part(TRIM(COALESCE(u.name, p.name, '')), ' ', 1)) AS first_name,
        COALESCE(NULLIF(u.last_name, ''), NULLIF(TRIM(regexp_replace(TRIM(COALESCE(u.name, p.name, '')), '^\\S+\\s*', '')), '')) AS last_name,
        to_char(u.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
        COALESCE(NULLIF(p.email, ''), u.email) AS email,
        COALESCE(NULLIF(p.phone, ''), u.phone) AS phone,
        COALESCE(p.age, DATE_PART('year', AGE(u.date_of_birth))::int) AS age,
        COALESCE(NULLIF(p.diagnosis, ''), 'Нет') AS diagnosis,
        COALESCE(p.notes, '') AS notes,
        COALESCE(p.visits, 0) AS visits,
        COALESCE(p.status, 'active') AS status,
        u.role,
        to_char(COALESCE(p.created_at, u.created_at), 'YYYY-MM-DD') AS created_at
      FROM patients p
      JOIN users u ON u.id = p.user_id
      WHERE p.user_id = $1
      LIMIT 1
    `,
    [userId]
  );

  return decryptFields(result.rows[0] || null, ["diagnosis", "notes"]);
}

function appointmentQuery(whereSql = "", orderSql = "ORDER BY a.date ASC, a.time ASC, a.id ASC") {
  return `
    SELECT
      a.id,
      a.patient_id,
      a.doctor_id,
      a.service_id,
      to_char(a.date, 'YYYY-MM-DD') AS date,
      to_char(a.time, 'HH24:MI') AS time,
      COALESCE(d.name, 'Врач') AS doctor_name,
      COALESCE(d.specialization, '') AS specialization,
      COALESCE(s.name, 'Услуга') AS service_name,
      COALESCE(a.status, 'active') AS status,
      COALESCE(a.comment, '') AS comment
    FROM appointments a
    LEFT JOIN doctors d ON d.id = a.doctor_id
    LEFT JOIN services s ON s.id = a.service_id
    ${whereSql}
    ${orderSql}
  `;
}

function publicPayment(payment) {
  if (!payment) return null;

  return {
    id: payment.id,
    appointment_id: payment.appointment_id,
    service_id: payment.service_id,
    amount: Number(payment.amount || 0),
    currency: payment.currency || "RUB",
    status: payment.status || "pending",
    payment_method: payment.payment_method || payment.method || "online",
    method: payment.payment_method || payment.method || "online",
    paid_at: payment.paid_at || null,
    payment_date: payment.payment_date || String(payment.created_at || "").slice(0, 10),
    created_at: payment.created_at || null,
    appointment_date: payment.appointment_date || null,
    appointment_time: payment.appointment_time || null,
    service_name: payment.service_name || "Услуга",
    doctor_name: payment.doctor_name || ""
  };
}

function cleanText(value) {
  return String(value || "").trim();
}

function normalizeText(value) {
  return cleanText(value)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]+/g, " ")
    .trim();
}

function patientServiceFallbacks(service) {
  const text = normalizeText(`${service.name || ""} ${service.category || ""}`);

  if (/стомат|зуб|кариес/.test(text)) {
    return {
      description: "Стоматологическая услуга для профилактики, диагностики или лечения заболеваний зубов и дёсен.",
      requirements: "Требуется при боли, налёте, чувствительности, воспалении дёсен или плановой профилактике.",
      suitable_for: "Подходит пациентам, которым нужен осмотр стоматолога и понятный план лечения или ухода.",
      process_description: "Врач проводит осмотр, выполняет процедуру, контролирует комфорт пациента и даёт рекомендации.",
      preparation: "Специальная подготовка не требуется; перед визитом достаточно обычной гигиены полости рта."
    };
  }

  if (/анализ|тест|кров|моч|сахар|гормон/.test(text)) {
    return {
      description: "Лабораторное исследование для оценки показателей здоровья и уточнения медицинских рекомендаций.",
      requirements: "Требуется для диагностики, профилактического контроля или оценки эффективности лечения.",
      suitable_for: "Подходит пациентам по назначению врача или для плановой проверки состояния здоровья.",
      process_description: "Специалист оформляет исследование, берёт биоматериал и передаёт его в лабораторию.",
      preparation: /кров|сахар|биохим|гормон/.test(text)
        ? "Кровь обычно сдают утром натощак; за сутки избегайте алкоголя и чрезмерной нагрузки."
        : "Следуйте стандартным правилам сбора биоматериала и уточните детали перед визитом."
    };
  }

  if (/узи|мрт|кт|экг|флюор|диагност/.test(text)) {
    return {
      description: "Диагностическое исследование для уточнения состояния органов и выбора дальнейшей тактики лечения.",
      requirements: "Требуется при жалобах, профилактическом осмотре, контроле лечения или направлении врача.",
      suitable_for: "Подходит пациентам, которым нужна безопасная и понятная диагностика по медицинским показаниям.",
      process_description: "Специалист проводит исследование, фиксирует результат и оформляет заключение для врача.",
      preparation: /брюш/.test(text)
        ? "За 6-8 часов до исследования брюшной полости желательно не есть; воду можно пить небольшими порциями."
        : "Специальная подготовка обычно не требуется, если врач не дал дополнительных рекомендаций."
    };
  }

  if (/массаж|капельниц|вакцинац|физиотерап|шв|процедур/.test(text)) {
    return {
      description: "Медицинская процедура для поддержки лечения, восстановления и улучшения самочувствия пациента.",
      requirements: "Требуется при назначении врача, профилактике осложнений, восстановлении или контроле состояния.",
      suitable_for: "Подходит пациентам без противопоказаний после оценки специалиста.",
      process_description: "Специалист уточняет самочувствие, выполняет процедуру и объясняет дальнейшие рекомендации.",
      preparation: "Возьмите медицинские документы и сообщите врачу о лекарствах, аллергиях и хронических заболеваниях."
    };
  }

  return {
    description: "Консультация специалиста для оценки состояния здоровья, жалоб и общего самочувствия.",
    requirements: "Требуется при симптомах, профилактическом осмотре, контроле лечения или необходимости рекомендаций.",
    suitable_for: "Подходит взрослым пациентам при общих жалобах или плановом обращении к врачу.",
    process_description: "Врач задаёт вопросы, проводит осмотр, оценивает данные и даёт рекомендации по дальнейшим действиям.",
    preparation: "Специальная подготовка не требуется; возьмите результаты прошлых обследований, если они есть."
  };
}

function filled(value, fallback) {
  const text = cleanText(value);
  return text || fallback;
}

function sendRouteError(res, err, fallback = "Ошибка сервера") {
  return sendSafeError(res, err, "Ошибка сервера", fallback);
}

function optionalId(value, label) {
  if (value === undefined || value === null || value === "" || value === "all") return null;
  const id = toPositiveInt(value);
  if (!id) throw httpError(label, 400);
  return id;
}

router.get("/profile", async (req, res) => {
  try {
    const patient = await getCurrentPatient(req.user.id);

    if (!patient) {
      return res.status(404).json({ error: "Профиль пациента не найден" });
    }

    res.json(patient);
  } catch (err) {
    sendRouteError(res, err, "PATIENT PROFILE ERROR:");
  }
});

router.put("/profile", async (req, res) => {
  const client = await pool.connect();

  try {
    const email = req.body.email ? requireEmail(req.body.email) : null;
    const phone = requirePhone(req.body.phone);

    await client.query("BEGIN");

    const patientResult = await client.query(
      "SELECT id FROM patients WHERE user_id = $1 LIMIT 1",
      [req.user.id]
    );

    if (!patientResult.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Профиль пациента не найден" });
    }

    if (email) {
      const duplicate = await client.query(
        "SELECT id FROM users WHERE email = $1 AND id <> $2 LIMIT 1",
        [email, req.user.id]
      );

      if (duplicate.rows.length) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Пользователь с таким email уже существует" });
      }
    }

    await client.query(
      "UPDATE users SET email = COALESCE($1, email), phone = COALESCE($2, phone) WHERE id = $3",
      [email, phone, req.user.id]
    );

    await client.query(
      `
        UPDATE patients
        SET email = COALESCE($1, email),
            phone = COALESCE($2, phone),
            updated_at = NOW()
        WHERE user_id = $3
      `,
      [email, phone, req.user.id]
    );

    await recordAuditLog(client, req, {
      action: "patient.profile_updated",
      entityType: "patient",
      entityId: patientResult.rows[0].id,
      details: { email }
    });

    await client.query("COMMIT");

    const profile = await getCurrentPatient(req.user.id);
    res.json(profile);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "PATIENT PROFILE UPDATE ERROR:");
  } finally {
    client.release();
  }
});

router.get("/appointments", async (req, res) => {
  try {
    const patient = await getCurrentPatient(req.user.id);

    if (!patient) {
      return res.json([]);
    }

    const params = [patient.id];
    const where = ["a.patient_id = $1"];
    const status = cleanText(req.query.status || "").toLowerCase();

    if (status && status !== "all") {
      if (!["active", "completed", "cancelled"].includes(status)) throw httpError("Некорректный статус записи", 400);
      params.push(status);
      where.push(`COALESCE(a.status, 'active') = $${params.length}`);
    }

    const doctorId = optionalId(req.query.doctor_id, "Некорректный врач");
    if (doctorId) {
      params.push(doctorId);
      where.push(`a.doctor_id = $${params.length}`);
    }

    const serviceId = optionalId(req.query.service_id, "Некорректная услуга");
    if (serviceId) {
      params.push(serviceId);
      where.push(`a.service_id = $${params.length}`);
    }

    if (req.query.date_from) {
      if (!isIsoDate(req.query.date_from)) throw httpError("Некорректная дата начала", 400);
      params.push(cleanText(req.query.date_from));
      where.push(`a.date >= $${params.length}::date`);
    }

    if (req.query.date_to) {
      if (!isIsoDate(req.query.date_to)) throw httpError("Некорректная дата окончания", 400);
      params.push(cleanText(req.query.date_to));
      where.push(`a.date <= $${params.length}::date`);
    }

    const q = searchLike(req.query.search || req.query.q, 80);
    if (q) {
      params.push(q);
      where.push(`(
        COALESCE(d.name, '') ILIKE $${params.length}
        OR COALESCE(d.specialization, '') ILIKE $${params.length}
        OR COALESCE(s.name, '') ILIKE $${params.length}
        OR COALESCE(a.comment, '') ILIKE $${params.length}
        OR CAST(a.id AS TEXT) ILIKE $${params.length}
      )`);
    }

    const { limit, offset } = limitOffset(req.query, { defaultLimit: 200, maxLimit: 500 });
    params.push(limit);
    const limitIndex = params.length;
    params.push(offset);
    const offsetIndex = params.length;

    const result = await pool.query(
      appointmentQuery(
        `WHERE ${where.join(" AND ")}`,
        `ORDER BY a.date ASC, a.time ASC, a.id ASC LIMIT $${limitIndex} OFFSET $${offsetIndex}`
      ),
      params
    );

    res.json(result.rows);
  } catch (err) {
    sendRouteError(res, err, "PATIENT APPOINTMENTS ERROR:");
  }
});

router.post("/appointments", async (req, res) => {
  const client = await pool.connect();

  try {
    const patient = await getCurrentPatient(req.user.id, client);

    if (!patient) {
      return res.status(404).json({ error: "Профиль пациента не найден" });
    }

    await client.query("BEGIN");

    const appointment = await validateAppointment({
      ...req.body,
      patient_id: patient.id,
      status: "active"
    }, { client });

    const created = await client.query(
      `
        INSERT INTO appointments (
          patient_id,
          doctor_id,
          service_id,
          date,
          time,
          comment,
          status
        )
        VALUES ($1, $2, $3, $4::date, $5::time, $6, 'active')
        RETURNING id
      `,
      [
        patient.id,
        appointment.doctor_id,
        appointment.service_id,
        appointment.date,
        appointment.time,
        appointment.comment
      ]
    );

    const payment = await createPaymentForAppointment(client, created.rows[0].id, {
      status: "pending",
      payment_method: "online",
      actorUserId: req.user.id,
      comment: "Платёж создан после записи пациента"
    });
    await recordAppointmentHistory(client, created.rows[0].id, {
      action: "created",
      newStatus: "active",
      actorUserId: req.user.id,
      comment: "Пациент создал запись"
    });
    await recordAuditLog(client, req, {
      action: "appointment.created",
      entityType: "appointment",
      entityId: created.rows[0].id,
      details: {
        patient_id: patient.id,
        doctor_id: appointment.doctor_id,
        service_id: appointment.service_id
      }
    });
    await notifyAppointmentCreated(client, created.rows[0].id);
    if (payment?.id) {
      await notifyPaymentCreatedForAdmins(client, payment.id);
    }

    const result = await client.query(
      appointmentQuery("WHERE a.id = $1 AND a.patient_id = $2"),
      [created.rows[0].id, patient.id]
    );

    await client.query("COMMIT");
    res.status(201).json(result.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "PATIENT APPOINTMENT CREATE ERROR:");
  } finally {
    client.release();
  }
});

router.put("/appointments/:id/cancel", async (req, res) => {
  const client = await pool.connect();

  try {
    const patient = await getCurrentPatient(req.user.id, client);

    if (!patient) {
      return res.status(404).json({ error: "Профиль пациента не найден" });
    }

    await client.query("BEGIN");
    const appointmentId = requirePositiveInt(req.params.id, "Некорректная запись");

    const result = await client.query(
      `
        UPDATE appointments
        SET status = 'cancelled',
            updated_at = NOW()
        WHERE id = $1
        AND patient_id = $2
          AND COALESCE(status, 'active') = 'active'
        RETURNING id
      `,
      [appointmentId, patient.id]
    );

    if (!result.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Активная запись не найдена" });
    }

    await cancelPendingPaymentsForAppointment(
      client,
      appointmentId,
      req.user.id,
      "Пациент отменил запись"
    );
    await recordAppointmentHistory(client, appointmentId, {
      action: "cancelled",
      oldStatus: "active",
      newStatus: "cancelled",
      actorUserId: req.user.id,
      comment: "Пациент отменил запись"
    });
    await recordAuditLog(client, req, {
      action: "appointment.cancelled",
      entityType: "appointment",
      entityId: appointmentId,
      details: { patient_id: patient.id }
    });
    await notifyAppointmentCancelled(client, appointmentId);

    const rows = await client.query(
      appointmentQuery("WHERE a.id = $1 AND a.patient_id = $2"),
      [appointmentId, patient.id]
    );

    await client.query("COMMIT");
    res.json(rows.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "PATIENT APPOINTMENT CANCEL ERROR:");
  } finally {
    client.release();
  }
});

router.get("/payments", async (req, res) => {
  try {
    const patient = await getCurrentPatient(req.user.id);

    if (!patient) {
      return res.json([]);
    }

    const params = [patient.id];
    const where = ["pay.patient_id = $1"];
    const status = cleanText(req.query.status || "").toLowerCase();
    const method = cleanText(req.query.payment_method || req.query.method || "").toLowerCase();

    if (status && status !== "all") {
      if (!["paid", "pending", "cancelled", "failed", "refunded"].includes(status)) throw httpError("Некорректный статус платежа", 400);
      params.push(status);
      where.push(`COALESCE(pay.status, 'pending') = $${params.length}`);
    }

    if (method && method !== "all") {
      if (!["cash", "card", "online", "balance"].includes(method)) throw httpError("Некорректный способ оплаты", 400);
      params.push(method);
      where.push(`COALESCE(pay.payment_method, pay.method, 'online') = $${params.length}`);
    }

    const serviceId = optionalId(req.query.service_id, "Некорректная услуга");
    if (serviceId) {
      params.push(serviceId);
      where.push(`COALESCE(pay.service_id, a.service_id) = $${params.length}`);
    }

    if (req.query.date_from) {
      if (!isIsoDate(req.query.date_from)) throw httpError("Некорректная дата начала", 400);
      params.push(cleanText(req.query.date_from));
      where.push(`pay.created_at::date >= $${params.length}::date`);
    }

    if (req.query.date_to) {
      if (!isIsoDate(req.query.date_to)) throw httpError("Некорректная дата окончания", 400);
      params.push(cleanText(req.query.date_to));
      where.push(`pay.created_at::date <= $${params.length}::date`);
    }

    const minAmount = req.query.min_amount === undefined || req.query.min_amount === "" ? null : Number(req.query.min_amount);
    if (minAmount !== null) {
      if (!Number.isFinite(minAmount) || minAmount < 0) throw httpError("Некорректная минимальная сумма", 400);
      params.push(minAmount);
      where.push(`pay.amount >= $${params.length}`);
    }

    const maxAmount = req.query.max_amount === undefined || req.query.max_amount === "" ? null : Number(req.query.max_amount);
    if (maxAmount !== null) {
      if (!Number.isFinite(maxAmount) || maxAmount < 0) throw httpError("Некорректная максимальная сумма", 400);
      params.push(maxAmount);
      where.push(`pay.amount <= $${params.length}`);
    }

    if (minAmount !== null && maxAmount !== null && minAmount > maxAmount) {
      throw httpError("Минимальная сумма больше максимальной", 400);
    }

    const q = searchLike(req.query.search || req.query.q, 80);
    if (q) {
      params.push(q);
      where.push(`(
        COALESCE(pay.service_name, s.name, '') ILIKE $${params.length}
        OR COALESCE(d.name, '') ILIKE $${params.length}
        OR CAST(pay.id AS TEXT) ILIKE $${params.length}
        OR CAST(pay.appointment_id AS TEXT) ILIKE $${params.length}
      )`);
    }

    const { limit, offset } = limitOffset(req.query, { defaultLimit: 200, maxLimit: 500 });
    params.push(limit);
    const limitIndex = params.length;
    params.push(offset);
    const offsetIndex = params.length;

    const result = await pool.query(
      `
        SELECT
          pay.id,
          pay.appointment_id,
          COALESCE(pay.service_id, a.service_id) AS service_id,
          pay.amount::float AS amount,
          COALESCE(pay.currency, s.currency, 'RUB') AS currency,
          COALESCE(pay.status, 'pending') AS status,
          COALESCE(pay.payment_method, pay.method, 'online') AS payment_method,
          COALESCE(pay.payment_method, pay.method, 'online') AS method,
          to_char(pay.paid_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS paid_at,
          to_char(pay.created_at, 'YYYY-MM-DD') AS payment_date,
          to_char(a.date, 'YYYY-MM-DD') AS appointment_date,
          to_char(a.time, 'HH24:MI') AS appointment_time,
          COALESCE(pay.service_name, s.name, 'Услуга') AS service_name,
          COALESCE(d.name, '') AS doctor_name
        FROM payments pay
        LEFT JOIN appointments a ON a.id = pay.appointment_id
        LEFT JOIN services s ON s.id = COALESCE(pay.service_id, a.service_id)
        LEFT JOIN doctors d ON d.id = a.doctor_id
        WHERE ${where.join(" AND ")}
        ORDER BY pay.created_at DESC, pay.id DESC
        LIMIT $${limitIndex} OFFSET $${offsetIndex}
      `,
      params
    );

    res.json(result.rows);
  } catch (err) {
    sendRouteError(res, err, "PATIENT PAYMENTS ERROR:");
  }
});

router.get("/payments/:id/history", async (req, res) => {
  try {
    const patient = await getCurrentPatient(req.user.id);
    if (!patient) return res.status(404).json({ error: "Профиль пациента не найден" });

    const paymentId = requirePositiveInt(req.params.id, "Некорректный платёж");
    const payment = await getPaymentById(paymentId);
    if (!payment) return res.status(404).json({ error: "Платёж не найден" });
    if (Number(payment.patient_id) !== Number(patient.id)) {
      return res.status(403).json({ error: "Недостаточно прав" });
    }

    const history = await getPaymentHistory(paymentId);
    res.json(history.map((item) => ({
      id: item.id,
      old_status: item.old_status,
      new_status: item.new_status,
      changed_at: item.changed_at,
      comment: item.comment
    })));
  } catch (err) {
    sendRouteError(res, err, "PATIENT PAYMENT HISTORY ERROR:");
  }
});

router.post("/payments/:id/pay", async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const paymentId = requirePositiveInt(req.params.id, "Некорректный платёж");
    const payment = await payPatientPayment(paymentId, req.user.id, client);
    await recordAuditLog(client, req, {
      action: "PAYMENT_PAID",
      entityType: "payment",
      entityId: payment.id,
      details: {
        patient_id: payment.patient_id,
        amount: payment.amount,
        currency: payment.currency
      }
    });
    await notifyPaymentPaidForAdmins(client, payment.id);
    await client.query("COMMIT");
    res.json(publicPayment(payment));
  } catch (err) {
    await client.query("ROLLBACK");
    await recordAuditLog(pool, req, {
      action: err.status === 403 || err.status === 404 ? "PAYMENT_ACCESS_DENIED" : "PAYMENT_INVALID_OPERATION",
      entityType: "payment",
      entityId: toPositiveInt(req.params.id) || null,
      success: false,
      details: {
        reason: err.publicMessage || err.message,
        requested_entity_type: "payment",
        requested_entity_id: toPositiveInt(req.params.id) || null
      }
    });
    sendRouteError(res, err, "PATIENT PAYMENT PAY ERROR:");
  } finally {
    client.release();
  }
});

router.get("/services", async (req, res) => {
  try {
    await refreshExpiredDoctorAvailability();
    const params = [];
    const where = ["COALESCE(s.status, 'active') = 'active'"];
    const search = searchLike(req.query.search || req.query.q, 80);

    if (search) {
      params.push(search);
      where.push(`(
        s.name ILIKE $${params.length}
        OR COALESCE(s.category, '') ILIKE $${params.length}
        OR COALESCE(s.description, '') ILIKE $${params.length}
        OR COALESCE(s.requirements, '') ILIKE $${params.length}
        OR COALESCE(s.preparation, '') ILIKE $${params.length}
        OR COALESCE(s.suitable_for, '') ILIKE $${params.length}
        OR COALESCE(s.process_description, s.process, '') ILIKE $${params.length}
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
      )`);
    }

    const result = await pool.query(
      `
        SELECT
          s.id,
          s.name,
          s.category,
          s.description,
          s.requirements,
          s.preparation,
          s.suitable_for,
          COALESCE(s.process_description, s.process) AS process_description,
          s.price::float AS price,
          COALESCE(s.currency, 'RUB') AS currency,
          COALESCE(s.duration, 30)::int AS duration,
          COALESCE(s.status, 'active') AS status,
          COALESCE(
            json_agg(
              json_build_object(
                'id', d.id,
                'name', d.name,
                'specialization', COALESCE(d.specialization, '')
              )
              ORDER BY d.name
            ) FILTER (WHERE d.id IS NOT NULL),
            '[]'::json
          ) AS doctors
        FROM services s
        LEFT JOIN doctor_services ds ON ds.service_id = s.id
        LEFT JOIN doctors d ON d.id = ds.doctor_id
          AND ${doctorAvailableWhere("d")}
        WHERE ${where.join(" AND ")}
        GROUP BY s.id
        ORDER BY s.category NULLS LAST, s.name ASC
      `,
      params
    );

    res.json(result.rows.map((service) => {
      const fallback = patientServiceFallbacks(service);

      return {
        id: service.id,
        name: filled(service.name, "Медицинская услуга"),
        category: filled(service.category, "Процедуры"),
        price: Number(service.price || 0),
        currency: filled(service.currency, "RUB"),
        duration: Number(service.duration || 30),
        description: filled(service.description, fallback.description),
        requirements: filled(service.requirements, fallback.requirements),
        suitable_for: filled(service.suitable_for, fallback.suitable_for),
        process_description: filled(service.process_description, fallback.process_description),
        preparation: filled(service.preparation, fallback.preparation),
        status: "active",
        doctors: Array.isArray(service.doctors) ? service.doctors : []
      };
    }));
  } catch (err) {
    sendRouteError(res, err, "PATIENT SERVICES ERROR:");
  }
});

router.get("/doctors", async (req, res) => {
  try {
    await refreshExpiredDoctorAvailability();

    const result = await pool.query(
      `
        SELECT DISTINCT d.id, d.name, d.specialization, d.experience
        FROM doctors d
        JOIN doctor_services ds ON ds.doctor_id = d.id
        JOIN services s ON s.id = ds.service_id
        WHERE COALESCE(s.status, 'active') = 'active'
          AND ${doctorAvailableWhere("d")}
        ORDER BY name ASC
      `
    );

    res.json(result.rows);
  } catch (err) {
    sendRouteError(res, err, "PATIENT DOCTORS ERROR:");
  }
});

router.get("/dashboard", async (req, res) => {
  try {
    const patient = await getCurrentPatient(req.user.id);

    if (!patient) {
      return res.status(404).json({ error: "Профиль пациента не найден" });
    }

    const [nearestAppointment, completedVisits, activeAppointments, unpaidPayments] = await Promise.all([
      pool.query(
        appointmentQuery(
          `
            WHERE a.patient_id = $1
              AND (a.date > CURRENT_DATE OR (a.date = CURRENT_DATE AND a.time >= LOCALTIME))
              AND COALESCE(a.status, 'active') = 'active'
          `,
          "ORDER BY a.date ASC, a.time ASC LIMIT 1"
        ),
        [patient.id]
      ),
      pool.query(
        "SELECT COUNT(*)::int AS count FROM appointments WHERE patient_id = $1 AND COALESCE(status, 'active') = 'completed'",
        [patient.id]
      ),
      pool.query(
        "SELECT COUNT(*)::int AS count FROM appointments WHERE patient_id = $1 AND COALESCE(status, 'active') = 'active'",
        [patient.id]
      ),
      pool.query(
        "SELECT COUNT(*)::int AS count FROM payments WHERE patient_id = $1 AND COALESCE(status, 'pending') = 'pending'",
        [patient.id]
      )
    ]);

    res.json({
      profile: {
        name: patient.name
      },
      nearestAppointment: nearestAppointment.rows[0] || null,
      stats: {
        visits: Number(patient.visits || completedVisits.rows[0]?.count || 0),
        activeAppointments: Number(activeAppointments.rows[0]?.count || 0),
        unpaidPayments: Number(unpaidPayments.rows[0]?.count || 0)
      }
    });
  } catch (err) {
    sendRouteError(res, err, "PATIENT DASHBOARD ERROR:");
  }
});

module.exports = router;
