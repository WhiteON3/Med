const express = require("express");
const router = express.Router();
const pool = require("../db");
const { authMiddleware, checkRole } = require("../middleware/auth");
const { appointmentSelect } = require("./appointments");
const {
  loadAppointment,
  validateAppointment
} = require("../utils/appointmentValidation");
const {
  cancelPendingPaymentsForAppointment,
  createPaymentForAppointment,
  syncPendingPaymentForAppointment
} = require("../utils/payments");
const { recordAppointmentHistory } = require("../utils/appointmentHistory");
const {
  refreshExpiredDoctorAvailability,
  updateDoctorAvailability,
  withAvailabilityLabel
} = require("../utils/doctorAvailability");
const {
  absenceFutureConflicts,
  createAbsence,
  createBreak,
  createOrUpdateException,
  deleteAbsence,
  deleteBreak,
  deleteException,
  futureConflicts,
  loadDoctorSchedule,
  normalizeAbsencePayload,
  saveDoctorWorkingHours,
  updateAbsence,
  updateBreak
} = require("../utils/doctorSchedule");
const { recordAuditLog } = require("../utils/auditLog");
const {
  notifyAppointmentCancelled,
  notifyAppointmentCompleted,
  notifyAppointmentCreated,
  notifyPaymentCreatedForAdmins
} = require("../utils/notifications");
const {
  assertInSet,
  cleanText,
  httpError,
  isIsoDate,
  limitOffset,
  requirePositiveInt,
  searchLike,
  sendSafeError,
  toPositiveInt
} = require("../utils/security");

router.use(authMiddleware, checkRole("doctor"));

const DOCTOR_STATUSES = new Set(["active", "inactive"]);

function sendRouteError(res, err, fallback = "Ошибка сервера") {
  return sendSafeError(res, err, "Ошибка сервера", fallback);
}

function optionalId(value, label) {
  if (value === undefined || value === null || value === "" || value === "all") return null;
  const id = toPositiveInt(value);
  if (!id) throw httpError(label, 400);
  return id;
}

async function getCurrentDoctor(userId) {
  await refreshExpiredDoctorAvailability();

  const result = await pool.query(
    `SELECT
       d.*,
       to_char(d.inactive_until, 'YYYY-MM-DD') AS inactive_until,
       COALESCE(NULLIF(TRIM(d.name), ''), u.name) AS display_name,
       COALESCE(NULLIF(TRIM(d.email), ''), u.email) AS display_email,
       COALESCE(NULLIF(u.first_name, ''), split_part(TRIM(COALESCE(u.name, d.name, '')), ' ', 1)) AS first_name,
       COALESCE(NULLIF(u.last_name, ''), NULLIF(TRIM(regexp_replace(TRIM(COALESCE(u.name, d.name, '')), '^\\S+\\s*', '')), '')) AS last_name,
       to_char(u.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
       u.name AS user_name,
       u.email AS user_email,
       u.role AS role
     FROM doctors d
     JOIN users u ON u.id = d.user_id
     WHERE d.user_id = $1
     LIMIT 1`,
    [userId]
  );

  return result.rows[0] || null;
}

router.get("/profile", async (req, res) => {
  try {
    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      return res.status(404).json({ error: "Врач не найден" });
    }

    const decorated = withAvailabilityLabel(doctor);

    res.json({
      id: doctor.id,
      name: doctor.display_name || "",
      first_name: doctor.first_name || "",
      last_name: doctor.last_name || "",
      date_of_birth: doctor.date_of_birth || null,
      email: doctor.display_email || "",
      role: doctor.role || "doctor",
      specialization: doctor.specialization || "",
      experience: Number(doctor.experience || 0),
      status: doctor.status || "active",
      is_active: decorated.is_active,
      availability_status: decorated.availability_status,
      inactive_until: decorated.inactive_until,
      inactive_reason: doctor.inactive_reason || "",
      availability_label: decorated.availability_label
    });
  } catch (err) {
    sendRouteError(res, err, "DOCTOR PROFILE ERROR:");
  }
});

router.put("/profile", async (req, res) => {
  const client = await pool.connect();

  try {
    const specialization = req.body.specialization === undefined
      ? undefined
      : cleanText(req.body.specialization, { max: 120 });
    const experience = req.body.experience === undefined || req.body.experience === ""
      ? undefined
      : Number(req.body.experience);
    const status = req.body.status === undefined
      ? undefined
      : assertInSet(req.body.status, DOCTOR_STATUSES, "Некорректный статус врача");

    if (experience !== undefined && (!Number.isInteger(experience) || experience < 0 || experience > 80)) {
      return res.status(400).json({ error: "Стаж должен быть числом от 0 до 80" });
    }

    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      return res.status(404).json({ error: "Врач не найден" });
    }

    await client.query("BEGIN");

    const result = await client.query(
      `UPDATE doctors
       SET specialization = COALESCE($1, specialization),
           experience = COALESCE($2, experience),
           status = COALESCE($3, status),
           updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [
        specialization || null,
        experience === undefined ? null : experience,
        status || null,
        doctor.id
      ]
    );

    await recordAuditLog(client, req, {
      action: "doctor.profile_updated",
      entityType: "doctor",
      entityId: doctor.id,
      details: { status: status || doctor.status }
    });

    await client.query("COMMIT");
    res.json(result.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR PROFILE UPDATE ERROR:");
  } finally {
    client.release();
  }
});

router.put("/availability", async (req, res) => {
  try {
    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      return res.status(404).json({ error: "Врач не найден" });
    }

    const updated = await updateDoctorAvailability(doctor.id, req.body);
    await recordAuditLog(pool, req, {
      action: "doctor.availability_changed",
      entityType: "doctor",
      entityId: doctor.id,
      details: {
        availability_status: updated.availability_status,
        inactive_until: updated.inactive_until
      }
    });
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, "DOCTOR AVAILABILITY UPDATE ERROR:");
  }
});

router.get("/schedule-settings", async (req, res) => {
  try {
    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      return res.status(404).json({ error: "Врач не найден" });
    }

    const schedule = await loadDoctorSchedule(doctor.id);
    res.json(schedule);
  } catch (err) {
    sendRouteError(res, err, "DOCTOR SCHEDULE SETTINGS ERROR:");
  }
});

router.put("/schedule-settings", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      return res.status(404).json({ error: "Врач не найден" });
    }

    await client.query("BEGIN");

    if (req.body.working_hours !== undefined) {
      await saveDoctorWorkingHours(doctor.id, req.body.working_hours, client);
    }

    if (
      req.body.availability_status !== undefined ||
      req.body.is_active !== undefined ||
      req.body.inactive_until !== undefined ||
      req.body.inactive_reason !== undefined
    ) {
      await updateDoctorAvailability(doctor.id, req.body, client);
    }

    const conflicts = await futureConflicts(doctor.id, client);
    await recordAuditLog(client, req, {
      action: "doctor.schedule_updated",
      entityType: "doctor",
      entityId: doctor.id,
      details: { conflicts: conflicts.length }
    });
    const schedule = await loadDoctorSchedule(doctor.id, client);
    await client.query("COMMIT");
    res.json({ ...schedule, conflicts });
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR SCHEDULE SETTINGS UPDATE ERROR:");
  } finally {
    client.release();
  }
});

router.post("/breaks", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctor = await getCurrentDoctor(req.user.id);
    if (!doctor) return res.status(404).json({ error: "Врач не найден" });

    await client.query("BEGIN");
    await createBreak(doctor.id, req.body, client);
    const schedule = await loadDoctorSchedule(doctor.id, client);
    await client.query("COMMIT");
    res.status(201).json(schedule);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR BREAK CREATE ERROR:");
  } finally {
    client.release();
  }
});

router.put("/breaks/:breakId", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctor = await getCurrentDoctor(req.user.id);
    if (!doctor) return res.status(404).json({ error: "Врач не найден" });

    await client.query("BEGIN");
    await updateBreak(doctor.id, req.params.breakId, req.body, client);
    const schedule = await loadDoctorSchedule(doctor.id, client);
    await client.query("COMMIT");
    res.json(schedule);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR BREAK UPDATE ERROR:");
  } finally {
    client.release();
  }
});

router.delete("/breaks/:breakId", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctor = await getCurrentDoctor(req.user.id);
    if (!doctor) return res.status(404).json({ error: "Врач не найден" });

    await client.query("BEGIN");
    await deleteBreak(doctor.id, req.params.breakId, client);
    const schedule = await loadDoctorSchedule(doctor.id, client);
    await client.query("COMMIT");
    res.json(schedule);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR BREAK DELETE ERROR:");
  } finally {
    client.release();
  }
});

router.post("/absences", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctor = await getCurrentDoctor(req.user.id);
    if (!doctor) return res.status(404).json({ error: "Врач не найден" });

    const absence = normalizeAbsencePayload(req.body);
    await client.query("BEGIN");
    await createAbsence(doctor.id, absence, req.user.id, client);
    const conflicts = await absenceFutureConflicts(doctor.id, absence.start_date, absence.end_date, client);
    const schedule = await loadDoctorSchedule(doctor.id, client);
    await client.query("COMMIT");
    res.status(201).json({ ...schedule, conflicts });
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR ABSENCE CREATE ERROR:");
  } finally {
    client.release();
  }
});

router.put("/absences/:absenceId", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctor = await getCurrentDoctor(req.user.id);
    if (!doctor) return res.status(404).json({ error: "Врач не найден" });

    const absence = normalizeAbsencePayload(req.body);
    await client.query("BEGIN");
    await updateAbsence(doctor.id, req.params.absenceId, absence, client);
    const conflicts = await absenceFutureConflicts(doctor.id, absence.start_date, absence.end_date, client);
    const schedule = await loadDoctorSchedule(doctor.id, client);
    await client.query("COMMIT");
    res.json({ ...schedule, conflicts });
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR ABSENCE UPDATE ERROR:");
  } finally {
    client.release();
  }
});

router.delete("/absences/:absenceId", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctor = await getCurrentDoctor(req.user.id);
    if (!doctor) return res.status(404).json({ error: "Врач не найден" });

    await client.query("BEGIN");
    await deleteAbsence(doctor.id, req.params.absenceId, client);
    const schedule = await loadDoctorSchedule(doctor.id, client);
    await client.query("COMMIT");
    res.json(schedule);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR ABSENCE DELETE ERROR:");
  } finally {
    client.release();
  }
});

router.post("/schedule-exceptions", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctor = await getCurrentDoctor(req.user.id);
    if (!doctor) return res.status(404).json({ error: "Врач не найден" });

    await client.query("BEGIN");
    await createOrUpdateException(doctor.id, req.body, client);
    const conflicts = await futureConflicts(doctor.id, client);
    const schedule = await loadDoctorSchedule(doctor.id, client);
    await client.query("COMMIT");
    res.status(201).json({ ...schedule, conflicts });
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR EXCEPTION CREATE ERROR:");
  } finally {
    client.release();
  }
});

router.delete("/schedule-exceptions/:exceptionId", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctor = await getCurrentDoctor(req.user.id);
    if (!doctor) return res.status(404).json({ error: "Врач не найден" });

    await client.query("BEGIN");
    await deleteException(doctor.id, req.params.exceptionId, client);
    const conflicts = await futureConflicts(doctor.id, client);
    const schedule = await loadDoctorSchedule(doctor.id, client);
    await client.query("COMMIT");
    res.json({ ...schedule, conflicts });
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR EXCEPTION DELETE ERROR:");
  } finally {
    client.release();
  }
});

router.get("/appointments", async (req, res) => {
  try {
    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      return res.json([]);
    }

    const params = [doctor.id];
    const where = ["a.doctor_id = $1"];
    const status = cleanText(req.query.status || "").toLowerCase();

    if (status && status !== "all") {
      if (!["active", "completed", "cancelled"].includes(status)) throw httpError("Некорректный статус записи", 400);
      params.push(status);
      where.push(`COALESCE(a.status, 'active') = $${params.length}`);
    }

    const patientId = optionalId(req.query.patient_id, "Некорректный пациент");
    if (patientId) {
      params.push(patientId);
      where.push(`a.patient_id = $${params.length}`);
    }

    const serviceId = optionalId(req.query.service_id, "Некорректная услуга");
    if (serviceId) {
      params.push(serviceId);
      where.push(`a.service_id = $${params.length}`);
    }

    if (req.query.date_from) {
      if (!isIsoDate(req.query.date_from)) throw httpError("Некорректная дата начала", 400);
      params.push(cleanText(req.query.date_from, { max: 10 }));
      where.push(`a.date >= $${params.length}::date`);
    }

    if (req.query.date_to) {
      if (!isIsoDate(req.query.date_to)) throw httpError("Некорректная дата окончания", 400);
      params.push(cleanText(req.query.date_to, { max: 10 }));
      where.push(`a.date <= $${params.length}::date`);
    }

    const q = searchLike(req.query.search || req.query.q, 80);
    if (q) {
      params.push(q);
      where.push(`(
        CAST(a.id AS TEXT) ILIKE $${params.length}
        OR COALESCE(p.name, '') ILIKE $${params.length}
        OR COALESCE(pu.name, '') ILIKE $${params.length}
        OR COALESCE(p.email, '') ILIKE $${params.length}
        OR COALESCE(pu.email, '') ILIKE $${params.length}
        OR COALESCE(s.name, '') ILIKE $${params.length}
        OR COALESCE(a.comment, '') ILIKE $${params.length}
      )`);
    }

    const { limit, offset } = limitOffset(req.query, { defaultLimit: 300, maxLimit: 500 });
    params.push(limit);
    const limitIndex = params.length;
    params.push(offset);
    const offsetIndex = params.length;

    const result = await pool.query(
      appointmentSelect(
        `WHERE ${where.join(" AND ")}`,
        `ORDER BY a.date ASC, a.time ASC, a.id ASC LIMIT $${limitIndex} OFFSET $${offsetIndex}`
      ),
      params
    );

    res.json(result.rows);
  } catch (err) {
    sendRouteError(res, err, "DOCTOR APPOINTMENTS ERROR:");
  }
});

router.put("/appointments/:id", async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Врач не найден" });
    }

    const appointmentId = requirePositiveInt(req.params.id, "Некорректная запись");
    const existing = await loadAppointment(appointmentId, client);

    if (!existing || Number(existing.doctor_id) !== Number(doctor.id)) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Запись не найдена" });
    }

    const appointment = await validateAppointment(
      {
        ...req.body,
        doctor_id: doctor.id,
        patient_id: existing.patient_id
      },
      {
        existing,
        appointmentId,
        client
      }
    );

    const result = await client.query(
      `
        UPDATE appointments
        SET service_id = $1,
            date = $2::date,
            time = $3::time,
            comment = $4,
            status = $5,
            updated_at = NOW()
        WHERE id = $6 AND doctor_id = $7
        RETURNING id
      `,
      [
        appointment.service_id,
        appointment.date,
        appointment.time,
        appointment.comment,
        appointment.status,
        appointmentId,
        doctor.id
      ]
    );

    await syncPendingPaymentForAppointment(client, appointmentId, req.user.id);
    await recordAppointmentHistory(client, appointmentId, {
      action: "updated",
      oldStatus: existing.status,
      newStatus: appointment.status,
      actorUserId: req.user.id,
      comment: "Врач обновил запись"
    });
    await recordAuditLog(client, req, {
      action: "appointment.updated",
      entityType: "appointment",
      entityId: appointmentId,
      details: { doctor_id: doctor.id, status: appointment.status }
    });

    const rows = await client.query(
      appointmentSelect("WHERE a.id = $1 AND a.doctor_id = $2"),
      [appointmentId, doctor.id]
    );

    await client.query("COMMIT");
    res.json(rows.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR UPDATE APPOINTMENT ERROR:");
  } finally {
    client.release();
  }
});

router.post("/appointments", async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Врач не найден" });
    }

    const patientId = requirePositiveInt(req.body.patient_id, "Некорректный пациент");
    const knownPatient = await client.query(
      "SELECT id FROM appointments WHERE doctor_id = $1 AND patient_id = $2 LIMIT 1",
      [doctor.id, patientId]
    );

    if (!knownPatient.rows.length) {
      await client.query("ROLLBACK");
      return res.status(403).json({ error: "Недостаточно прав" });
    }

    const appointment = await validateAppointment({
      ...req.body,
      doctor_id: doctor.id,
      status: "active"
    }, { client });

    const created = await client.query(
      `
        INSERT INTO appointments (patient_id, doctor_id, service_id, date, time, comment, status)
        VALUES ($1, $2, $3, $4::date, $5::time, $6, 'active')
        RETURNING id
      `,
      [
        appointment.patient_id,
        doctor.id,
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
      comment: "Платёж создан после записи врачом"
    });
    await recordAppointmentHistory(client, created.rows[0].id, {
      action: "created",
      newStatus: "active",
      actorUserId: req.user.id,
      comment: "Врач создал запись"
    });
    await recordAuditLog(client, req, {
      action: "appointment.created",
      entityType: "appointment",
      entityId: created.rows[0].id,
      details: { doctor_id: doctor.id, patient_id: appointment.patient_id }
    });
    await notifyAppointmentCreated(client, created.rows[0].id);
    if (payment?.id) {
      await notifyPaymentCreatedForAdmins(client, payment.id);
    }

    const rows = await client.query(
      appointmentSelect("WHERE a.id = $1 AND a.doctor_id = $2"),
      [created.rows[0].id, doctor.id]
    );

    await client.query("COMMIT");
    res.status(201).json(rows.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR CREATE APPOINTMENT ERROR:");
  } finally {
    client.release();
  }
});

async function completeDoctorAppointment(req, res) {
  const client = await pool.connect();

  try {
    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      return res.status(404).json({ error: "Врач не найден" });
    }

    await client.query("BEGIN");
    const appointmentId = requirePositiveInt(req.params.id, "Некорректная запись");
    const existing = await client.query(
      "SELECT id, patient_id, doctor_id FROM appointments WHERE id = $1 LIMIT 1",
      [appointmentId]
    );

    if (!existing.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Не найдено" });
    }

    if (Number(existing.rows[0].doctor_id) !== Number(doctor.id)) {
      await client.query("ROLLBACK");
      return res.status(403).json({ error: "Недостаточно прав" });
    }

    const record = await client.query(
      `
        SELECT id
        FROM medical_records
        WHERE appointment_id = $1
          AND patient_id = $2
          AND (
            NULLIF(TRIM(COALESCE(complaints, '')), '') IS NOT NULL
            OR NULLIF(TRIM(COALESCE(diagnosis, '')), '') IS NOT NULL
            OR NULLIF(TRIM(COALESCE(prescriptions, '')), '') IS NOT NULL
            OR NULLIF(TRIM(COALESCE(recommendations, '')), '') IS NOT NULL
            OR NULLIF(TRIM(COALESCE(notes, '')), '') IS NOT NULL
          )
        LIMIT 1
      `,
      [appointmentId, existing.rows[0].patient_id]
    );

    if (!record.rows.length) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Заполните медицинскую карту перед завершением приёма" });
    }

    const result = await client.query(
      `UPDATE appointments
       SET status = 'completed',
           comment = COALESCE($1, comment),
           updated_at = NOW()
       WHERE id = $2 AND doctor_id = $3
       RETURNING id`,
      [cleanText(req.body.comment, { max: 1000 }) || null, appointmentId, doctor.id]
    );

    if (!result.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Запись не найдена" });
    }

    await recordAppointmentHistory(client, appointmentId, {
      action: "completed",
      oldStatus: "active",
      newStatus: "completed",
      actorUserId: req.user.id,
      comment: cleanText(req.body.comment, { max: 1000 }) || "Врач завершил запись"
    });
    await recordAuditLog(client, req, {
      action: "appointment.completed",
      entityType: "appointment",
      entityId: appointmentId,
      details: { doctor_id: doctor.id }
    });
    await notifyAppointmentCompleted(client, appointmentId);

    const rows = await client.query(
      appointmentSelect("WHERE a.id = $1 AND a.doctor_id = $2"),
      [appointmentId, doctor.id]
    );
    await client.query("COMMIT");
    res.json(rows.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR COMPLETE APPOINTMENT ERROR:");
  } finally {
    client.release();
  }
}

router.put("/appointments/:id/complete", completeDoctorAppointment);
router.patch("/appointments/:id/complete", completeDoctorAppointment);

router.put("/appointments/:id/cancel", async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const appointmentId = requirePositiveInt(req.params.id, "Некорректная запись");

    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Врач не найден" });
    }

    const result = await client.query(
      `UPDATE appointments
       SET status = 'cancelled',
           updated_at = NOW()
       WHERE id = $1 AND doctor_id = $2
       RETURNING id`,
      [appointmentId, doctor.id]
    );

    if (!result.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Запись не найдена" });
    }

    await cancelPendingPaymentsForAppointment(
      client,
      appointmentId,
      req.user.id,
      "Врач отменил запись"
    );
    await recordAppointmentHistory(client, appointmentId, {
      action: "cancelled",
      oldStatus: "active",
      newStatus: "cancelled",
      actorUserId: req.user.id,
      comment: "Врач отменил запись"
    });
    await recordAuditLog(client, req, {
      action: "appointment.cancelled",
      entityType: "appointment",
      entityId: appointmentId,
      details: { doctor_id: doctor.id }
    });
    await notifyAppointmentCancelled(client, appointmentId);

    const rows = await client.query(
      appointmentSelect("WHERE a.id = $1 AND a.doctor_id = $2"),
      [appointmentId, doctor.id]
    );

    await client.query("COMMIT");
    res.json(rows.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    sendRouteError(res, err, "DOCTOR CANCEL APPOINTMENT ERROR:");
  } finally {
    client.release();
  }
});

router.get("/services", async (req, res) => {
  try {
    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      return res.json([]);
    }

    const params = [doctor.id];
    const where = [
      "ds.doctor_id = $1",
      "COALESCE(s.status, 'active') = 'active'"
    ];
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
        OR COALESCE(s.process, '') ILIKE $${params.length}
        OR COALESCE(s.process_description, '') ILIKE $${params.length}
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
          COALESCE(s.process, s.process_description) AS process,
          COALESCE(s.process_description, s.process) AS process_description,
          s.price::float AS price,
          COALESCE(s.currency, 'RUB') AS currency,
          COALESCE(s.duration, 30)::int AS duration
        FROM doctor_services ds
        JOIN services s ON s.id = ds.service_id
        WHERE ${where.join(" AND ")}
        ORDER BY s.name ASC
      `,
      params
    );

    res.json(result.rows);
  } catch (err) {
    sendRouteError(res, err, "DOCTOR SERVICES ERROR:");
  }
});

router.get("/patients", async (req, res) => {
  try {
    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      return res.json([]);
    }

    const params = [doctor.id];
    const search = searchLike(req.query.search || req.query.q, 80);
    const searchSql = search
      ? `AND (
          COALESCE(p.name, '') ILIKE $2
          OR COALESCE(u.name, '') ILIKE $2
          OR COALESCE(p.email, '') ILIKE $2
          OR COALESCE(u.email, '') ILIKE $2
          OR COALESCE(p.phone, '') ILIKE $2
          OR COALESCE(u.phone, '') ILIKE $2
          OR COALESCE(p.diagnosis, '') ILIKE $2
          OR COALESCE(p.notes, '') ILIKE $2
          OR to_char(u.date_of_birth, 'YYYY-MM-DD') ILIKE $2
        )`
      : "";

    if (search) params.push(search);

    const result = await pool.query(
      `
        SELECT
          p.id,
          COALESCE(p.name, u.name, p.email, u.email, 'Пациент') AS name,
          COALESCE(p.email, u.email) AS email,
          COUNT(a.id)::int AS visits,
          to_char(MAX(a.date), 'YYYY-MM-DD') AS last_visit,
          to_char(MAX(a.date), 'YYYY-MM-DD') AS last_appointment
        FROM appointments a
        JOIN patients p ON p.id = a.patient_id
        LEFT JOIN users u ON u.id = p.user_id
        WHERE a.doctor_id = $1
          ${searchSql}
        GROUP BY p.id, u.name, u.email
        ORDER BY MAX(a.date) DESC NULLS LAST, p.id DESC
      `,
      params
    );

    res.json(result.rows);
  } catch (err) {
    sendRouteError(res, err, "DOCTOR PATIENTS ERROR:");
  }
});

router.get("/dashboard", async (req, res) => {
  try {
    const doctor = await getCurrentDoctor(req.user.id);

    if (!doctor) {
      return res.status(404).json({ error: "Врач не найден" });
    }

    const [today, next, patients] = await Promise.all([
      pool.query(
        appointmentSelect(
          "WHERE a.doctor_id = $1 AND a.date = CURRENT_DATE",
          "ORDER BY a.time ASC"
        ),
        [doctor.id]
      ),
      pool.query(
        appointmentSelect(
          "WHERE a.doctor_id = $1 AND (a.date > CURRENT_DATE OR (a.date = CURRENT_DATE AND a.time >= CURRENT_TIME::time)) AND COALESCE(a.status, 'active') = 'active'",
          "ORDER BY a.date ASC, a.time ASC LIMIT 1"
        ),
        [doctor.id]
      ),
      pool.query(
        "SELECT COUNT(DISTINCT patient_id)::int AS count FROM appointments WHERE doctor_id = $1",
        [doctor.id]
      )
    ]);

    res.json({
      name: doctor.display_name || doctor.user_name || "Врач",
      todayAppointments: today.rows.length,
      todayAppointmentsList: today.rows,
      nearestAppointment: next.rows[0]
        ? {
            time: next.rows[0].time,
            patient_name: next.rows[0].patient_name
          }
        : null,
      nearestAppointmentDetails: next.rows[0] || null,
      patientsCount: patients.rows[0]?.count || 0
    });
  } catch (err) {
    sendRouteError(res, err, "DOCTOR DASHBOARD ERROR:");
  }
});

module.exports = router;
