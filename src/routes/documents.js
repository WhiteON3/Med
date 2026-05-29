const express = require("express");
const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");
const pool = require("../db");
const { authMiddleware, checkRole } = require("../middleware/auth");
const { recordAuditLog } = require("../utils/auditLog");
const { decryptFields, decryptRows, encryptFields } = require("../utils/encryption");
const {
  assertInSet,
  cleanText,
  httpError,
  requirePositiveInt,
  sendSafeError,
  toPositiveInt
} = require("../utils/security");

const adminRouter = express.Router();
const patientRouter = express.Router();
const doctorRouter = express.Router();

const DOCUMENT_TYPES = new Set(["patient_extract", "medical_certificate", "doctor_conclusion"]);
const DOCUMENT_STATUSES = new Set(["draft", "issued", "cancelled"]);
const DOCUMENT_ENCRYPTED_FIELDS = ["content", "diagnosis", "recommendations"];
const RECORD_ENCRYPTED_FIELDS = ["record_complaints", "record_prescriptions", "record_notes"];
const MEDICAL_RECORD_FIELDS = ["complaints", "diagnosis", "prescriptions", "recommendations", "notes"];

const TYPE_LABELS = {
  patient_extract: "Выписка пациента",
  medical_certificate: "Медицинская справка",
  doctor_conclusion: "Заключение врача"
};

const STATUS_LABELS = {
  draft: "Черновик",
  issued: "Выдан",
  cancelled: "Отменён"
};

const PDF_FONT_CANDIDATES = [
  "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
  "/Library/Fonts/Arial Unicode.ttf",
  "/System/Library/Fonts/Supplemental/Arial.ttf",
  "/Library/Fonts/Arial.ttf"
];

function sendRouteError(res, err, fallback = "Ошибка сервера") {
  return sendSafeError(res, err, fallback, "DOCUMENTS ERROR:");
}

function hasOwn(source, key) {
  return Object.prototype.hasOwnProperty.call(source || {}, key);
}

function cleanLongText(value, max = 10000) {
  const text = String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();

  return text ? text.slice(0, max) : null;
}

function optionalPositiveInt(value, label) {
  if (value === undefined || value === null || value === "") return null;
  const id = toPositiveInt(value);
  if (!id) throw httpError(label, 400);
  return id;
}

function normalizeDocumentType(value) {
  return assertInSet(value || "doctor_conclusion", DOCUMENT_TYPES, "Некорректный тип документа");
}

function normalizeDocumentStatus(value) {
  return assertInSet(value || "draft", DOCUMENT_STATUSES, "Некорректный статус документа");
}

function typeLabel(type) {
  return TYPE_LABELS[type] || "Медицинский документ";
}

function statusLabel(status) {
  return STATUS_LABELS[status] || "Черновик";
}

function dateRu(value) {
  if (!value) return "—";
  const raw = String(value);
  const date = new Date(raw.includes("T") ? raw : `${raw.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleDateString("ru-RU");
}

function dateTimeRu(value) {
  if (!value) return "—";
  const raw = String(value);
  const date = new Date(raw.includes("T") ? raw : `${raw}T00:00:00`);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function defaultTitle(type) {
  return typeLabel(type);
}

function documentSelect(whereSql = "") {
  return `
    SELECT
      md.id,
      md.patient_id,
      md.doctor_id,
      md.appointment_id,
      md.medical_record_id,
      md.document_type,
      md.title,
      md.content,
      md.diagnosis,
      md.recommendations,
      md.status,
      md.pdf_url,
      md.created_by_user_id,
      to_char(md.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
      to_char(md.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at,
      COALESCE(
        NULLIF(TRIM(CONCAT_WS(' ', NULLIF(pu.first_name, ''), NULLIF(pu.last_name, ''))), ''),
        NULLIF(TRIM(p.name), ''),
        NULLIF(TRIM(pu.name), ''),
        p.email,
        pu.email,
        'Пациент'
      ) AS patient_name,
      COALESCE(NULLIF(p.email, ''), pu.email, '') AS patient_email,
      COALESCE(NULLIF(p.phone, ''), pu.phone, '') AS patient_phone,
      to_char(pu.date_of_birth, 'YYYY-MM-DD') AS patient_date_of_birth,
      COALESCE(p.age, DATE_PART('year', AGE(pu.date_of_birth))::int) AS patient_age,
      COALESCE(
        NULLIF(TRIM(d.name), ''),
        NULLIF(TRIM(du.name), ''),
        d.email,
        du.email,
        'Врач'
      ) AS doctor_name,
      COALESCE(NULLIF(d.email, ''), du.email, '') AS doctor_email,
      COALESCE(d.specialization, '') AS doctor_specialization,
      to_char(a.date, 'YYYY-MM-DD') AS appointment_date,
      to_char(a.time, 'HH24:MI') AS appointment_time,
      COALESCE(a.status, '') AS appointment_status,
      COALESCE(s.name, '') AS service_name,
      mr.complaints AS record_complaints,
      mr.prescriptions AS record_prescriptions,
      mr.notes AS record_notes,
      to_char(mr.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS record_created_at,
      COALESCE(cu.name, cu.email, '') AS created_by_name
    FROM medical_documents md
    JOIN patients p ON p.id = md.patient_id
    LEFT JOIN users pu ON pu.id = p.user_id
    LEFT JOIN doctors d ON d.id = md.doctor_id
    LEFT JOIN users du ON du.id = d.user_id
    LEFT JOIN appointments a ON a.id = md.appointment_id
    LEFT JOIN services s ON s.id = a.service_id
    LEFT JOIN medical_records mr ON mr.id = md.medical_record_id
    LEFT JOIN users cu ON cu.id = md.created_by_user_id
    ${whereSql}
  `;
}

function publicDocument(row) {
  if (!row) return null;
  const decrypted = decryptFields(
    decryptFields(row, DOCUMENT_ENCRYPTED_FIELDS),
    RECORD_ENCRYPTED_FIELDS
  );
  return {
    ...decrypted,
    document_type_label: typeLabel(decrypted.document_type),
    status_label: statusLabel(decrypted.status)
  };
}

async function getCurrentPatient(userId, client = pool) {
  const result = await client.query("SELECT id, user_id FROM patients WHERE user_id = $1 LIMIT 1", [userId]);
  return decryptFields(result.rows[0] || null, MEDICAL_RECORD_FIELDS);
}

async function getCurrentDoctor(userId, client = pool) {
  const result = await client.query("SELECT id, user_id, name, specialization FROM doctors WHERE user_id = $1 LIMIT 1", [userId]);
  return result.rows[0] || null;
}

async function doctorHasPatient(doctorId, patientId, client = pool) {
  const result = await client.query(
    `
      SELECT 1
      FROM appointments
      WHERE doctor_id = $1
        AND patient_id = $2
      LIMIT 1
    `,
    [doctorId, patientId]
  );
  return result.rows.length > 0;
}

async function loadPatient(patientId, client = pool) {
  const result = await client.query(
    `
      SELECT
        p.id,
        p.user_id,
        COALESCE(
          NULLIF(TRIM(CONCAT_WS(' ', NULLIF(u.first_name, ''), NULLIF(u.last_name, ''))), ''),
          NULLIF(TRIM(p.name), ''),
          NULLIF(TRIM(u.name), ''),
          p.email,
          u.email,
          'Пациент'
        ) AS name,
        to_char(u.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
        COALESCE(NULLIF(p.email, ''), u.email, '') AS email,
        COALESCE(NULLIF(p.phone, ''), u.phone, '') AS phone
      FROM patients p
      LEFT JOIN users u ON u.id = p.user_id
      WHERE p.id = $1
      LIMIT 1
    `,
    [patientId]
  );
  return result.rows[0] || null;
}

async function loadDoctor(doctorId, client = pool) {
  if (!doctorId) return null;
  const result = await client.query(
    `
      SELECT
        d.id,
        d.user_id,
        COALESCE(NULLIF(TRIM(d.name), ''), u.name, d.email, u.email, 'Врач') AS name,
        COALESCE(d.specialization, '') AS specialization,
        COALESCE(NULLIF(d.email, ''), u.email, '') AS email
      FROM doctors d
      LEFT JOIN users u ON u.id = d.user_id
      WHERE d.id = $1
      LIMIT 1
    `,
    [doctorId]
  );
  return result.rows[0] || null;
}

async function loadAppointment(appointmentId, client = pool) {
  if (!appointmentId) return null;
  const result = await client.query(
    `
      SELECT
        a.id,
        a.patient_id,
        a.doctor_id,
        a.service_id,
        to_char(a.date, 'YYYY-MM-DD') AS date,
        to_char(a.time, 'HH24:MI') AS time,
        COALESCE(a.status, 'active') AS status,
        COALESCE(s.name, '') AS service_name
      FROM appointments a
      LEFT JOIN services s ON s.id = a.service_id
      WHERE a.id = $1
      LIMIT 1
    `,
    [appointmentId]
  );
  return result.rows[0] || null;
}

async function loadMedicalRecord(recordId, client = pool) {
  if (!recordId) return null;
  const result = await client.query(
    `
      SELECT
        id,
        patient_id,
        doctor_id,
        appointment_id,
        complaints,
        diagnosis,
        prescriptions,
        recommendations,
        notes,
        to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at
      FROM medical_records
      WHERE id = $1
      LIMIT 1
    `,
    [recordId]
  );
  return result.rows[0] || null;
}

async function loadDocument(documentId, client = pool) {
  const result = await client.query(`${documentSelect("WHERE md.id = $1")} LIMIT 1`, [documentId]);
  return publicDocument(result.rows[0] || null);
}

async function loadClinicSettings(client = pool) {
  const result = await client.query(
    `
      SELECT
        clinic_name,
        clinic_subtitle,
        clinic_phone,
        clinic_email,
        clinic_address,
        clinic_site
      FROM clinic_settings
      WHERE id = 1
      LIMIT 1
    `
  );

  const row = result.rows[0] || {};
  return {
    name: row.clinic_name || "WHITE-ONE",
    subtitle: row.clinic_subtitle || "медицинская клиника",
    phone: row.clinic_phone || "",
    email: row.clinic_email || "",
    address: row.clinic_address || "",
    site: row.clinic_site || ""
  };
}

async function recordsForPatient(patientId, client = pool) {
  const result = await client.query(
    `
      SELECT
        mr.id,
        mr.complaints,
        mr.diagnosis,
        mr.prescriptions,
        mr.recommendations,
        mr.notes,
        to_char(mr.created_at, 'YYYY-MM-DD') AS created_at,
        to_char(a.date, 'YYYY-MM-DD') AS appointment_date,
        to_char(a.time, 'HH24:MI') AS appointment_time,
        COALESCE(d.name, 'Врач') AS doctor_name,
        COALESCE(d.specialization, '') AS doctor_specialization,
        COALESCE(s.name, '') AS service_name
      FROM medical_records mr
      LEFT JOIN appointments a ON a.id = mr.appointment_id
      LEFT JOIN doctors d ON d.id = mr.doctor_id
      LEFT JOIN services s ON s.id = a.service_id
      WHERE mr.patient_id = $1
      ORDER BY COALESCE(a.date, mr.created_at::date) DESC, COALESCE(a.time, '00:00'::time) DESC, mr.created_at DESC
    `,
    [patientId]
  );
  return decryptRows(result.rows, MEDICAL_RECORD_FIELDS);
}

function uniqueLines(values) {
  const seen = new Set();
  const lines = [];

  for (const value of values) {
    const text = cleanLongText(value, 1500);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(text);
  }

  return lines.join("\n");
}

async function defaultsFromMedicalData({ documentType, patient, doctor, appointment, record, client }) {
  if (documentType === "patient_extract") {
    const records = await recordsForPatient(patient.id, client);
    const visitLines = records.map((item) => {
      const visitDate = item.appointment_date || item.created_at || "";
      const details = [
        item.service_name ? `Услуга: ${item.service_name}` : "",
        item.complaints ? `Жалобы: ${item.complaints}` : "",
        item.prescriptions ? `Назначения: ${item.prescriptions}` : "",
        item.recommendations ? `Рекомендации: ${item.recommendations}` : ""
      ].filter(Boolean).join("\n");
      return `${dateRu(visitDate)} - ${item.doctor_name || "Врач"}\n${details || "Запись без подробного описания"}`;
    });

    return {
      content: visitLines.length
        ? `История посещений:\n\n${visitLines.join("\n\n")}`
        : "История посещений в медицинской карте отсутствует.",
      diagnosis: uniqueLines(records.map((item) => item.diagnosis)),
      recommendations: uniqueLines(records.map((item) => item.recommendations))
    };
  }

  if (documentType === "medical_certificate") {
    return {
      content: `Справка выдана пациенту ${patient.name} для предъявления по месту требования. На дату выдачи медицинский документ сформирован лечащим врачом клиники.`,
      diagnosis: null,
      recommendations: "Рекомендовано соблюдать назначения врача и обращаться за медицинской помощью при ухудшении самочувствия."
    };
  }

  return {
    content: [
      record?.complaints ? `Жалобы:\n${record.complaints}` : "",
      record?.notes ? `Осмотр:\n${record.notes}` : "",
      record?.prescriptions ? `Назначения:\n${record.prescriptions}` : "",
      appointment ? `Приём:\n${dateRu(appointment.date)} ${appointment.time || ""}${appointment.service_name ? `, ${appointment.service_name}` : ""}` : ""
    ].filter(Boolean).join("\n\n") || `Заключение сформировано врачом ${doctor?.name || "Врач"} по результатам приёма пациента ${patient.name}.`,
    diagnosis: record?.diagnosis || null,
    recommendations: record?.recommendations || null
  };
}

async function normalizePayloadForSave(user, body, client, existing = null) {
  const isUpdate = Boolean(existing);
  const documentType = normalizeDocumentType(hasOwn(body, "document_type") ? body.document_type : existing?.document_type);
  const status = normalizeDocumentStatus(hasOwn(body, "status") ? body.status : existing?.status || "draft");

  let patientId = isUpdate && !hasOwn(body, "patient_id")
    ? Number(existing.patient_id)
    : requirePositiveInt(body.patient_id, "Некорректный пациент");

  let doctorId = isUpdate && !hasOwn(body, "doctor_id")
    ? toPositiveInt(existing.doctor_id)
    : optionalPositiveInt(body.doctor_id, "Некорректный врач");

  let appointmentId = isUpdate && !hasOwn(body, "appointment_id")
    ? toPositiveInt(existing.appointment_id)
    : optionalPositiveInt(body.appointment_id, "Некорректная запись");

  let medicalRecordId = isUpdate && !hasOwn(body, "medical_record_id")
    ? toPositiveInt(existing.medical_record_id)
    : optionalPositiveInt(body.medical_record_id, "Некорректная медицинская запись");

  const patient = await loadPatient(patientId, client);
  if (!patient) throw httpError("Пациент не найден", 404);

  let currentDoctor = null;
  if (user.role === "doctor") {
    currentDoctor = await getCurrentDoctor(user.id, client);
    if (!currentDoctor) throw httpError("Врач не найден", 404);

    if (isUpdate && hasOwn(body, "patient_id") && Number(body.patient_id) !== Number(existing.patient_id)) {
      throw httpError("Врач не может перенести документ другому пациенту", 403);
    }

    if (!await doctorHasPatient(currentDoctor.id, patientId, client)) {
      throw httpError("Недостаточно прав", 403);
    }

    doctorId = currentDoctor.id;
  }

  let appointment = appointmentId ? await loadAppointment(appointmentId, client) : null;
  if (appointmentId && !appointment) throw httpError("Запись на приём не найдена", 404);
  if (appointment && Number(appointment.patient_id) !== Number(patientId)) {
    throw httpError("Запись на приём относится к другому пациенту", 400);
  }

  let record = medicalRecordId ? await loadMedicalRecord(medicalRecordId, client) : null;
  if (medicalRecordId && !record) throw httpError("Медицинская запись не найдена", 404);
  if (record && Number(record.patient_id) !== Number(patientId)) {
    throw httpError("Медицинская запись относится к другому пациенту", 400);
  }

  if (!appointmentId && record?.appointment_id) {
    appointmentId = Number(record.appointment_id);
    appointment = await loadAppointment(appointmentId, client);
  }

  if (!doctorId && appointment?.doctor_id) doctorId = Number(appointment.doctor_id);
  if (!doctorId && record?.doctor_id) doctorId = Number(record.doctor_id);
  if (!doctorId) throw httpError("Укажите врача документа", 400);

  const doctor = await loadDoctor(doctorId, client);
  if (!doctor) throw httpError("Врач не найден", 404);

  if (user.role === "doctor") {
    if (appointment && Number(appointment.doctor_id) !== Number(currentDoctor.id)) {
      throw httpError("Врач может создавать документы только по своим приёмам", 403);
    }
  }

  if (appointment && appointment.doctor_id && Number(appointment.doctor_id) !== Number(doctorId)) {
    throw httpError("Запись на приём относится к другому врачу", 400);
  }

  if (documentType === "doctor_conclusion") {
    if (!appointment) throw httpError("Для заключения врача выберите завершённый приём", 400);
    if (appointment.status !== "completed") {
      throw httpError("Заключение врача можно создать только после завершения приёма", 400);
    }
  }

  const defaults = await defaultsFromMedicalData({
    documentType,
    patient,
    doctor,
    appointment,
    record,
    client
  });

  const titleSource = hasOwn(body, "title") ? body.title : existing?.title;
  const contentSource = hasOwn(body, "content") ? body.content : existing?.content;
  const diagnosisSource = hasOwn(body, "diagnosis") ? body.diagnosis : existing?.diagnosis;
  const recommendationsSource = hasOwn(body, "recommendations") ? body.recommendations : existing?.recommendations;

  const title = cleanText(titleSource || defaultTitle(documentType), { max: 180 }) || defaultTitle(documentType);
  const content = cleanLongText(contentSource, 12000) || defaults.content;
  const diagnosis = cleanLongText(diagnosisSource, 4000) || defaults.diagnosis;
  const recommendations = cleanLongText(recommendationsSource, 6000) || defaults.recommendations;

  return {
    patientId,
    doctorId,
    appointmentId,
    medicalRecordId,
    documentType,
    title,
    content,
    diagnosis,
    recommendations,
    status
  };
}

async function assertCanReadDocument(user, document, client = pool) {
  if (!document) throw httpError("Документ не найден", 404);
  if (user.role === "admin") return { role: "admin" };

  if (user.role === "patient") {
    const patient = await getCurrentPatient(user.id, client);
    if (patient && Number(patient.id) === Number(document.patient_id)) return { role: "patient", patient };
  }

  if (user.role === "doctor") {
    const doctor = await getCurrentDoctor(user.id, client);
    if (
      doctor &&
      (
        Number(document.doctor_id) === Number(doctor.id) ||
        await doctorHasPatient(doctor.id, document.patient_id, client)
      )
    ) {
      return { role: "doctor", doctor };
    }
  }

  throw httpError("Недостаточно прав", 403);
}

async function assertCanEditDocument(user, document, client = pool) {
  if (!document) throw httpError("Документ не найден", 404);
  if (user.role === "admin") return { role: "admin" };

  if (user.role === "doctor") {
    const doctor = await getCurrentDoctor(user.id, client);
    if (doctor && Number(document.doctor_id) === Number(doctor.id)) {
      return { role: "doctor", doctor };
    }
  }

  throw httpError("Недостаточно прав", 403);
}

function applyDocumentFilters(query, startIndex = 1) {
  const where = [];
  const params = [];
  let index = startIndex;

  const search = cleanText(query.search || query.q || "", { max: 80 });
  if (search) {
    where.push(`(
      md.title ILIKE $${index}
      OR p.name ILIKE $${index}
      OR pu.name ILIKE $${index}
      OR d.name ILIKE $${index}
      OR du.name ILIKE $${index}
    )`);
    params.push(`%${search}%`);
    index += 1;
  }

  if (query.type && DOCUMENT_TYPES.has(String(query.type))) {
    where.push(`md.document_type = $${index}`);
    params.push(String(query.type));
    index += 1;
  }

  if (query.status && DOCUMENT_STATUSES.has(String(query.status))) {
    where.push(`md.status = $${index}`);
    params.push(String(query.status));
    index += 1;
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(String(query.date_from || ""))) {
    where.push(`md.created_at::date >= $${index}::date`);
    params.push(String(query.date_from));
    index += 1;
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(String(query.date_to || ""))) {
    where.push(`md.created_at::date <= $${index}::date`);
    params.push(String(query.date_to));
    index += 1;
  }

  return { where, params, nextIndex: index };
}

async function listDocuments({ scope, user, query, client = pool }) {
  const baseWhere = [];
  const params = [];

  if (scope === "patient") {
    const patient = await getCurrentPatient(user.id, client);
    if (!patient) return [];
    params.push(patient.id);
    baseWhere.push(`md.patient_id = $${params.length}`);
  }

  if (scope === "doctor") {
    const doctor = await getCurrentDoctor(user.id, client);
    if (!doctor) return [];
    params.push(doctor.id);
    baseWhere.push(`(
      md.doctor_id = $${params.length}
      OR EXISTS (
        SELECT 1
        FROM appointments da
        WHERE da.doctor_id = $${params.length}
          AND da.patient_id = md.patient_id
      )
    )`);
  }

  const filters = applyDocumentFilters(query, params.length + 1);
  const where = [...baseWhere, ...filters.where];
  params.push(...filters.params);

  const result = await client.query(
    `
      ${documentSelect(where.length ? `WHERE ${where.join(" AND ")}` : "")}
      ORDER BY md.created_at DESC, md.id DESC
    `,
    params
  );

  return result.rows.map(publicDocument);
}

async function createDocument(req, res) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    if (!["admin", "doctor"].includes(req.user.role)) {
      throw httpError("Недостаточно прав", 403);
    }

    const payload = await normalizePayloadForSave(req.user, req.body, client);
    const encryptedPayload = encryptFields({
      content: payload.content,
      diagnosis: payload.diagnosis,
      recommendations: payload.recommendations
    }, DOCUMENT_ENCRYPTED_FIELDS);
    const created = await client.query(
      `
        INSERT INTO medical_documents (
          patient_id,
          doctor_id,
          appointment_id,
          medical_record_id,
          document_type,
          title,
          content,
          diagnosis,
          recommendations,
          status,
          created_by_user_id,
          pdf_url
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NULL)
        RETURNING id
      `,
      [
        payload.patientId,
        payload.doctorId,
        payload.appointmentId,
        payload.medicalRecordId,
        payload.documentType,
        payload.title,
        encryptedPayload.content,
        encryptedPayload.diagnosis,
        encryptedPayload.recommendations,
        payload.status,
        req.user.id
      ]
    );

    await recordAuditLog(client, req, {
      action: "medical_document.created",
      entityType: "medical_document",
      entityId: created.rows[0].id,
      details: {
        patient_id: payload.patientId,
        doctor_id: payload.doctorId,
        document_type: payload.documentType,
        status: payload.status
      }
    });

    const document = await loadDocument(created.rows[0].id, client);
    await client.query("COMMIT");
    res.status(201).json(document);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err);
  } finally {
    client.release();
  }
}

async function updateDocument(req, res) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const documentId = requirePositiveInt(req.params.id, "Некорректный документ");
    const existing = await loadDocument(documentId, client);
    await assertCanEditDocument(req.user, existing, client);

    const payload = await normalizePayloadForSave(req.user, req.body, client, existing);
    const encryptedPayload = encryptFields({
      content: payload.content,
      diagnosis: payload.diagnosis,
      recommendations: payload.recommendations
    }, DOCUMENT_ENCRYPTED_FIELDS);
    await client.query(
      `
        UPDATE medical_documents
        SET patient_id = $1,
            doctor_id = $2,
            appointment_id = $3,
            medical_record_id = $4,
            document_type = $5,
            title = $6,
            content = $7,
            diagnosis = $8,
            recommendations = $9,
            status = $10,
            updated_at = NOW()
        WHERE id = $11
      `,
      [
        payload.patientId,
        payload.doctorId,
        payload.appointmentId,
        payload.medicalRecordId,
        payload.documentType,
        payload.title,
        encryptedPayload.content,
        encryptedPayload.diagnosis,
        encryptedPayload.recommendations,
        payload.status,
        documentId
      ]
    );

    await recordAuditLog(client, req, {
      action: "medical_document.updated",
      entityType: "medical_document",
      entityId: documentId,
      details: { status: payload.status, document_type: payload.documentType }
    });

    const document = await loadDocument(documentId, client);
    await client.query("COMMIT");
    res.json(document);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err);
  } finally {
    client.release();
  }
}

async function cancelDocument(req, res) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const documentId = requirePositiveInt(req.params.id, "Некорректный документ");
    const existing = await loadDocument(documentId, client);
    await assertCanEditDocument(req.user, existing, client);

    await client.query(
      `
        UPDATE medical_documents
        SET status = 'cancelled',
            updated_at = NOW()
        WHERE id = $1
      `,
      [documentId]
    );

    await recordAuditLog(client, req, {
      action: "medical_document.cancelled",
      entityType: "medical_document",
      entityId: documentId
    });

    const document = await loadDocument(documentId, client);
    await client.query("COMMIT");
    res.json(document);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err);
  } finally {
    client.release();
  }
}

function findPdfFont() {
  return PDF_FONT_CANDIDATES.find((fontPath) => fs.existsSync(fontPath)) || null;
}

function line(doc, y) {
  doc.moveTo(50, y).lineTo(545, y).strokeColor("#d1d5db").lineWidth(0.8).stroke();
}

function ensurePageSpace(doc, neededHeight = 90) {
  if (doc.y + neededHeight < doc.page.height - 72) return;
  doc.addPage();
}

function pdfFont(doc, weight = "regular") {
  return doc._medsecureFonts?.[weight] || (weight === "bold" ? "Helvetica-Bold" : "Helvetica");
}

function drawSection(doc, title, body) {
  ensurePageSpace(doc, 110);
  doc.moveDown(0.8);
  doc.font(pdfFont(doc, "bold")).fontSize(13).fillColor("#111827").text(title, { width: 495 });
  doc.moveDown(0.35);
  doc.font(pdfFont(doc)).fontSize(11).fillColor("#1f2937").text(body || "—", {
    width: 495,
    lineGap: 3
  });
}

function drawDataGrid(doc, rows) {
  ensurePageSpace(doc, rows.length * 32 + 24);
  const startY = doc.y;
  const labelWidth = 160;
  const valueWidth = 315;
  const rowHeight = 28;

  rows.forEach((row, index) => {
    const y = startY + index * rowHeight;
    doc.roundedRect(50, y, 495, rowHeight - 4, 6).fill(index % 2 === 0 ? "#f8fafc" : "#ffffff");
    doc.font(pdfFont(doc, "bold")).fontSize(9).fillColor("#6b7280").text(row[0], 62, y + 8, { width: labelWidth });
    doc.font(pdfFont(doc)).fontSize(10).fillColor("#111827").text(row[1] || "—", 62 + labelWidth, y + 8, { width: valueWidth });
  });

  doc.y = startY + rows.length * rowHeight + 4;
}

function generatePdfBuffer(document, clinic) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 48, left: 50, right: 50, bottom: 56 },
      info: {
        Title: document.title || typeLabel(document.document_type),
        Author: clinic.name,
        Subject: typeLabel(document.document_type)
      }
    });

    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const fontPath = findPdfFont();
    if (fontPath) {
      doc.registerFont("DocRegular", fontPath);
      doc.registerFont("DocBold", fontPath);
      doc._medsecureFonts = { regular: "DocRegular", bold: "DocBold" };
    } else {
      doc._medsecureFonts = { regular: "Helvetica", bold: "Helvetica-Bold" };
    }

    doc.rect(0, 0, doc.page.width, doc.page.height).fill("#ffffff");
    doc.font(pdfFont(doc, "bold")).fontSize(17).fillColor("#111827").text(clinic.name, { width: 495 });
    doc.font(pdfFont(doc)).fontSize(10).fillColor("#4b5563").text(
      [clinic.subtitle, clinic.phone, clinic.email, clinic.address, clinic.site].filter(Boolean).join(" | "),
      { width: 495, lineGap: 2 }
    );
    line(doc, doc.y + 14);
    doc.moveDown(1.8);

    doc.font(pdfFont(doc, "bold")).fontSize(20).fillColor("#111827").text(document.title || typeLabel(document.document_type), {
      width: 495,
      align: "center"
    });
    doc.moveDown(0.35);
    doc.font(pdfFont(doc)).fontSize(11).fillColor("#4b5563").text(typeLabel(document.document_type), {
      width: 495,
      align: "center"
    });
    doc.moveDown(1.2);

    drawDataGrid(doc, [
      ["Статус", statusLabel(document.status)],
      ["Дата создания", dateTimeRu(document.created_at)],
      ["Пациент", document.patient_name],
      ["Дата рождения", dateRu(document.patient_date_of_birth)],
      ["Врач", document.doctor_name],
      ["Специализация", document.doctor_specialization],
      ["Дата приёма", document.appointment_date ? `${dateRu(document.appointment_date)} ${document.appointment_time || ""}` : "—"]
    ]);

    drawSection(doc, "Основной текст", document.content || "—");
    drawSection(doc, "Диагноз", document.diagnosis || "—");
    drawSection(doc, "Назначения и рекомендации", document.recommendations || "—");

    doc.moveDown(1.4);
    ensurePageSpace(doc, 90);
    line(doc, doc.y);
    doc.moveDown(0.8);
    doc.font(pdfFont(doc)).fontSize(11).fillColor("#111827").text(`Подпись врача: ${document.doctor_name || "Врач"}`, {
      width: 495
    });
    doc.moveDown(0.35);
    doc.text(`Дата формирования: ${dateRu(new Date().toISOString().slice(0, 10))}`, { width: 495 });

    const footerY = doc.page.height - 48;
    doc.font(pdfFont(doc)).fontSize(8).fillColor("#6b7280").text(
      `${clinic.name}${clinic.phone ? ` | ${clinic.phone}` : ""}${clinic.email ? ` | ${clinic.email}` : ""}`,
      50,
      footerY,
      { width: 495, align: "center" }
    );

    doc.end();
  });
}

const TRANSLIT = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i",
  й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t",
  у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "",
  э: "e", ю: "yu", я: "ya"
};

function slugify(value, fallback = "patient") {
  const source = String(value || fallback).toLowerCase();
  const converted = Array.from(source).map((char) => TRANSLIT[char] ?? char).join("");
  return converted
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || fallback;
}

function pdfFileName(document) {
  const prefixes = {
    patient_extract: "vypiska",
    medical_certificate: "spravka",
    doctor_conclusion: "zakluchenie"
  };
  const date = String(document.created_at || new Date().toISOString()).slice(0, 10);
  return `${prefixes[document.document_type] || "document"}_${slugify(document.patient_name)}_${date}.pdf`;
}

async function sendDocumentPdf(req, res) {
  try {
    const documentId = requirePositiveInt(req.params.id, "Некорректный документ");
    const document = await loadDocument(documentId);
    await assertCanReadDocument(req.user, document);

    const clinic = await loadClinicSettings();
    const buffer = await generatePdfBuffer(document, clinic);
    const fileName = pdfFileName(document);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Length", buffer.length);
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.send(buffer);
  } catch (err) {
    sendRouteError(res, err, "Не удалось сформировать PDF");
  }
}

async function generatePdfUrl(req, res) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const documentId = requirePositiveInt(req.params.id, "Некорректный документ");
    const document = await loadDocument(documentId, client);
    await assertCanEditDocument(req.user, document, client);

    const rolePrefix = req.user.role === "doctor" ? "/doctor/documents" : "/documents";
    const pdfUrl = `${rolePrefix}/${documentId}/pdf`;
    await client.query(
      "UPDATE medical_documents SET pdf_url = $1, updated_at = NOW() WHERE id = $2",
      [pdfUrl, documentId]
    );

    await recordAuditLog(client, req, {
      action: "medical_document.pdf_generated",
      entityType: "medical_document",
      entityId: documentId
    });

    const updated = await loadDocument(documentId, client);
    await client.query("COMMIT");
    res.json(updated);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "Не удалось сформировать PDF");
  } finally {
    client.release();
  }
}

async function optionsForAdmin(req, res) {
  try {
    const patientId = toPositiveInt(req.query.patient_id);
    const [patients, doctors, appointments, records] = await Promise.all([
      pool.query(
        `
          SELECT
            p.id,
            COALESCE(NULLIF(TRIM(p.name), ''), u.name, p.email, u.email, 'Пациент') AS name,
            COALESCE(NULLIF(p.email, ''), u.email, '') AS email
          FROM patients p
          LEFT JOIN users u ON u.id = p.user_id
          ORDER BY name ASC, p.id DESC
        `
      ),
      pool.query(
        `
          SELECT
            d.id,
            COALESCE(NULLIF(TRIM(d.name), ''), u.name, d.email, u.email, 'Врач') AS name,
            COALESCE(d.specialization, '') AS specialization
          FROM doctors d
          LEFT JOIN users u ON u.id = d.user_id
          ORDER BY name ASC, d.id DESC
        `
      ),
      patientId
        ? pool.query(
          `
            SELECT
              a.id,
              a.patient_id,
              a.doctor_id,
              to_char(a.date, 'YYYY-MM-DD') AS date,
              to_char(a.time, 'HH24:MI') AS time,
              COALESCE(a.status, 'active') AS status,
              COALESCE(d.name, 'Врач') AS doctor_name,
              COALESCE(s.name, 'Услуга') AS service_name
            FROM appointments a
            LEFT JOIN doctors d ON d.id = a.doctor_id
            LEFT JOIN services s ON s.id = a.service_id
            WHERE a.patient_id = $1
            ORDER BY a.date DESC, a.time DESC
          `,
          [patientId]
        )
        : Promise.resolve({ rows: [] }),
      patientId
        ? pool.query(
          `
            SELECT
              id,
              patient_id,
              doctor_id,
              appointment_id,
              complaints,
              diagnosis,
              prescriptions,
              recommendations,
              notes,
              to_char(created_at, 'YYYY-MM-DD') AS created_at
            FROM medical_records
            WHERE patient_id = $1
            ORDER BY created_at DESC, id DESC
          `,
          [patientId]
        )
        : Promise.resolve({ rows: [] })
    ]);

    res.json({
      patients: patients.rows,
      doctors: doctors.rows,
      appointments: appointments.rows,
      records: records.rows
    });
  } catch (err) {
    sendRouteError(res, err, "Не удалось загрузить справочники документов");
  }
}

async function optionsForDoctor(req, res) {
  try {
    const doctor = await getCurrentDoctor(req.user.id);
    if (!doctor) return res.status(404).json({ error: "Врач не найден" });

    const patientId = toPositiveInt(req.query.patient_id);
    if (patientId && !await doctorHasPatient(doctor.id, patientId)) {
      return res.status(403).json({ error: "Недостаточно прав" });
    }

    const [patients, appointments, records] = await Promise.all([
      pool.query(
        `
          SELECT
            p.id,
            COALESCE(NULLIF(TRIM(p.name), ''), u.name, p.email, u.email, 'Пациент') AS name,
            COALESCE(NULLIF(p.email, ''), u.email, '') AS email
          FROM appointments a
          JOIN patients p ON p.id = a.patient_id
          LEFT JOIN users u ON u.id = p.user_id
          WHERE a.doctor_id = $1
          GROUP BY p.id, u.name, u.email
          ORDER BY name ASC, p.id DESC
        `,
        [doctor.id]
      ),
      patientId
        ? pool.query(
          `
            SELECT
              a.id,
              a.patient_id,
              a.doctor_id,
              to_char(a.date, 'YYYY-MM-DD') AS date,
              to_char(a.time, 'HH24:MI') AS time,
              COALESCE(a.status, 'active') AS status,
              COALESCE(s.name, 'Услуга') AS service_name
            FROM appointments a
            LEFT JOIN services s ON s.id = a.service_id
            WHERE a.patient_id = $1
              AND a.doctor_id = $2
            ORDER BY a.date DESC, a.time DESC
          `,
          [patientId, doctor.id]
        )
        : Promise.resolve({ rows: [] }),
      patientId
        ? pool.query(
          `
            SELECT
              id,
              patient_id,
              doctor_id,
              appointment_id,
              complaints,
              diagnosis,
              prescriptions,
              recommendations,
              notes,
              to_char(created_at, 'YYYY-MM-DD') AS created_at
            FROM medical_records
            WHERE patient_id = $1
            ORDER BY created_at DESC, id DESC
          `,
          [patientId]
        )
        : Promise.resolve({ rows: [] })
    ]);

    res.json({
      doctor,
      patients: patients.rows,
      appointments: appointments.rows,
      records: records.rows
    });
  } catch (err) {
    sendRouteError(res, err, "Не удалось загрузить справочники документов");
  }
}

adminRouter.use(authMiddleware, checkRole("admin"));
adminRouter.get("/options", optionsForAdmin);
adminRouter.get("/", async (req, res) => {
  try {
    res.json(await listDocuments({ scope: "admin", user: req.user, query: req.query }));
  } catch (err) {
    sendRouteError(res, err);
  }
});
adminRouter.post("/", createDocument);
adminRouter.get("/:id", async (req, res) => {
  try {
    const documentId = requirePositiveInt(req.params.id, "Некорректный документ");
    const document = await loadDocument(documentId);
    if (!document) return res.status(404).json({ error: "Документ не найден" });
    res.json(document);
  } catch (err) {
    sendRouteError(res, err);
  }
});
adminRouter.put("/:id", updateDocument);
adminRouter.delete("/:id", cancelDocument);
adminRouter.get("/:id/pdf", sendDocumentPdf);
adminRouter.post("/:id/generate-pdf", generatePdfUrl);

patientRouter.use(authMiddleware, checkRole("patient"));
patientRouter.get("/", async (req, res) => {
  try {
    res.json(await listDocuments({ scope: "patient", user: req.user, query: req.query }));
  } catch (err) {
    sendRouteError(res, err);
  }
});
patientRouter.get("/:id", async (req, res) => {
  try {
    const documentId = requirePositiveInt(req.params.id, "Некорректный документ");
    const document = await loadDocument(documentId);
    await assertCanReadDocument(req.user, document);
    res.json(document);
  } catch (err) {
    sendRouteError(res, err);
  }
});
patientRouter.get("/:id/pdf", sendDocumentPdf);

doctorRouter.use(authMiddleware, checkRole("doctor"));
doctorRouter.get("/options", optionsForDoctor);
doctorRouter.get("/", async (req, res) => {
  try {
    res.json(await listDocuments({ scope: "doctor", user: req.user, query: req.query }));
  } catch (err) {
    sendRouteError(res, err);
  }
});
doctorRouter.post("/", createDocument);
doctorRouter.get("/:id", async (req, res) => {
  try {
    const documentId = requirePositiveInt(req.params.id, "Некорректный документ");
    const document = await loadDocument(documentId);
    await assertCanReadDocument(req.user, document);
    res.json(document);
  } catch (err) {
    sendRouteError(res, err);
  }
});
doctorRouter.put("/:id", updateDocument);
doctorRouter.get("/:id/pdf", sendDocumentPdf);
doctorRouter.post("/:id/generate-pdf", generatePdfUrl);

module.exports = {
  adminRouter,
  patientRouter,
  doctorRouter
};
