const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9 ()-]{7,24}$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const SAFE_MESSAGES = {
  unauthenticated: "Не авторизован",
  forbidden: "Недостаточно прав",
  invalid: "Неверные данные",
  notFound: "Объект не найден",
  server: "Ошибка сервера"
};

function httpError(message = SAFE_MESSAGES.invalid, status = 400, publicMessage = message) {
  const error = new Error(message);
  error.status = status;
  error.publicMessage = publicMessage;
  return error;
}

function publicErrorMessage(err, fallback = SAFE_MESSAGES.server) {
  const status = Number(err?.status || 500);
  if (status >= 500) return fallback;
  return err?.publicMessage || err?.message || fallback;
}

function sendSafeError(res, err, fallback = SAFE_MESSAGES.server, logLabel = "SERVER ERROR") {
  const status = Number(err?.status || 500);

  if (status >= 500) {
    console.error(logLabel, err?.message || err);
  }

  return res.status(status).json({
    error: publicErrorMessage(err, fallback)
  });
}

function cleanText(value, { max = 255 } = {}) {
  const text = String(value ?? "").trim().replace(/\s+/g, " ");
  return text.slice(0, max);
}

function nullableText(value, options) {
  const text = cleanText(value, options);
  return text || null;
}

function toPositiveInt(value) {
  if (typeof value === "string" && !/^\d+$/.test(value.trim())) return null;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function requirePositiveInt(value, label = "Некорректный ID") {
  const id = toPositiveInt(value);
  if (!id) throw httpError(label, 400);
  return id;
}

function isEmail(value) {
  return EMAIL_PATTERN.test(cleanText(value, { max: 254 }).toLowerCase());
}

function requireEmail(value, label = "Неверный email") {
  const email = cleanText(value, { max: 254 }).toLowerCase();
  if (!isEmail(email)) throw httpError(label, 400);
  return email;
}

function isPhone(value) {
  const text = cleanText(value, { max: 32 });
  return !text || PHONE_PATTERN.test(text);
}

function requirePhone(value, label = "Неверный телефон") {
  const phone = cleanText(value, { max: 32 });
  if (!isPhone(phone)) throw httpError(label, 400);
  return phone || null;
}

function isIsoDate(value) {
  const raw = cleanText(value, { max: 10 });
  if (!ISO_DATE_PATTERN.test(raw)) return false;
  const date = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw;
}

function requireIsoDate(value, label = "Некорректная дата") {
  const raw = cleanText(value, { max: 10 });
  if (!isIsoDate(raw)) throw httpError(label, 400);
  return raw;
}

function normalizeTime(value) {
  const text = cleanText(value, { max: 5 });
  return TIME_PATTERN.test(text) ? text : null;
}

function assertInSet(value, allowed, label = "Недопустимое значение") {
  const normalized = cleanText(value).toLowerCase();
  if (!allowed.has(normalized)) throw httpError(label, 400);
  return normalized;
}

function optionalSetValue(value, allowed, fallback = null) {
  if (value === undefined || value === null || value === "") return fallback;
  const normalized = cleanText(value).toLowerCase();
  return allowed.has(normalized) ? normalized : fallback;
}

function validatePasswordStrength(value, label = "Пароль") {
  const password = String(value ?? "");

  if (!password) {
    return { ok: false, message: `${label} не может быть пустым` };
  }

  if (password.length < 6) {
    return { ok: false, message: `${label} минимум 6 символов` };
  }

  if (!/[A-Za-zА-Яа-яЁё]/u.test(password) || !/\d/.test(password)) {
    return { ok: false, message: `${label} должен содержать букву и цифру` };
  }

  return { ok: true };
}

function requireStrongPassword(value, label = "Пароль") {
  const password = String(value ?? "");
  const validation = validatePasswordStrength(password, label);
  if (!validation.ok) throw httpError(validation.message, 400);
  return password;
}

function searchLike(value, max = 80) {
  const text = cleanText(value, { max });
  if (!text) return null;
  const escaped = text.replace(/[\\%_]/g, "\\$&");
  return `%${escaped}%`;
}

function limitOffset(query = {}, { defaultLimit = 100, maxLimit = 200 } = {}) {
  const rawLimit = toPositiveInt(query.limit);
  const rawPage = toPositiveInt(query.page);
  const rawOffset = query.offset === undefined || query.offset === null || query.offset === ""
    ? null
    : Number(query.offset);

  const limit = Math.min(rawLimit || defaultLimit, maxLimit);
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0
    ? rawOffset
    : rawPage
      ? (rawPage - 1) * limit
      : 0;

  return { limit, offset };
}

function normalizeSort(query = {}, columns = {}, fallback = "id", fallbackDirection = "DESC") {
  const sortKey = cleanText(query.sort || query.sort_by || query.order_by || fallback).toLowerCase();
  const direction = cleanText(query.direction || query.dir || "ASC").toUpperCase() === "DESC" ? "DESC" : "ASC";
  const column = columns[sortKey] || columns[fallback] || columns.id;
  const defaultDirection = columns[sortKey] ? direction : fallbackDirection;
  return { column, direction: defaultDirection };
}

module.exports = {
  SAFE_MESSAGES,
  assertInSet,
  cleanText,
  httpError,
  isEmail,
  isIsoDate,
  isPhone,
  limitOffset,
  normalizeSort,
  normalizeTime,
  nullableText,
  optionalSetValue,
  publicErrorMessage,
  requireEmail,
  requireIsoDate,
  requirePhone,
  requirePositiveInt,
  requireStrongPassword,
  searchLike,
  sendSafeError,
  toPositiveInt,
  validatePasswordStrength
};
