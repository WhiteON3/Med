require("dotenv").config();

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const envPath = path.join(__dirname, "..", ".env");

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};

  const result = {};
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index === -1) continue;
    result[trimmed.slice(0, index)] = trimmed.slice(index + 1);
  }
  return result;
}

function writeEnvFile(filePath, env) {
  const existing = fs.existsSync(filePath)
    ? fs.readFileSync(filePath, "utf8").split(/\r?\n/)
    : [];
  const seen = new Set();
  const lines = [];

  for (const line of existing) {
    const match = line.match(/^([A-Z0-9_]+)=/);
    if (!match) {
      if (line.trim()) lines.push(line);
      continue;
    }

    const key = match[1];
    if (Object.prototype.hasOwnProperty.call(env, key)) {
      lines.push(`${key}=${env[key]}`);
      seen.add(key);
    } else {
      lines.push(line);
    }
  }

  for (const [key, value] of Object.entries(env)) {
    if (!seen.has(key)) lines.push(`${key}=${value}`);
  }

  fs.writeFileSync(filePath, `${lines.filter((line) => line !== "").join("\n")}\n`);
}

function randomSecret(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function randomEncryptionKey() {
  return crypto.randomBytes(32).toString("base64");
}

function sqlIdent(value) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(String(value || ""))) {
    throw new Error(`Unsafe SQL identifier: ${value}`);
  }
  return `"${String(value).replace(/"/g, '""')}"`;
}

function sqlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function roleExists(client, role) {
  const result = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
  return result.rows.length > 0;
}

async function ensureRole(client, role, password) {
  if (!await roleExists(client, role)) {
    await client.query(`CREATE ROLE ${sqlIdent(role)} LOGIN PASSWORD ${sqlLiteral(password)}`);
  }

  await client.query(`
    ALTER ROLE ${sqlIdent(role)}
    WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
    PASSWORD ${sqlLiteral(password)}
  `);
}

async function transferOwnership(client, dbName, adminRole) {
  await client.query(`ALTER DATABASE ${sqlIdent(dbName)} OWNER TO ${sqlIdent(adminRole)}`);
  await client.query(`
    DO $$
    DECLARE
      item record;
    BEGIN
      FOR item IN
        SELECT schemaname, tablename
        FROM pg_tables
        WHERE schemaname = 'public'
      LOOP
        EXECUTE format('ALTER TABLE %I.%I OWNER TO %I', item.schemaname, item.tablename, ${sqlLiteral(adminRole)});
      END LOOP;

      FOR item IN
        SELECT sequence_schema, sequence_name
        FROM information_schema.sequences
        WHERE sequence_schema = 'public'
      LOOP
        EXECUTE format('ALTER SEQUENCE %I.%I OWNER TO %I', item.sequence_schema, item.sequence_name, ${sqlLiteral(adminRole)});
      END LOOP;
    END $$;
  `);
}

async function grantLeastPrivileges(client, adminRole, appRole, readonlyRole) {
  await client.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
  await client.query(`GRANT USAGE ON SCHEMA public TO ${sqlIdent(appRole)}, ${sqlIdent(readonlyRole)}`);
  await client.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${sqlIdent(adminRole)}`);

  await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${sqlIdent(appRole)}`);
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${sqlIdent(appRole)}`);
  await client.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${sqlIdent(readonlyRole)}`);
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${sqlIdent(readonlyRole)}`);

  await client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${sqlIdent(adminRole)} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${sqlIdent(appRole)}`);
  await client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${sqlIdent(adminRole)} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${sqlIdent(appRole)}`);
  await client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${sqlIdent(adminRole)} IN SCHEMA public GRANT SELECT ON TABLES TO ${sqlIdent(readonlyRole)}`);
}

async function encryptExistingFields(client, table, fields, encryption) {
  const idColumn = "id";
  const result = await client.query(
    `SELECT ${idColumn}, ${fields.map(sqlIdent).join(", ")} FROM ${sqlIdent(table)} ORDER BY ${sqlIdent(idColumn)} ASC`
  );

  let updated = 0;
  for (const row of result.rows) {
    const assignments = [];
    const values = [];

    for (const field of fields) {
      const value = row[field];
      if (value === null || value === undefined || value === "" || encryption.isEncrypted(value)) continue;
      values.push(encryption.encryptText(value));
      assignments.push(`${sqlIdent(field)} = $${values.length}`);
    }

    if (!assignments.length) continue;

    values.push(row[idColumn]);
    await client.query(
      `UPDATE ${sqlIdent(table)} SET ${assignments.join(", ")} WHERE ${sqlIdent(idColumn)} = $${values.length}`,
      values
    );
    updated += 1;
  }

  return updated;
}

async function main() {
  const env = parseEnvFile(envPath);
  const dbName = env.DB_NAME || process.env.DB_NAME || "medsecure";
  const dbHost = env.DB_HOST || process.env.DB_HOST || "localhost";
  const dbPort = env.DB_PORT || process.env.DB_PORT || "5432";
  const adminRole = env.DB_ADMIN_USER || "db_admin";
  const appRole = env.APP_DB_USER || "app_user";
  const readonlyRole = env.READONLY_DB_USER || "readonly_user";
  const appPassword = env.APP_DB_PASSWORD || randomSecret();
  const readonlyPassword = env.READONLY_DB_PASSWORD || randomSecret();
  const dbAdminPassword = env.DB_ADMIN_PASSWORD || randomSecret();
  const encryptionKey = env.ENCRYPTION_KEY || randomEncryptionKey();

  const connectionUser = env.DB_ADMIN_USER || env.DB_USER || process.env.DB_USER || "postgres";
  const connectionPassword = env.DB_ADMIN_PASSWORD || env.DB_PASSWORD || process.env.DB_PASSWORD || "";

  process.env.DB_USER = connectionUser;
  process.env.DB_PASSWORD = connectionPassword;
  process.env.DB_NAME = dbName;
  process.env.DB_HOST = dbHost;
  process.env.DB_PORT = dbPort;
  process.env.ENCRYPTION_KEY = encryptionKey;

  const pool = require("../src/db");
  const { ensureSchema } = require("../src/db/schema");
  const { applyRlsPolicies, ensureSecurityTables } = require("../src/db/securitySchema");
  const encryption = require("../src/utils/encryption");

  await ensureSchema();
  await ensureSecurityTables(pool);

  const client = await pool.connect();
  try {
    if (connectionUser !== adminRole) {
      await ensureRole(client, adminRole, dbAdminPassword);
      await ensureRole(client, appRole, appPassword);
      await ensureRole(client, readonlyRole, readonlyPassword);
    } else {
      console.log("Role creation skipped: connected as db_admin, existing roles are reused.");
    }
    await transferOwnership(client, dbName, adminRole);
    await grantLeastPrivileges(client, adminRole, appRole, readonlyRole);
    await applyRlsPolicies(client, { appUser: appRole, readonlyUser: readonlyRole });

    const encrypted = {
      patients: await encryptExistingFields(client, "patients", ["diagnosis", "notes"], encryption),
      medical_records: await encryptExistingFields(client, "medical_records", ["complaints", "diagnosis", "prescriptions", "recommendations", "notes"], encryption),
      medical_documents: await encryptExistingFields(client, "medical_documents", ["content", "diagnosis", "recommendations"], encryption)
    };

    writeEnvFile(envPath, {
      ...env,
      DB_HOST: dbHost,
      DB_PORT: dbPort,
      DB_NAME: dbName,
      DB_USER: appRole,
      DB_PASSWORD: appPassword,
      APP_DB_USER: appRole,
      APP_DB_PASSWORD: appPassword,
      DB_ADMIN_USER: adminRole,
      DB_ADMIN_PASSWORD: dbAdminPassword,
      READONLY_DB_USER: readonlyRole,
      READONLY_DB_PASSWORD: readonlyPassword,
      DB_MIGRATE_ON_START: "false",
      JWT_EXPIRES_IN: env.JWT_EXPIRES_IN || "1h",
      ENCRYPTION_KEY: encryptionKey,
      EXPORT_DATA_INTERVAL_MS: env.EXPORT_DATA_INTERVAL_MS || "0"
    });

    console.log("Security provisioning completed.");
    console.log(`Encrypted rows: patients=${encrypted.patients}, medical_records=${encrypted.medical_records}, medical_documents=${encrypted.medical_documents}`);
    console.log("Runtime DB_USER is now app_user. Use npm run db:migrate for future schema changes.");
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Security provisioning failed:", err.message);
  process.exit(1);
});
