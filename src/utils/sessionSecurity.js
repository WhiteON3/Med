const crypto = require("crypto");

function hashSessionToken(value) {
  return crypto
    .createHash("sha256")
    .update(String(value || ""))
    .digest("hex");
}

function jwtExpiryDate() {
  const now = new Date();
  const raw = String(process.env.JWT_EXPIRES_IN || "1h").trim();
  const match = raw.match(/^(\d+)([smhd])$/i);

  if (!match) {
    now.setHours(now.getHours() + 1);
    return now;
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const msByUnit = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000
  };

  return new Date(now.getTime() + amount * msByUnit[unit]);
}

module.exports = {
  hashSessionToken,
  jwtExpiryDate
};
