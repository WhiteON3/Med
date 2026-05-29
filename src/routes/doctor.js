const express = require("express");
const bcrypt = require("bcrypt");
const router = express.Router();
const pool = require("../db");
const { authMiddleware, checkRole } = require("../middleware/auth");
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
const { validatePersonName } = require("../utils/userProfile");
const {
  assertInSet,
  cleanText,
  requireEmail,
  requirePositiveInt,
  requireStrongPassword,
  sendSafeError
} = require("../utils/security");

router.use(authMiddleware, checkRole("admin"));

const DOCTOR_STATUSES = new Set(["active", "inactive"]);

function parseServiceIds(value) {
  if (!Array.isArray(value)) {
    if (typeof value !== "string") return [];
    value = value.split(",");
  }

  return [...new Set(
    value
      .map((item) => Number(item))
      .filter((item) => Number.isInteger(item) && item > 0)
  )];
}

async function syncDoctorServices(client, doctorId, serviceIds) {
  const ids = parseServiceIds(serviceIds);

  await client.query("DELETE FROM doctor_services WHERE doctor_id = $1", [doctorId]);

  for (const serviceId of ids) {
    await client.query(
      `
        INSERT INTO doctor_services (doctor_id, service_id)
        SELECT $1, $2
        WHERE EXISTS (SELECT 1 FROM services WHERE id = $2)
        ON CONFLICT (doctor_id, service_id) DO NOTHING
      `,
      [doctorId, serviceId]
    );
  }
}

function normalizeDoctorPayload(body = {}, { requirePassword = false } = {}) {
  const name = validatePersonName(body.name, "Имя врача");
  if (!name.ok) {
    const error = new Error(name.message);
    error.status = 400;
    throw error;
  }

  const specialization = cleanText(body.specialization, { max: 120 });
  if (!specialization) {
    const error = new Error("Специализация обязательна");
    error.status = 400;
    throw error;
  }

  const experience = Number(body.experience ?? 0);
  if (!Number.isInteger(experience) || experience < 0 || experience > 80) {
    const error = new Error("Стаж должен быть числом от 0 до 80");
    error.status = 400;
    throw error;
  }

  const salary = Number(body.salary ?? 0);
  if (!Number.isFinite(salary) || salary < 0) {
    const error = new Error("Зарплата должна быть неотрицательным числом");
    error.status = 400;
    throw error;
  }

  const password = body.password || (requirePassword ? "doctor123" : "");

  return {
    name: name.value,
    email: requireEmail(body.email),
    specialization,
    experience,
    salary,
    status: assertInSet(body.status || "active", DOCTOR_STATUSES, "Некорректный статус врача"),
    password: password ? requireStrongPassword(password, "Пароль врача") : null
  };
}

router.get("/", async (req, res) => {
  try {
    await refreshExpiredDoctorAvailability();

    const result = await pool.query(`
      SELECT
        d.*,
        to_char(d.inactive_until, 'YYYY-MM-DD') AS inactive_until,
        u.email AS user_email,
        u.role AS user_role,
        COALESCE(array_remove(array_agg(ds.service_id), NULL), ARRAY[]::integer[]) AS service_ids,
        COALESCE(string_agg(s.name, ', ' ORDER BY s.name), '') AS services
      FROM doctors d
      LEFT JOIN users u ON u.id = d.user_id
      LEFT JOIN doctor_services ds ON ds.doctor_id = d.id
      LEFT JOIN services s ON s.id = ds.service_id
      GROUP BY d.id, u.email, u.role
      ORDER BY d.id DESC
    `);

    res.json(result.rows.map(withAvailabilityLabel));
  } catch (err) {
    sendSafeError(res, err, "Ошибка сервера", "GET /doctors error:");
  }
});

router.put("/:id/availability", async (req, res) => {
  try {
    const doctorId = requirePositiveInt(req.params.id, "Некорректный врач");
    const doctor = await updateDoctorAvailability(doctorId, req.body);
    await recordAuditLog(pool, req, {
      action: "doctor.availability_changed",
      entityType: "doctor",
      entityId: doctorId,
      details: {
        availability_status: doctor.availability_status,
        inactive_until: doctor.inactive_until
      }
    });
    res.json(doctor);
  } catch (err) {
    sendSafeError(res, err, "Ошибка при обновлении доступности врача", "PUT /doctors/:id/availability error:");
  }
});

router.get("/:id/schedule", async (req, res) => {
  try {
    const doctorId = requirePositiveInt(req.params.id, "Некорректный врач");
    const schedule = await loadDoctorSchedule(doctorId);
    res.json(schedule);
  } catch (err) {
    sendSafeError(res, err, "Ошибка при загрузке расписания врача", "GET DOCTOR SCHEDULE ERROR:");
  }
});

router.put("/:id/schedule", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctorId = requirePositiveInt(req.params.id, "Некорректный врач");
    await client.query("BEGIN");

    if (req.body.working_hours !== undefined) {
      await saveDoctorWorkingHours(doctorId, req.body.working_hours, client);
    }

    if (
      req.body.availability_status !== undefined ||
      req.body.is_active !== undefined ||
      req.body.inactive_until !== undefined ||
      req.body.inactive_reason !== undefined
    ) {
      await updateDoctorAvailability(doctorId, req.body, client);
    }

    const conflicts = await futureConflicts(doctorId, client);
    await recordAuditLog(client, req, {
      action: "doctor.schedule_updated",
      entityType: "doctor",
      entityId: doctorId,
      details: { conflicts: conflicts.length }
    });

    const schedule = await loadDoctorSchedule(doctorId, client);
    await client.query("COMMIT");
    res.json({ ...schedule, conflicts });
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при сохранении расписания врача", "PUT DOCTOR SCHEDULE ERROR:");
  } finally {
    client.release();
  }
});

router.post("/:id/breaks", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctorId = requirePositiveInt(req.params.id, "Некорректный врач");
    await client.query("BEGIN");
    await createBreak(doctorId, req.body, client);
    await recordAuditLog(client, req, {
      action: "doctor.break_created",
      entityType: "doctor",
      entityId: doctorId
    });
    const schedule = await loadDoctorSchedule(doctorId, client);
    await client.query("COMMIT");
    res.status(201).json(schedule);
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при добавлении перерыва", "POST DOCTOR BREAK ERROR:");
  } finally {
    client.release();
  }
});

router.put("/:id/breaks/:breakId", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctorId = requirePositiveInt(req.params.id, "Некорректный врач");
    await client.query("BEGIN");
    await updateBreak(doctorId, req.params.breakId, req.body, client);
    await recordAuditLog(client, req, {
      action: "doctor.break_updated",
      entityType: "doctor",
      entityId: doctorId
    });
    const schedule = await loadDoctorSchedule(doctorId, client);
    await client.query("COMMIT");
    res.json(schedule);
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при обновлении перерыва", "PUT DOCTOR BREAK ERROR:");
  } finally {
    client.release();
  }
});

router.delete("/:id/breaks/:breakId", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctorId = requirePositiveInt(req.params.id, "Некорректный врач");
    await client.query("BEGIN");
    await deleteBreak(doctorId, req.params.breakId, client);
    await recordAuditLog(client, req, {
      action: "doctor.break_deleted",
      entityType: "doctor",
      entityId: doctorId
    });
    const schedule = await loadDoctorSchedule(doctorId, client);
    await client.query("COMMIT");
    res.json(schedule);
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при удалении перерыва", "DELETE DOCTOR BREAK ERROR:");
  } finally {
    client.release();
  }
});

router.post("/:id/absences", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctorId = requirePositiveInt(req.params.id, "Некорректный врач");
    const absence = normalizeAbsencePayload(req.body);
    await client.query("BEGIN");
    await createAbsence(doctorId, absence, req.user.id, client);
    const conflicts = await absenceFutureConflicts(doctorId, absence.start_date, absence.end_date, client);
    await recordAuditLog(client, req, {
      action: "doctor.absence_created",
      entityType: "doctor",
      entityId: doctorId,
      details: { type: absence.type, conflicts: conflicts.length }
    });
    const schedule = await loadDoctorSchedule(doctorId, client);
    await client.query("COMMIT");
    res.status(201).json({ ...schedule, conflicts });
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при добавлении отсутствия", "POST DOCTOR ABSENCE ERROR:");
  } finally {
    client.release();
  }
});

router.put("/:id/absences/:absenceId", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctorId = requirePositiveInt(req.params.id, "Некорректный врач");
    const absence = normalizeAbsencePayload(req.body);
    await client.query("BEGIN");
    await updateAbsence(doctorId, req.params.absenceId, absence, client);
    const conflicts = await absenceFutureConflicts(doctorId, absence.start_date, absence.end_date, client);
    await recordAuditLog(client, req, {
      action: "doctor.absence_updated",
      entityType: "doctor",
      entityId: doctorId,
      details: { type: absence.type, conflicts: conflicts.length }
    });
    const schedule = await loadDoctorSchedule(doctorId, client);
    await client.query("COMMIT");
    res.json({ ...schedule, conflicts });
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при обновлении отсутствия", "PUT DOCTOR ABSENCE ERROR:");
  } finally {
    client.release();
  }
});

router.delete("/:id/absences/:absenceId", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctorId = requirePositiveInt(req.params.id, "Некорректный врач");
    await client.query("BEGIN");
    await deleteAbsence(doctorId, req.params.absenceId, client);
    await recordAuditLog(client, req, {
      action: "doctor.absence_deleted",
      entityType: "doctor",
      entityId: doctorId
    });
    const schedule = await loadDoctorSchedule(doctorId, client);
    await client.query("COMMIT");
    res.json(schedule);
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при удалении отсутствия", "DELETE DOCTOR ABSENCE ERROR:");
  } finally {
    client.release();
  }
});

router.post("/:id/schedule-exceptions", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctorId = requirePositiveInt(req.params.id, "Некорректный врач");
    await client.query("BEGIN");
    await createOrUpdateException(doctorId, req.body, client);
    const conflicts = await futureConflicts(doctorId, client);
    const schedule = await loadDoctorSchedule(doctorId, client);
    await client.query("COMMIT");
    res.status(201).json({ ...schedule, conflicts });
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при сохранении исключения", "POST DOCTOR EXCEPTION ERROR:");
  } finally {
    client.release();
  }
});

router.delete("/:id/schedule-exceptions/:exceptionId", async (req, res) => {
  const client = await pool.connect();

  try {
    const doctorId = requirePositiveInt(req.params.id, "Некорректный врач");
    await client.query("BEGIN");
    await deleteException(doctorId, req.params.exceptionId, client);
    const conflicts = await futureConflicts(doctorId, client);
    const schedule = await loadDoctorSchedule(doctorId, client);
    await client.query("COMMIT");
    res.json({ ...schedule, conflicts });
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при удалении исключения", "DELETE DOCTOR EXCEPTION ERROR:");
  } finally {
    client.release();
  }
});

router.post("/", async (req, res) => {
  const client = await pool.connect();

  try {
    const { service_ids } = req.body;
    const payload = normalizeDoctorPayload(req.body, { requirePassword: true });

    await client.query("BEGIN");

    const existingUser = await client.query(
      "SELECT id, role FROM users WHERE email = $1",
      [payload.email]
    );

    let userId;

    if (existingUser.rows.length) {
      if (existingUser.rows[0].role !== "doctor") {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Пользователь с таким email уже существует" });
      }

      userId = existingUser.rows[0].id;
      await client.query(
        "UPDATE users SET name = $1, role = 'doctor' WHERE id = $2",
        [payload.name, userId]
      );
    } else {
      const hashedPassword = await bcrypt.hash(payload.password, 10);
      const userResult = await client.query(
        `INSERT INTO users (name, email, password, role)
         VALUES ($1, $2, $3, 'doctor')
         RETURNING id`,
        [payload.name, payload.email, hashedPassword]
      );
      userId = userResult.rows[0].id;
    }

    const result = await client.query(
      `INSERT INTO doctors (user_id, name, email, specialization, experience, salary, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        userId,
        payload.name,
        payload.email,
        payload.specialization,
        payload.experience,
        payload.salary,
        payload.status
      ]
    );

    if (service_ids !== undefined) {
      await syncDoctorServices(client, result.rows[0].id, service_ids);
    }

    await client.query("COMMIT");
    await recordAuditLog(pool, req, {
      action: "doctor.created",
      entityType: "doctor",
      entityId: result.rows[0].id,
      details: { user_id: userId, email: payload.email }
    });

    const doctor = await pool.query(
      `
        SELECT
          d.*,
          to_char(d.inactive_until, 'YYYY-MM-DD') AS inactive_until,
          COALESCE(array_remove(array_agg(ds.service_id), NULL), ARRAY[]::integer[]) AS service_ids,
          COALESCE(string_agg(s.name, ', ' ORDER BY s.name), '') AS services
        FROM doctors d
        LEFT JOIN doctor_services ds ON ds.doctor_id = d.id
        LEFT JOIN services s ON s.id = ds.service_id
        WHERE d.id = $1
        GROUP BY d.id
      `,
      [result.rows[0].id]
    );

    res.json(withAvailabilityLabel(doctor.rows[0]));
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при добавлении врача", "POST /doctors error:");
  } finally {
    client.release();
  }
});

router.put("/:id", async (req, res) => {
  const client = await pool.connect();

  try {
    const id = requirePositiveInt(req.params.id, "Некорректный врач");
    const { service_ids } = req.body;
    const payload = normalizeDoctorPayload(req.body);

    await client.query("BEGIN");

    const result = await client.query(
      `UPDATE doctors
       SET name = $1,
           email = $2,
           specialization = $3,
           experience = $4,
           salary = $5,
           status = $6,
           updated_at = NOW()
       WHERE id = $7
       RETURNING *`,
      [
        payload.name,
        payload.email,
        payload.specialization,
        payload.experience,
        payload.salary,
        payload.status,
        id
      ]
    );

    if (!result.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Врач не найден" });
    }

    const doctor = result.rows[0];
    if (doctor.user_id) {
      await client.query(
        `UPDATE users
         SET name = $1,
             email = COALESCE($2, email),
             role = 'doctor'
         WHERE id = $3`,
        [doctor.name, payload.email, doctor.user_id]
      );
    }

    if (service_ids !== undefined) {
      await syncDoctorServices(client, doctor.id, service_ids);
    }

    await client.query("COMMIT");
    await recordAuditLog(pool, req, {
      action: "doctor.updated",
      entityType: "doctor",
      entityId: doctor.id,
      details: { status: payload.status, service_ids: parseServiceIds(service_ids) }
    });

    const updated = await pool.query(
      `
        SELECT
          d.*,
          to_char(d.inactive_until, 'YYYY-MM-DD') AS inactive_until,
          COALESCE(array_remove(array_agg(ds.service_id), NULL), ARRAY[]::integer[]) AS service_ids,
          COALESCE(string_agg(s.name, ', ' ORDER BY s.name), '') AS services
        FROM doctors d
        LEFT JOIN doctor_services ds ON ds.doctor_id = d.id
        LEFT JOIN services s ON s.id = ds.service_id
        WHERE d.id = $1
        GROUP BY d.id
      `,
      [doctor.id]
    );

    res.json(withAvailabilityLabel(updated.rows[0]));
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при обновлении врача", "PUT /doctors error:");
  } finally {
    client.release();
  }
});

router.delete("/:id", async (req, res) => {
  const client = await pool.connect();

  try {
    const id = requirePositiveInt(req.params.id, "Некорректный врач");

    await client.query("BEGIN");

    const result = await client.query(
      "DELETE FROM doctors WHERE id = $1 RETURNING *",
      [id]
    );

    if (!result.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Врач не найден" });
    }

    if (result.rows[0].user_id) {
      await client.query("DELETE FROM users WHERE id = $1", [result.rows[0].user_id]);
    }

    await client.query("COMMIT");
    await recordAuditLog(pool, req, {
      action: "doctor.deleted",
      entityType: "doctor",
      entityId: id,
      details: { user_id: result.rows[0].user_id || null }
    });
    res.json({ message: "Удалено" });
  } catch (err) {
    await client.query("ROLLBACK");
    sendSafeError(res, err, "Ошибка при удалении врача", "DELETE /doctors error:");
  } finally {
    client.release();
  }
});

module.exports = router;
