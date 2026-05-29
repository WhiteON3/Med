const crypto = require("crypto");

const ENCRYPTION_PREFIX = "enc:v1:";
const ALGORITHM = "aes-256-gcm";

let cachedKey = null;

function keyFromEnv() {
  if (cachedKey) return cachedKey;

  const raw = process.env.ENCRYPTION_KEY;
  if (!raw) {
    throw new Error("ENCRYPTION_KEY is required for medical data encryption");
  }

  const trimmed = String(raw).trim();
  const hex = /^[0-9a-f]{64}$/i.test(trimmed)
    ? Buffer.from(trimmed, "hex")
    : null;
  const base64 = !hex ? Buffer.from(trimmed, "base64") : null;

  if (hex?.length === 32) {
    cachedKey = hex;
    return cachedKey;
  }

  if (base64?.length === 32) {
    cachedKey = base64;
    return cachedKey;
  }

  cachedKey = crypto.createHash("sha256").update(trimmed).digest();
  return cachedKey;
}

function assertEncryptionReady() {
  keyFromEnv();
}

function isEncrypted(value) {
  return typeof value === "string" && value.startsWith(ENCRYPTION_PREFIX);
}

function encodePart(buffer) {
  return buffer.toString("base64url");
}

function decodePart(value) {
  return Buffer.from(value, "base64url");
}

function encryptText(value) {
  if (value === undefined || value === null) return null;

  const text = String(value);
  if (!text) return null;
  if (isEncrypted(text)) return text;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, keyFromEnv(), iv);
  const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${ENCRYPTION_PREFIX}${encodePart(iv)}:${encodePart(tag)}:${encodePart(encrypted)}`;
}

function decryptText(value) {
  if (value === undefined || value === null) return null;

  const text = String(value);
  if (!text || !isEncrypted(text)) return text;

  const payload = text.slice(ENCRYPTION_PREFIX.length);
  const [ivPart, tagPart, encryptedPart] = payload.split(":");
  if (!ivPart || !tagPart || !encryptedPart) {
    throw new Error("Invalid encrypted field format");
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, keyFromEnv(), decodePart(ivPart));
  decipher.setAuthTag(decodePart(tagPart));
  return Buffer.concat([
    decipher.update(decodePart(encryptedPart)),
    decipher.final()
  ]).toString("utf8");
}

function encryptFields(source = {}, fields = []) {
  const result = { ...source };
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(result, field)) {
      result[field] = encryptText(result[field]);
    }
  }
  return result;
}

function decryptFields(source = {}, fields = []) {
  if (!source) return source;

  const result = { ...source };
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(result, field)) {
      result[field] = decryptText(result[field]);
    }
  }
  return result;
}

function decryptRows(rows = [], fields = []) {
  return rows.map((row) => decryptFields(row, fields));
}

module.exports = {
  ENCRYPTION_PREFIX,
  assertEncryptionReady,
  decryptFields,
  decryptRows,
  decryptText,
  encryptFields,
  encryptText,
  isEncrypted
};
