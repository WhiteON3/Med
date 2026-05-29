const pool = require("../db");

function cleanText(value) {
  return String(value || "").trim();
}

async function recordAppointmentHistory(
  client,
  appointmentId,
  { action = "updated", oldStatus = null, newStatus = null, actorUserId = null, comment = null } = {}
) {
  const id = Number(appointmentId);
  if (!Number.isInteger(id) || id <= 0) return;

  await client.query(
    `
      INSERT INTO appointment_history (
        appointment_id,
        action,
        old_status,
        new_status,
        changed_by_user_id,
        comment
      )
      VALUES ($1, $2, $3, $4, $5, $6)
    `,
    [
      id,
      cleanText(action) || "updated",
      cleanText(oldStatus) || null,
      cleanText(newStatus) || null,
      actorUserId || null,
      cleanText(comment) || null
    ]
  );
}

async function getAppointmentHistory(appointmentId, client = pool) {
  const id = Number(appointmentId);
  if (!Number.isInteger(id) || id <= 0) return [];

  const result = await client.query(
    `
      SELECT
        h.id,
        h.appointment_id,
        h.action,
        h.old_status,
        h.new_status,
        h.changed_by_user_id,
        COALESCE(u.name, u.email, '') AS changed_by_name,
        to_char(h.changed_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS changed_at,
        COALESCE(h.comment, '') AS comment
      FROM appointment_history h
      LEFT JOIN users u ON u.id = h.changed_by_user_id
      WHERE h.appointment_id = $1
      ORDER BY h.changed_at DESC, h.id DESC
    `,
    [id]
  );

  return result.rows;
}

module.exports = {
  getAppointmentHistory,
  recordAppointmentHistory
};
