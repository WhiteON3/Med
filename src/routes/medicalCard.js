const express = require("express");
const crypto = require("crypto");
const fs = require("fs/promises");
const path = require("path");
const pool = require("../db");
const { authMiddleware } = require("../middleware/auth");
const { httpError, requirePositiveInt, sendSafeError, toPositiveInt } = require("../utils/security");
const { recordAuditLog } = require("../utils/auditLog");
const { decryptFields, decryptRows, encryptFields } = require("../utils/encryption");

const router = express.Router();

const UPLOAD_DIR = path.join(__dirname, "..", "..", "uploads", "medical-files");
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_MULTIPART_SIZE = MAX_FILE_SIZE + 256 * 1024;
const TEXT_LIMIT = 5000;
const DESCRIPTION_LIMIT = 1000;
const MEDICAL_RECORD_FIELDS = ["complaints", "diagnosis", "prescriptions", "recommendations", "notes"];

const MIME_EXTENSIONS = new Map([
  ["application/pdf", [".pdf"]],
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/png", [".png"]],
  ["application/msword", [".doc"]],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", [".docx"]]
]);

const EXTENSION_MIME = new Map(
  Array.from(MIME_EXTENSIONS.entries()).flatMap(([mime, extensions]) => (
    extensions.map((extension) => [extension, mime])
  ))
);

router.use(authMiddleware);

function sendRouteError(res, err, label = "MEDICAL CARD ERROR:") {
  return sendSafeError(res, err, "Ошибка сервера", label);
}

function cleanMedicalText(value, max = TEXT_LIMIT) {
  const text = String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return text ? text.slice(0, max) : null;
}

function safeDisplayName(value) {
  const base = path.basename(String(value || "file")).replace(/[\\/:*?"<>|]/g, "_").trim();
  return (base || "file").slice(0, 180);
}

function fileExtension(fileName, mimeType) {
  const originalExt = path.extname(String(fileName || "")).toLowerCase();
  const allowedByMime = MIME_EXTENSIONS.get(mimeType) || [];
  if (allowedByMime.includes(originalExt)) return originalExt;
  return allowedByMime[0] || originalExt;
}

function bufferStartsWith(buffer, bytes) {
  return bytes.every((byte, index) => buffer[index] === byte);
}

function validateMagicBytes(buffer, mimeType) {
  if (mimeType === "application/pdf" && buffer.slice(0, 5).toString("ascii") !== "%PDF-") {
    throw httpError("Файл не похож на PDF", 400);
  }

  if (mimeType === "image/jpeg" && !bufferStartsWith(buffer, [0xff, 0xd8, 0xff])) {
    throw httpError("Файл не похож на JPG", 400);
  }

  if (mimeType === "image/png" && !bufferStartsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    throw httpError("Файл не похож на PNG", 400);
  }

  if (mimeType === "application/msword" && !bufferStartsWith(buffer, [0xd0, 0xcf, 0x11, 0xe0])) {
    throw httpError("Файл не похож на DOC", 400);
  }

  if (
    mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" &&
    !bufferStartsWith(buffer, [0x50, 0x4b])
  ) {
    throw httpError("Файл не похож на DOCX", 400);
  }
}

function validateUploadFile(file) {
  if (!file?.buffer?.length) throw httpError("Файл не выбран", 400);
  if (file.buffer.length > MAX_FILE_SIZE) throw httpError("Файл больше 10 МБ", 413);

  const originalName = safeDisplayName(file.fileName || file.file_name || "file");
  const incomingType = String(file.mimeType || file.file_type || "").toLowerCase();
  const originalExt = path.extname(originalName).toLowerCase();
  const mimeByExtension = EXTENSION_MIME.get(originalExt);
  const mimeType = MIME_EXTENSIONS.has(incomingType) ? incomingType : mimeByExtension;

  if (!mimeType || !MIME_EXTENSIONS.has(mimeType)) {
    throw httpError("Недопустимый тип файла", 400);
  }

  const extension = fileExtension(originalName, mimeType);
  if (!extension || !EXTENSION_MIME.has(extension)) {
    throw httpError("Недопустимое расширение файла", 400);
  }

  validateMagicBytes(file.buffer, mimeType);

  return {
    buffer: file.buffer,
    extension,
    fileName: originalName,
    fileType: mimeType,
    fileSize: file.buffer.length
  };
}

function parseContentDisposition(value) {
  const result = {};
  String(value || "").split(";").forEach((part) => {
    const [key, ...rest] = part.trim().split("=");
    if (!key || !rest.length) return;
    result[key.toLowerCase()] = rest.join("=").trim().replace(/^"|"$/g, "");
  });
  return result;
}

function splitBuffer(buffer, delimiter) {
  const parts = [];
  let start = 0;
  let index = buffer.indexOf(delimiter, start);

  while (index !== -1) {
    parts.push(buffer.slice(start, index));
    start = index + delimiter.length;
    index = buffer.indexOf(delimiter, start);
  }

  parts.push(buffer.slice(start));
  return parts;
}

function stripCrlf(buffer) {
  let start = 0;
  let end = buffer.length;
  if (buffer[start] === 13 && buffer[start + 1] === 10) start += 2;
  if (buffer[end - 2] === 13 && buffer[end - 1] === 10) end -= 2;
  return buffer.slice(start, end);
}

function readMultipart(req) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers["content-type"] || "";
    const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    if (!boundaryMatch) return reject(httpError("Некорректная multipart-форма", 400));

    const boundary = Buffer.from(`--${boundaryMatch[1] || boundaryMatch[2]}`);
    const chunks = [];
    let size = 0;

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_MULTIPART_SIZE) {
        req.destroy();
        reject(httpError("Файл больше 10 МБ", 413));
        return;
      }
      chunks.push(chunk);
    });

    req.on("error", reject);
    req.on("end", () => {
      try {
        const body = Buffer.concat(chunks);
        const fields = {};
        let file = null;

        for (const rawPart of splitBuffer(body, boundary)) {
          let part = stripCrlf(rawPart);
          if (!part.length || part.equals(Buffer.from("--"))) continue;
          if (part.slice(0, 2).toString() === "--") continue;

          const headerEnd = part.indexOf(Buffer.from("\r\n\r\n"));
          if (headerEnd === -1) continue;

          const headerText = part.slice(0, headerEnd).toString("latin1");
          let content = stripCrlf(part.slice(headerEnd + 4));
          const headers = {};

          headerText.split("\r\n").forEach((line) => {
            const separator = line.indexOf(":");
            if (separator === -1) return;
            headers[line.slice(0, separator).trim().toLowerCase()] = line.slice(separator + 1).trim();
          });

          const disposition = parseContentDisposition(headers["content-disposition"]);
          const fieldName = disposition.name;
          if (!fieldName) continue;

          if (disposition.filename !== undefined) {
            file = {
              fieldName,
              fileName: disposition.filename,
              mimeType: String(headers["content-type"] || "").toLowerCase(),
              buffer: content
            };
          } else {
            fields[fieldName] = content.toString("utf8");
          }
        }

        resolve({ fields, file });
      } catch (err) {
        reject(err);
      }
    });
  });
}

async function readUpload(req) {
  const contentType = req.headers["content-type"] || "";

  if (contentType.includes("multipart/form-data")) {
    return readMultipart(req);
  }

  if (req.body?.file_content_base64) {
    return {
      fields: req.body,
      file: {
        fileName: req.body.file_name,
        mimeType: req.body.file_type,
        buffer: Buffer.from(String(req.body.file_content_base64), "base64")
      }
    };
  }

  throw httpError("Передайте файл multipart/form-data", 400);
}

async function getCurrentPatient(userId, client = pool) {
  const result = await client.query(
    "SELECT id, user_id FROM patients WHERE user_id = $1 LIMIT 1",
    [userId]
  );
  return decryptFields(result.rows[0] || null, MEDICAL_RECORD_FIELDS);
}

async function getCurrentDoctor(userId, client = pool) {
  const result = await client.query(
    "SELECT id, user_id FROM doctors WHERE user_id = $1 LIMIT 1",
    [userId]
  );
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
          u.email,
          'Пациент'
        ) AS name,
        COALESCE(NULLIF(p.email, ''), u.email) AS email,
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

async function assertCanReadPatientCard(user, patientId, client = pool) {
  const patient = await loadPatient(patientId, client);
  if (!patient) throw httpError("Пациент не найден", 404);

  if (user.role === "admin") {
    return { patient, doctor: null };
  }

  if (user.role === "patient") {
    const currentPatient = await getCurrentPatient(user.id, client);
    if (currentPatient && Number(currentPatient.id) === Number(patientId)) {
      return { patient, doctor: null };
    }
  }

  if (user.role === "doctor") {
    const doctor = await getCurrentDoctor(user.id, client);
    if (doctor && await doctorHasPatient(doctor.id, patientId, client)) {
      return { patient, doctor };
    }
  }

  throw httpError("Недостаточно прав", 403);
}

async function loadAppointment(appointmentId, client = pool) {
  if (!appointmentId) return null;
  const result = await client.query(
    `
      SELECT id, patient_id, doctor_id, service_id, to_char(date, 'YYYY-MM-DD') AS date, to_char(time, 'HH24:MI') AS time, status
      FROM appointments
      WHERE id = $1
      LIMIT 1
    `,
    [appointmentId]
  );
  return result.rows[0] || null;
}

async function loadMedicalRecord(recordId, client = pool) {
  const result = await client.query(
    `
      SELECT
        mr.id,
        mr.patient_id,
        mr.doctor_id,
        mr.appointment_id,
        mr.complaints,
        mr.diagnosis,
        mr.prescriptions,
        mr.recommendations,
        mr.notes,
        to_char(mr.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
        to_char(mr.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at,
        COALESCE(d.name, du.name, 'Врач') AS doctor_name,
        a.doctor_id AS appointment_doctor_id,
        to_char(a.date, 'YYYY-MM-DD') AS appointment_date,
        to_char(a.time, 'HH24:MI') AS appointment_time,
        COALESCE(a.status, '') AS appointment_status,
        COALESCE(s.name, '') AS service_name
      FROM medical_records mr
      LEFT JOIN doctors d ON d.id = mr.doctor_id
      LEFT JOIN users du ON du.id = d.user_id
      LEFT JOIN appointments a ON a.id = mr.appointment_id
      LEFT JOIN services s ON s.id = a.service_id
      WHERE mr.id = $1
      LIMIT 1
    `,
    [recordId]
  );
  return result.rows[0] || null;
}

function recordIsFilled(record) {
  return Boolean(
    cleanMedicalText(record?.complaints) ||
    cleanMedicalText(record?.diagnosis) ||
    cleanMedicalText(record?.prescriptions) ||
    cleanMedicalText(record?.recommendations) ||
    cleanMedicalText(record?.notes)
  );
}

async function assertCanManageRecord(user, record, client = pool) {
  if (!record) throw httpError("Медицинская запись не найдена", 404);
  if (user.role === "admin") return true;

  if (user.role === "doctor") {
    const doctor = await getCurrentDoctor(user.id, client);
    if (!doctor) throw httpError("Врач не найден", 404);

    if (Number(record.doctor_id) === Number(doctor.id)) return true;
    if (Number(record.appointment_doctor_id) === Number(doctor.id)) return true;
  }

  throw httpError("Недостаточно прав", 403);
}

function medicalRecordPayload(body) {
  return {
    complaints: cleanMedicalText(body.complaints),
    diagnosis: cleanMedicalText(body.diagnosis),
    prescriptions: cleanMedicalText(body.prescriptions),
    recommendations: cleanMedicalText(body.recommendations),
    notes: cleanMedicalText(body.notes)
  };
}

async function getCardData(patientId, context, client = pool) {
  const [records, visits, files, doctors] = await Promise.all([
    client.query(
      `
        SELECT
          mr.id,
          mr.patient_id,
          mr.doctor_id,
          mr.appointment_id,
          mr.complaints,
          mr.diagnosis,
          mr.prescriptions,
          mr.recommendations,
          mr.notes,
          to_char(mr.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
          to_char(mr.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at,
          COALESCE(d.name, du.name, 'Врач') AS doctor_name,
          to_char(a.date, 'YYYY-MM-DD') AS appointment_date,
          to_char(a.time, 'HH24:MI') AS appointment_time,
          COALESCE(a.status, '') AS appointment_status,
          COALESCE(s.name, '') AS service_name
        FROM medical_records mr
        LEFT JOIN doctors d ON d.id = mr.doctor_id
        LEFT JOIN users du ON du.id = d.user_id
        LEFT JOIN appointments a ON a.id = mr.appointment_id
        LEFT JOIN services s ON s.id = a.service_id
        WHERE mr.patient_id = $1
        ORDER BY COALESCE(a.date, mr.created_at::date) DESC, COALESCE(a.time, '00:00'::time) DESC, mr.created_at DESC
      `,
      [patientId]
    ),
    client.query(
      `
        SELECT
          a.id AS appointment_id,
          a.patient_id,
          a.doctor_id,
          a.service_id,
          to_char(a.date, 'YYYY-MM-DD') AS date,
          to_char(a.time, 'HH24:MI') AS time,
          COALESCE(a.status, 'active') AS status,
          COALESCE(d.name, 'Врач') AS doctor_name,
          COALESCE(d.specialization, '') AS doctor_specialization,
          COALESCE(s.name, 'Услуга') AS service_name,
          mr.id AS medical_record_id,
          mr.complaints,
          mr.diagnosis,
          mr.prescriptions,
          mr.recommendations,
          mr.notes,
          to_char(mr.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS record_created_at,
          to_char(mr.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS record_updated_at
        FROM appointments a
        LEFT JOIN doctors d ON d.id = a.doctor_id
        LEFT JOIN services s ON s.id = a.service_id
        LEFT JOIN LATERAL (
          SELECT *
          FROM medical_records record
          WHERE record.appointment_id = a.id
          ORDER BY record.updated_at DESC, record.id DESC
          LIMIT 1
        ) mr ON true
        WHERE a.patient_id = $1
        ORDER BY a.date DESC, a.time DESC, a.id DESC
      `,
      [patientId]
    ),
    client.query(
      `
        SELECT
          mf.id,
          mf.patient_id,
          mf.medical_record_id,
          mf.uploaded_by_user_id,
          mf.file_name,
          mf.file_url,
          mf.file_type,
          mf.file_size::bigint AS file_size,
          mf.description,
          to_char(mf.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
          COALESCE(u.name, u.email, 'Пользователь') AS uploaded_by_name
        FROM medical_files mf
        LEFT JOIN users u ON u.id = mf.uploaded_by_user_id
        WHERE mf.patient_id = $1
        ORDER BY mf.created_at DESC, mf.id DESC
      `,
      [patientId]
    ),
    context.user.role === "admin"
      ? client.query("SELECT id, name, specialization FROM doctors ORDER BY name ASC")
      : Promise.resolve({ rows: [] })
  ]);

  return {
    patient: context.patient,
    records: decryptRows(records.rows, MEDICAL_RECORD_FIELDS),
    visits: decryptRows(visits.rows, MEDICAL_RECORD_FIELDS),
    files: files.rows,
    doctors: doctors.rows,
    permissions: {
      can_add_record: context.user.role === "admin" || context.user.role === "doctor",
      can_edit_records: context.user.role === "admin" || context.user.role === "doctor",
      can_delete_records: context.user.role === "admin" || context.user.role === "doctor",
      can_upload_files: ["admin", "doctor", "patient"].includes(context.user.role),
      can_delete_files: ["admin", "doctor", "patient"].includes(context.user.role),
      role: context.user.role
    }
  };
}

async function resolvePatientIdForCurrentUser(user, requestedPatientId, client = pool) {
  if (user.role === "patient") {
    const patient = await getCurrentPatient(user.id, client);
    if (!patient) throw httpError("Профиль пациента не найден", 404);
    if (requestedPatientId && Number(requestedPatientId) !== Number(patient.id)) {
      throw httpError("Недостаточно прав", 403);
    }
    return patient.id;
  }

  return requirePositiveInt(requestedPatientId, "Некорректный пациент");
}

async function resolveRecordDoctor(user, body, appointment, patientId, client) {
  if (user.role === "doctor") {
    const doctor = await getCurrentDoctor(user.id, client);
    if (!doctor) throw httpError("Врач не найден", 404);

    if (appointment && Number(appointment.doctor_id) !== Number(doctor.id)) {
      throw httpError("Недостаточно прав", 403);
    }

    if (!appointment && !await doctorHasPatient(doctor.id, patientId, client)) {
      throw httpError("Недостаточно прав", 403);
    }

    return doctor.id;
  }

  if (user.role === "admin") {
    const explicitDoctorId = toPositiveInt(body.doctor_id);
    if (explicitDoctorId) {
      const doctor = await client.query("SELECT id FROM doctors WHERE id = $1 LIMIT 1", [explicitDoctorId]);
      if (!doctor.rows.length) throw httpError("Врач не найден", 404);
      return explicitDoctorId;
    }

    return appointment?.doctor_id || null;
  }

  throw httpError("Недостаточно прав", 403);
}

async function createOrUpdateRecord(req, res) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    if (!["admin", "doctor"].includes(req.user.role)) {
      throw httpError("Недостаточно прав", 403);
    }

    const patientId = requirePositiveInt(req.body.patient_id, "Некорректный пациент");
    await assertCanReadPatientCard(req.user, patientId, client);

    const appointmentId = toPositiveInt(req.body.appointment_id);
    const appointment = appointmentId ? await loadAppointment(appointmentId, client) : null;
    if (appointmentId && !appointment) throw httpError("Запись на приём не найдена", 404);
    if (appointment && Number(appointment.patient_id) !== Number(patientId)) {
      throw httpError("Запись на приём относится к другому пациенту", 400);
    }

    const doctorId = await resolveRecordDoctor(req.user, req.body, appointment, patientId, client);
    const payload = medicalRecordPayload(req.body);

    if (!recordIsFilled(payload)) {
      throw httpError("Заполните хотя бы одно поле медицинской записи", 400);
    }

    const encryptedPayload = encryptFields(payload, MEDICAL_RECORD_FIELDS);

    let existing = null;
    if (appointmentId) {
      const existingResult = await client.query(
        "SELECT id FROM medical_records WHERE appointment_id = $1 ORDER BY id DESC LIMIT 1",
        [appointmentId]
      );
      existing = existingResult.rows[0] || null;
    }

    let recordId;
    if (existing) {
      const updated = await client.query(
        `
          UPDATE medical_records
          SET doctor_id = COALESCE($1, doctor_id),
              complaints = $2,
              diagnosis = $3,
              prescriptions = $4,
              recommendations = $5,
              notes = $6,
              updated_at = NOW()
          WHERE id = $7
          RETURNING id
        `,
        [
          doctorId,
          encryptedPayload.complaints,
          encryptedPayload.diagnosis,
          encryptedPayload.prescriptions,
          encryptedPayload.recommendations,
          encryptedPayload.notes,
          existing.id
        ]
      );
      recordId = updated.rows[0].id;
    } else {
      const created = await client.query(
        `
          INSERT INTO medical_records (
            patient_id,
            doctor_id,
            appointment_id,
            complaints,
            diagnosis,
            prescriptions,
            recommendations,
            notes
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          RETURNING id
        `,
        [
          patientId,
          doctorId,
          appointmentId || null,
          encryptedPayload.complaints,
          encryptedPayload.diagnosis,
          encryptedPayload.prescriptions,
          encryptedPayload.recommendations,
          encryptedPayload.notes
        ]
      );
      recordId = created.rows[0].id;
    }

    await recordAuditLog(client, req, {
      action: existing ? "medical_record.updated" : "medical_record.created",
      entityType: "medical_record",
      entityId: recordId,
      details: { patient_id: patientId, doctor_id: doctorId, appointment_id: appointmentId || null }
    });

    const record = await loadMedicalRecord(recordId, client);
    await client.query("COMMIT");
    res.status(existing ? 200 : 201).json(record);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "MEDICAL RECORD SAVE ERROR:");
  } finally {
    client.release();
  }
}

router.get("/patients/:id/medical-card", async (req, res) => {
  try {
    if (req.user.role !== "admin") throw httpError("Недостаточно прав", 403);
    const patientId = requirePositiveInt(req.params.id, "Некорректный пациент");
    const context = await assertCanReadPatientCard(req.user, patientId);
    res.json(await getCardData(patientId, { ...context, user: req.user }));
  } catch (err) {
    sendRouteError(res, err, "ADMIN MEDICAL CARD ERROR:");
  }
});

router.get("/patient/medical-card", async (req, res) => {
  try {
    if (req.user.role !== "patient") throw httpError("Недостаточно прав", 403);
    const patient = await getCurrentPatient(req.user.id);
    if (!patient) throw httpError("Профиль пациента не найден", 404);
    const context = await assertCanReadPatientCard(req.user, patient.id);
    res.json(await getCardData(patient.id, { ...context, user: req.user }));
  } catch (err) {
    sendRouteError(res, err, "PATIENT MEDICAL CARD ERROR:");
  }
});

router.get("/doctor/patients/:id/medical-card", async (req, res) => {
  try {
    if (req.user.role !== "doctor") throw httpError("Недостаточно прав", 403);
    const patientId = requirePositiveInt(req.params.id, "Некорректный пациент");
    const context = await assertCanReadPatientCard(req.user, patientId);
    res.json(await getCardData(patientId, { ...context, user: req.user }));
  } catch (err) {
    sendRouteError(res, err, "DOCTOR MEDICAL CARD ERROR:");
  }
});

router.post("/medical-records", createOrUpdateRecord);

router.put("/medical-records/:id", async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const recordId = requirePositiveInt(req.params.id, "Некорректная медицинская запись");
    const existing = await loadMedicalRecord(recordId, client);
    await assertCanManageRecord(req.user, existing, client);

    const payload = medicalRecordPayload(req.body);
    if (!recordIsFilled(payload)) {
      throw httpError("Заполните хотя бы одно поле медицинской записи", 400);
    }
    const encryptedPayload = encryptFields(payload, MEDICAL_RECORD_FIELDS);

    await client.query(
      `
        UPDATE medical_records
        SET complaints = $1,
            diagnosis = $2,
            prescriptions = $3,
            recommendations = $4,
            notes = $5,
            updated_at = NOW()
        WHERE id = $6
      `,
      [
        encryptedPayload.complaints,
        encryptedPayload.diagnosis,
        encryptedPayload.prescriptions,
        encryptedPayload.recommendations,
        encryptedPayload.notes,
        recordId
      ]
    );

    await recordAuditLog(client, req, {
      action: "medical_record.updated",
      entityType: "medical_record",
      entityId: recordId,
      details: { patient_id: existing.patient_id }
    });

    const record = await loadMedicalRecord(recordId, client);
    await client.query("COMMIT");
    res.json(record);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "MEDICAL RECORD UPDATE ERROR:");
  } finally {
    client.release();
  }
});

router.delete("/medical-records/:id", async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const recordId = requirePositiveInt(req.params.id, "Некорректная медицинская запись");
    const existing = await loadMedicalRecord(recordId, client);
    await assertCanManageRecord(req.user, existing, client);

    await client.query("DELETE FROM medical_records WHERE id = $1", [recordId]);
    await recordAuditLog(client, req, {
      action: "medical_record.deleted",
      entityType: "medical_record",
      entityId: recordId,
      details: { patient_id: existing.patient_id }
    });

    await client.query("COMMIT");
    res.json({ message: "Удалено" });
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "MEDICAL RECORD DELETE ERROR:");
  } finally {
    client.release();
  }
});

async function loadMedicalFile(fileId, client = pool) {
  const result = await client.query(
    `
      SELECT
        id,
        patient_id,
        medical_record_id,
        uploaded_by_user_id,
        file_name,
        file_url,
        file_type,
        file_size,
        description,
        storage_name,
        created_at
      FROM medical_files
      WHERE id = $1
      LIMIT 1
    `,
    [fileId]
  );
  return result.rows[0] || null;
}

function storagePath(storageName) {
  const target = path.resolve(UPLOAD_DIR, String(storageName || ""));
  const root = path.resolve(UPLOAD_DIR);
  if (!target.startsWith(root + path.sep)) throw httpError("Файл недоступен", 404);
  return target;
}

router.post("/medical-files", async (req, res) => {
  const client = await pool.connect();
  let writtenPath = null;

  try {
    const upload = await readUpload(req);
    const patientId = await resolvePatientIdForCurrentUser(req.user, upload.fields.patient_id, client);
    const context = await assertCanReadPatientCard(req.user, patientId, client);

    const recordId = toPositiveInt(upload.fields.medical_record_id);
    if (recordId) {
      const record = await loadMedicalRecord(recordId, client);
      if (!record || Number(record.patient_id) !== Number(patientId)) {
        throw httpError("Медицинская запись не найдена", 404);
      }
    }

    const file = validateUploadFile(upload.file);
    await fs.mkdir(UPLOAD_DIR, { recursive: true });
    const storageName = `${crypto.randomUUID()}${file.extension}`;
    writtenPath = storagePath(storageName);
    await fs.writeFile(writtenPath, file.buffer, { flag: "wx" });

    await client.query("BEGIN");
    const inserted = await client.query(
      `
        INSERT INTO medical_files (
          patient_id,
          medical_record_id,
          uploaded_by_user_id,
          file_name,
          file_url,
          file_type,
          file_size,
          description,
          storage_name
        )
        VALUES ($1, $2, $3, $4, '', $5, $6, $7, $8)
        RETURNING id
      `,
      [
        patientId,
        recordId || null,
        req.user.id,
        file.fileName,
        file.fileType,
        file.fileSize,
        cleanMedicalText(upload.fields.description, DESCRIPTION_LIMIT),
        storageName
      ]
    );

    const fileId = inserted.rows[0].id;
    await client.query(
      "UPDATE medical_files SET file_url = $1 WHERE id = $2",
      [`/medical-files/${fileId}/download`, fileId]
    );
    await recordAuditLog(client, req, {
      action: "medical_file.uploaded",
      entityType: "medical_file",
      entityId: fileId,
      details: { patient_id: patientId, medical_record_id: recordId || null, file_type: file.fileType }
    });

    const created = await loadMedicalFile(fileId, client);
    await client.query("COMMIT");
    res.status(201).json(created);
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // transaction may not have started
    }
    if (writtenPath) {
      await fs.unlink(writtenPath).catch(() => {});
    }
    sendRouteError(res, err, "MEDICAL FILE UPLOAD ERROR:");
  } finally {
    client.release();
  }
});

router.get("/medical-files/:id/download", async (req, res) => {
  try {
    const fileId = requirePositiveInt(req.params.id, "Некорректный файл");
    const file = await loadMedicalFile(fileId);
    if (!file) throw httpError("Файл не найден", 404);
    await assertCanReadPatientCard(req.user, file.patient_id);

    const target = storagePath(file.storage_name);
    await fs.access(target);

    const encodedName = encodeURIComponent(file.file_name || "medical-file");
    const disposition = file.file_type.startsWith("image/") || file.file_type === "application/pdf"
      ? "inline"
      : "attachment";

    res.setHeader("Content-Type", file.file_type);
    res.setHeader("Content-Length", String(file.file_size || 0));
    res.setHeader("Content-Disposition", `${disposition}; filename*=UTF-8''${encodedName}`);
    res.sendFile(target);
  } catch (err) {
    sendRouteError(res, err, "MEDICAL FILE DOWNLOAD ERROR:");
  }
});

router.delete("/medical-files/:id", async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const fileId = requirePositiveInt(req.params.id, "Некорректный файл");
    const file = await loadMedicalFile(fileId, client);
    if (!file) throw httpError("Файл не найден", 404);

    const context = await assertCanReadPatientCard(req.user, file.patient_id, client);
    if (req.user.role === "patient" && Number(file.uploaded_by_user_id) !== Number(req.user.id)) {
      throw httpError("Недостаточно прав", 403);
    }

    await client.query("DELETE FROM medical_files WHERE id = $1", [fileId]);
    await recordAuditLog(client, req, {
      action: "medical_file.deleted",
      entityType: "medical_file",
      entityId: fileId,
      details: { patient_id: context.patient.id }
    });

    await client.query("COMMIT");
    if (file.storage_name) {
      await fs.unlink(storagePath(file.storage_name)).catch(() => {});
    }
    res.json({ message: "Удалено" });
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "MEDICAL FILE DELETE ERROR:");
  } finally {
    client.release();
  }
});

module.exports = router;
