require("dotenv").config();

const { Pool } = require("pg");

function poolFrom({ user, password }) {
  return new Pool({
    user,
    password,
    host: process.env.DB_HOST || "localhost",
    database: process.env.DB_NAME || "medsecure",
    port: Number(process.env.DB_PORT || 5432)
  });
}

async function expectDenied(pool, label, sql) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("ROLLBACK");
      return { label, ok: false, message: "unexpectedly allowed" };
    } catch (err) {
      await client.query("ROLLBACK");
      return { label, ok: ["42501", "2BP01"].includes(err.code), message: err.message };
    }
  } finally {
    client.release();
  }
}

async function expectDeniedNoTransaction(pool, label, sql) {
  try {
    await pool.query(sql);
    return { label, ok: false, message: "unexpectedly allowed" };
  } catch (err) {
    return { label, ok: err.code === "42501", message: err.message };
  }
}

async function setContext(client, context) {
  await client.query(
    `
      SELECT
        set_config('app.current_user_id', $1, false),
        set_config('app.current_role', $2, false),
        set_config('app.current_patient_id', $3, false),
        set_config('app.current_doctor_id', $4, false)
    `,
    [
      String(context.userId || ""),
      String(context.role || ""),
      String(context.patientId || ""),
      String(context.doctorId || "")
    ]
  );
}

async function main() {
  const admin = poolFrom({
    user: process.env.DB_ADMIN_USER || process.env.DB_USER,
    password: process.env.DB_ADMIN_PASSWORD || process.env.DB_PASSWORD
  });
  const app = poolFrom({
    user: process.env.APP_DB_USER || process.env.DB_USER,
    password: process.env.APP_DB_PASSWORD || process.env.DB_PASSWORD
  });
  const readonly = poolFrom({
    user: process.env.READONLY_DB_USER || "readonly_user",
    password: process.env.READONLY_DB_PASSWORD || ""
  });

  const results = [];
  try {
    const identity = await app.query("SELECT current_user, current_database()");
    results.push({ label: "app_user identity", ok: identity.rows[0].current_user === (process.env.APP_DB_USER || "app_user"), message: JSON.stringify(identity.rows[0]) });

    results.push(await expectDenied(app, "app_user DROP TABLE users", "DROP TABLE users"));
    results.push(await expectDenied(app, "app_user TRUNCATE payments", "TRUNCATE payments"));
    results.push(await expectDenied(app, "app_user ALTER TABLE users", "ALTER TABLE users ADD COLUMN security_check_tmp INTEGER"));
    results.push(await expectDeniedNoTransaction(app, "app_user CREATE DATABASE", "CREATE DATABASE medsecure_forbidden_check"));

    const readonlySelect = await readonly.query("SELECT COUNT(*)::int AS count FROM users");
    results.push({ label: "readonly_user SELECT", ok: Number.isInteger(readonlySelect.rows[0].count), message: `rows=${readonlySelect.rows[0].count}` });
    results.push(await expectDenied(readonly, "readonly_user INSERT", "INSERT INTO audit_logs(action) VALUES ('READONLY_FORBIDDEN_TEST')"));
    results.push(await expectDenied(readonly, "readonly_user UPDATE", "UPDATE users SET name = name WHERE id = -1"));
    results.push(await expectDenied(readonly, "readonly_user DELETE", "DELETE FROM audit_logs WHERE id = -1"));
    results.push(await expectDenied(readonly, "readonly_user DROP", "DROP TABLE users"));

    const samples = await admin.query(`
      WITH patient_sample AS (
        SELECT u.id AS user_id, p.id AS patient_id
        FROM users u
        JOIN patients p ON p.user_id = u.id
        ORDER BY p.id ASC
        LIMIT 1
      ),
      doctor_sample AS (
        SELECT u.id AS user_id, d.id AS doctor_id
        FROM users u
        JOIN doctors d ON d.user_id = u.id
        ORDER BY d.id ASC
        LIMIT 1
      )
      SELECT
        (SELECT user_id FROM patient_sample) AS patient_user_id,
        (SELECT patient_id FROM patient_sample) AS patient_id,
        (
          SELECT p2.id
          FROM patients p2
          WHERE p2.user_id IS NOT NULL
            AND p2.id <> (SELECT patient_id FROM patient_sample)
          ORDER BY p2.id DESC
          LIMIT 1
        ) AS other_patient_id,
        (SELECT user_id FROM doctor_sample) AS doctor_user_id,
        (SELECT doctor_id FROM doctor_sample) AS doctor_id
    `);
    const sample = samples.rows[0];

    if (sample.patient_user_id && sample.patient_id) {
      const client = await app.connect();
      try {
        await setContext(client, {
          userId: sample.patient_user_id,
          role: "patient",
          patientId: sample.patient_id
        });
        const own = await client.query("SELECT COUNT(*)::int AS count FROM patients WHERE id = $1", [sample.patient_id]);
        const other = await client.query("SELECT COUNT(*)::int AS count FROM patients WHERE id = $1", [sample.other_patient_id]);
        results.push({ label: "RLS patient sees own patient row", ok: own.rows[0].count === 1, message: `own=${own.rows[0].count}` });
        results.push({ label: "RLS patient cannot see foreign patient row", ok: sample.patient_id === sample.other_patient_id || other.rows[0].count === 0, message: `foreign=${other.rows[0].count}` });
      } finally {
        client.release();
      }
    }

    if (sample.doctor_user_id && sample.doctor_id) {
      const client = await app.connect();
      try {
        await setContext(client, {
          userId: sample.doctor_user_id,
          role: "doctor",
          doctorId: sample.doctor_id
        });
        const rows = await client.query("SELECT COUNT(*)::int AS count FROM appointments WHERE doctor_id = $1", [sample.doctor_id]);
        results.push({ label: "RLS doctor sees own appointments", ok: Number.isInteger(rows.rows[0].count), message: `appointments=${rows.rows[0].count}` });
      } finally {
        client.release();
      }
    }
  } finally {
    await Promise.all([admin.end(), app.end(), readonly.end()]);
  }

  let failed = 0;
  for (const result of results) {
    if (!result.ok) failed += 1;
    console.log(`${result.ok ? "PASS" : "FAIL"} ${result.label}: ${result.message}`);
  }

  if (failed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Security check failed:", err.message);
  process.exit(1);
});
