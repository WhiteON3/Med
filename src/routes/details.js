const express = require("express");
const router = express.Router();
const pool = require("../db");
const { authMiddleware } = require("../middleware/auth");
const { getAppointmentHistory } = require("../utils/appointmentHistory");
const { getPaymentById, getPaymentHistory, paymentSelect } = require("../utils/payments");
const { sendSafeError } = require("../utils/security");

router.use(authMiddleware);

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function sendError(res, err, fallback = "Ошибка сервера") {
  return sendSafeError(res, err, "Ошибка сервера", fallback);
}

function positiveId(value, label = "Некорректный ID") {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw httpError(label, 400);
  return id;
}

async function getCurrentPatient(userId, client = pool) {
  const result = await client.query(
    `
      SELECT p.id, p.user_id
      FROM patients p
      WHERE p.user_id = $1
      LIMIT 1
    `,
    [userId]
  );

  return result.rows[0] || null;
}

async function getCurrentDoctor(userId, client = pool) {
  const result = await client.query(
    `
      SELECT d.id, d.user_id
      FROM doctors d
      WHERE d.user_id = $1
      LIMIT 1
    `,
    [userId]
  );

  return result.rows[0] || null;
}

async function doctorHasPatient(doctorUserId, patientId) {
  if (!patientId) return false;
  const result = await pool.query(
    `
      SELECT 1
      FROM appointments a
      JOIN doctors d ON d.id = a.doctor_id
      WHERE d.user_id = $1
        AND a.patient_id = $2
      LIMIT 1
    `,
    [doctorUserId, patientId]
  );

  return result.rows.length > 0;
}

async function loadPatientDetails(id) {
  const result = await pool.query(
    `
      SELECT
        p.id,
        p.id AS patient_id,
        u.id AS user_id,
        COALESCE(
          NULLIF(TRIM(CONCAT_WS(' ', NULLIF(u.first_name, ''), NULLIF(u.last_name, ''))), ''),
          NULLIF(TRIM(p.name), ''),
          NULLIF(TRIM(u.name), ''),
          u.email,
          'Пациент'
        ) AS name,
        COALESCE(NULLIF(u.first_name, ''), split_part(TRIM(COALESCE(u.name, p.name, '')), ' ', 1)) AS first_name,
        COALESCE(NULLIF(u.last_name, ''), NULLIF(TRIM(regexp_replace(TRIM(COALESCE(u.name, p.name, '')), '^\\S+\\s*', '')), '')) AS last_name,
        COALESCE(NULLIF(p.email, ''), u.email) AS email,
        COALESCE(NULLIF(p.phone, ''), u.phone, '') AS phone,
        to_char(u.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
        COALESCE(p.age, DATE_PART('year', AGE(u.date_of_birth))::int) AS age,
        COALESCE(p.diagnosis, '') AS diagnosis,
        COALESCE(p.notes, '') AS notes,
        COALESCE(p.status, 'active') AS status,
        to_char(COALESCE(p.created_at, u.created_at), 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
        to_char(COALESCE(p.updated_at, p.created_at, u.created_at), 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at,
        u.role
      FROM patients p
      JOIN users u ON u.id = p.user_id
      WHERE p.id = $1
      LIMIT 1
    `,
    [id]
  );

  if (result.rows[0]) return result.rows[0];

  const userResult = await pool.query(
    `
      SELECT
        NULL::integer AS id,
        NULL::integer AS patient_id,
        u.id AS user_id,
        COALESCE(
          NULLIF(TRIM(CONCAT_WS(' ', NULLIF(u.first_name, ''), NULLIF(u.last_name, ''))), ''),
          NULLIF(TRIM(u.name), ''),
          u.email,
          'Пациент'
        ) AS name,
        COALESCE(NULLIF(u.first_name, ''), split_part(TRIM(COALESCE(u.name, '')), ' ', 1)) AS first_name,
        COALESCE(NULLIF(u.last_name, ''), NULLIF(TRIM(regexp_replace(TRIM(COALESCE(u.name, '')), '^\\S+\\s*', '')), '')) AS last_name,
        u.email,
        COALESCE(u.phone, '') AS phone,
        to_char(u.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
        DATE_PART('year', AGE(u.date_of_birth))::int AS age,
        '' AS diagnosis,
        '' AS notes,
        'active' AS status,
        to_char(u.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
        to_char(u.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at,
        u.role
      FROM users u
      WHERE u.id = $1
        AND u.role = 'patient'
      LIMIT 1
    `,
    [id]
  );

  return userResult.rows[0] || null;
}

async function loadPatientAppointments(patientId) {
  if (!patientId) return [];
  const result = await pool.query(
    `
      SELECT
        a.id,
        a.patient_id,
        a.doctor_id,
        a.service_id,
        to_char(a.date, 'YYYY-MM-DD') AS date,
        to_char(a.time, 'HH24:MI') AS time,
        COALESCE(a.status, 'active') AS status,
        COALESCE(a.comment, '') AS comment,
        COALESCE(d.name, 'Врач') AS doctor_name,
        COALESCE(d.specialization, '') AS doctor_specialization,
        COALESCE(s.name, 'Услуга') AS service_name
      FROM appointments a
      LEFT JOIN doctors d ON d.id = a.doctor_id
      LEFT JOIN services s ON s.id = a.service_id
      WHERE a.patient_id = $1
      ORDER BY a.date DESC, a.time DESC, a.id DESC
    `,
    [patientId]
  );

  return result.rows;
}

async function loadPatientPayments(patientId) {
  if (!patientId) return [];
  const result = await pool.query(
    paymentSelect("WHERE p.patient_id = $1", "ORDER BY p.created_at DESC, p.id DESC"),
    [patientId]
  );

  return result.rows;
}

router.get("/patients/:id", async (req, res) => {
  try {
    const id = positiveId(req.params.id);
    const patient = await loadPatientDetails(id);
    if (!patient) throw httpError("Пациент не найден", 404);

    const role = req.user.role;
    const patientId = patient.patient_id || patient.id;
    const ownsPatient = Number(patient.user_id) === Number(req.user.id);
    const doctorAllowed = role === "doctor" && await doctorHasPatient(req.user.id, patientId);

    if (role !== "admin" && !ownsPatient && !doctorAllowed) {
      throw httpError("Недостаточно прав", 403);
    }

    const appointments = await loadPatientAppointments(patientId);
    const payments = role === "doctor" ? [] : await loadPatientPayments(patientId);

    res.json({
      patient,
      appointments,
      payments,
      can_edit: role === "admin",
      payments_visible: role !== "doctor"
    });
  } catch (err) {
    sendError(res, err, "GET PATIENT DETAILS ERROR:");
  }
});

router.get("/doctors/:id", async (req, res) => {
  try {
    const id = positiveId(req.params.id);
    const result = await pool.query(
      `
        SELECT
          d.id,
          d.user_id,
          COALESCE(NULLIF(d.name, ''), u.name, 'Врач') AS name,
          COALESCE(NULLIF(u.first_name, ''), split_part(TRIM(COALESCE(u.name, d.name, '')), ' ', 1)) AS first_name,
          COALESCE(NULLIF(u.last_name, ''), NULLIF(TRIM(regexp_replace(TRIM(COALESCE(u.name, d.name, '')), '^\\S+\\s*', '')), '')) AS last_name,
          COALESCE(NULLIF(d.email, ''), u.email) AS email,
          COALESCE(d.specialization, '') AS specialization,
          COALESCE(d.experience, 0)::int AS experience,
          COALESCE(d.status, 'active') AS status,
          COALESCE(d.is_active, true) AS is_active,
          COALESCE(d.availability_status, 'active') AS availability_status,
          to_char(d.inactive_until, 'YYYY-MM-DD') AS inactive_until,
          COALESCE(d.inactive_reason, '') AS inactive_reason,
          to_char(d.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
          to_char(d.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at
        FROM doctors d
        LEFT JOIN users u ON u.id = d.user_id
        WHERE d.id = $1
        LIMIT 1
      `,
      [id]
    );

    const doctor = result.rows[0];
    if (!doctor) throw httpError("Врач не найден", 404);
    if (req.user.role !== "admin" && !(req.user.role === "doctor" && Number(doctor.user_id) === Number(req.user.id))) {
      throw httpError("Недостаточно прав", 403);
    }

    const [services, schedule, patients] = await Promise.all([
      pool.query(
        `
          SELECT s.id, s.name, s.category, s.price::float AS price, COALESCE(s.currency, 'RUB') AS currency, COALESCE(s.status, 'active') AS status
          FROM doctor_services ds
          JOIN services s ON s.id = ds.service_id
          WHERE ds.doctor_id = $1
          ORDER BY s.category NULLS LAST, s.name ASC
        `,
        [doctor.id]
      ),
      pool.query(
        `
          SELECT
            a.id,
            a.patient_id,
            a.service_id,
            to_char(a.date, 'YYYY-MM-DD') AS date,
            to_char(a.time, 'HH24:MI') AS time,
            COALESCE(a.status, 'active') AS status,
            COALESCE(p.name, pu.name, p.email, pu.email, 'Пациент') AS patient_name,
            COALESCE(s.name, 'Услуга') AS service_name
          FROM appointments a
          LEFT JOIN patients p ON p.id = a.patient_id
          LEFT JOIN users pu ON pu.id = p.user_id
          LEFT JOIN services s ON s.id = a.service_id
          WHERE a.doctor_id = $1
          ORDER BY a.date DESC, a.time DESC, a.id DESC
        `,
        [doctor.id]
      ),
      pool.query(
        `
          SELECT
            p.id,
            COALESCE(p.name, u.name, p.email, u.email, 'Пациент') AS name,
            COALESCE(p.email, u.email, '') AS email,
            COUNT(a.id)::int AS visits,
            to_char(MAX(a.date), 'YYYY-MM-DD') AS last_visit
          FROM appointments a
          JOIN patients p ON p.id = a.patient_id
          LEFT JOIN users u ON u.id = p.user_id
          WHERE a.doctor_id = $1
          GROUP BY p.id, u.name, u.email
          ORDER BY MAX(a.date) DESC NULLS LAST, p.id DESC
        `,
        [doctor.id]
      )
    ]);

    res.json({
      doctor,
      services: services.rows,
      schedule: schedule.rows,
      patients: patients.rows,
      can_edit: req.user.role === "admin" || Number(doctor.user_id) === Number(req.user.id)
    });
  } catch (err) {
    sendError(res, err, "GET DOCTOR DETAILS ERROR:");
  }
});

router.get("/appointments/:id", async (req, res) => {
  try {
    const id = positiveId(req.params.id);
    const result = await pool.query(
      `
        SELECT
          a.id,
          a.patient_id,
          a.doctor_id,
          a.service_id,
          to_char(a.date, 'YYYY-MM-DD') AS date,
          to_char(a.time, 'HH24:MI') AS time,
          COALESCE(a.status, 'active') AS status,
          COALESCE(a.comment, '') AS comment,
          to_char(a.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at,
          to_char(a.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at,
          p.user_id AS patient_user_id,
          d.user_id AS doctor_user_id,
          COALESCE(p.name, pu.name, p.email, pu.email, 'Пациент') AS patient_name,
          COALESCE(p.email, pu.email, '') AS patient_email,
          COALESCE(d.name, 'Врач') AS doctor_name,
          COALESCE(d.specialization, '') AS doctor_specialization,
          COALESCE(d.email, du.email, '') AS doctor_email,
          COALESCE(s.name, 'Услуга') AS service_name,
          s.price::float AS service_price,
          COALESCE(s.currency, 'RUB') AS service_currency,
          COALESCE(s.duration, 30)::int AS service_duration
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

    const appointment = result.rows[0];
    if (!appointment) throw httpError("Запись не найдена", 404);

    const isPatientOwner = Number(appointment.patient_user_id) === Number(req.user.id);
    const isDoctorOwner = Number(appointment.doctor_user_id) === Number(req.user.id);
    if (req.user.role !== "admin" && !isPatientOwner && !isDoctorOwner) {
      throw httpError("Недостаточно прав", 403);
    }

    const history = await getAppointmentHistory(id);
    let linkedPayment = null;
    let paymentVisible = false;

    if (req.user.role === "admin" || isPatientOwner) {
      const paymentRows = await pool.query(
        paymentSelect("WHERE p.appointment_id = $1", "ORDER BY p.created_at DESC, p.id DESC LIMIT 1"),
        [id]
      );
      linkedPayment = paymentRows.rows[0] || null;
      paymentVisible = true;
    }

    const medicalRecordRows = await pool.query(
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
          COALESCE(d.name, du.name, 'Врач') AS doctor_name
        FROM medical_records mr
        LEFT JOIN doctors d ON d.id = mr.doctor_id
        LEFT JOIN users du ON du.id = d.user_id
        WHERE mr.appointment_id = $1
        ORDER BY mr.updated_at DESC, mr.id DESC
        LIMIT 1
      `,
      [id]
    );
    const medicalRecord = medicalRecordRows.rows[0] || null;

    const medicalFilesRows = medicalRecord
      ? await pool.query(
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
            WHERE mf.medical_record_id = $1
            ORDER BY mf.created_at DESC, mf.id DESC
          `,
          [medicalRecord.id]
        )
      : { rows: [] };

    res.json({
      appointment,
      linked_payment: linkedPayment,
      payment_visible: paymentVisible,
      medical_record: medicalRecord,
      medical_files: medicalFilesRows.rows,
      history,
      permissions: {
        can_edit: req.user.role === "admin" || isDoctorOwner,
        can_cancel: req.user.role === "admin" || isDoctorOwner || isPatientOwner,
        can_complete: req.user.role === "admin" || isDoctorOwner,
        can_manage_medical_record: req.user.role === "admin" || isDoctorOwner,
        can_upload_medical_file: req.user.role === "admin" || isDoctorOwner || isPatientOwner
      }
    });
  } catch (err) {
    sendError(res, err, "GET APPOINTMENT DETAILS ERROR:");
  }
});

router.get("/payments/:id", async (req, res) => {
  try {
    const id = positiveId(req.params.id);
    if (req.user.role === "doctor") {
      throw httpError("Недостаточно прав", 403);
    }

    const payment = await getPaymentById(id);
    if (!payment) throw httpError("Платёж не найден", 404);

    if (req.user.role === "patient") {
      const patient = await getCurrentPatient(req.user.id);
      if (!patient || Number(payment.patient_id) !== Number(patient.id)) {
        throw httpError("Недостаточно прав", 403);
      }
    }

    const history = await getPaymentHistory(id);
    res.json({
      payment,
      history,
      permissions: {
        can_pay: req.user.role === "patient" && payment.status === "pending",
        can_change_status: req.user.role === "admin",
        can_view_admin_fields: req.user.role === "admin"
      }
    });
  } catch (err) {
    sendError(res, err, "GET PAYMENT DETAILS ERROR:");
  }
});

module.exports = router;
