const NAME_PATTERN = /^[A-Za-zА-Яа-яЁё]+(?:[ -][A-Za-zА-Яа-яЁё]+)*$/u;
const VALID_ROLES = new Set(["admin", "doctor", "patient"]);

function normalizePersonName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ");
}

function validatePersonName(value, fieldLabel) {
  const normalized = normalizePersonName(value);
  const lettersCount = (normalized.match(/[A-Za-zА-Яа-яЁё]/gu) || []).length;

  if (!normalized || lettersCount < 2 || !NAME_PATTERN.test(normalized)) {
    return {
      ok: false,
      value: normalized,
      message: `${fieldLabel} может содержать только буквы, пробел и дефис`
    };
  }

  return { ok: true, value: normalized };
}

function validateDateOfBirth(value) {
  const raw = String(value || "").trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return { ok: false, message: "Введите корректную дату рождения" };
  }

  const date = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    return { ok: false, message: "Введите корректную дату рождения" };
  }

  const today = new Date();
  const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  if (date > todayUtc || date.getUTCFullYear() < 1900) {
    return { ok: false, message: "Введите корректную дату рождения" };
  }

  return { ok: true, value: raw };
}

function normalizeRole(value, fallback = "patient") {
  const role = String(value || fallback).trim().toLowerCase();
  return VALID_ROLES.has(role) ? role : null;
}

function splitLegacyName(name = "") {
  const parts = normalizePersonName(name).split(/\s+/).filter(Boolean);
  return {
    first_name: parts[0] || "",
    last_name: parts.slice(1).join(" ")
  };
}

function buildFullName(firstName, lastName, fallback = "") {
  const fullName = [firstName, lastName]
    .map(normalizePersonName)
    .filter(Boolean)
    .join(" ");

  return fullName || normalizePersonName(fallback);
}

function publicUser(row = {}) {
  const fallbackParts = splitLegacyName(row.name || row.email || "");
  const firstName = normalizePersonName(row.first_name) || fallbackParts.first_name;
  const lastName = normalizePersonName(row.last_name) || fallbackParts.last_name;
  const name = buildFullName(firstName, lastName, row.name || row.email || "");

  return {
    id: row.id,
    name,
    first_name: firstName,
    last_name: lastName,
    date_of_birth: row.date_of_birth || null,
    email: row.email,
    phone: row.phone || null,
    role: row.role,
    created_at: row.created_at || null
  };
}

async function ensureRoleProfile(client, userId, role) {
  if (!["patient", "doctor"].includes(role)) return;

  const userResult = await client.query(
    `
      SELECT
        id,
        name,
        first_name,
        last_name,
        email,
        phone,
        date_of_birth
      FROM users
      WHERE id = $1
      LIMIT 1
    `,
    [userId]
  );

  const user = userResult.rows[0];
  if (!user) return;

  const displayName = publicUser(user).name || user.email;

  if (role === "patient") {
    await client.query(
      `
        INSERT INTO patients (user_id, name, email, phone)
        SELECT $1, $2, $3, $4
        WHERE NOT EXISTS (
          SELECT 1 FROM patients WHERE user_id = $1
        )
      `,
      [user.id, displayName, user.email, user.phone || null]
    );
  }

  if (role === "doctor") {
    await client.query(
      `
        INSERT INTO doctors (user_id, name, email, specialization, experience, status)
        SELECT $1, $2, $3, '', 0, 'active'
        WHERE NOT EXISTS (
          SELECT 1 FROM doctors WHERE user_id = $1
        )
      `,
      [user.id, displayName, user.email]
    );
  }
}

module.exports = {
  NAME_PATTERN,
  VALID_ROLES,
  normalizePersonName,
  validatePersonName,
  validateDateOfBirth,
  normalizeRole,
  splitLegacyName,
  buildFullName,
  publicUser,
  ensureRoleProfile
};
