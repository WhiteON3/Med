require("dotenv").config();

process.env.DB_USER = process.env.DB_ADMIN_USER || process.env.DB_USER;
process.env.DB_PASSWORD = process.env.DB_ADMIN_PASSWORD || process.env.DB_PASSWORD;

const pool = require("../src/db");
const { ensureSchema } = require("../src/db/schema");
const { applyRlsPolicies, ensureSecurityTables } = require("../src/db/securitySchema");

async function main() {
  await ensureSchema();
  await ensureSecurityTables(pool);
  await applyRlsPolicies(pool, {
    appUser: process.env.APP_DB_USER || "app_user",
    readonlyUser: process.env.READONLY_DB_USER || "readonly_user"
  });
  console.log("Database migration completed with admin credentials.");
}

main()
  .catch((err) => {
    console.error("Database migration failed:", err.message);
    process.exit(1);
  })
  .finally(() => pool.end());
