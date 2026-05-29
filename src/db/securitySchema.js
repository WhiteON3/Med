const pool = require("./index");

async function addColumn(client, table, column, definition) {
  await client.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${definition}`);
}

async function ensureSecurityTables(client = pool) {
  await addColumn(client, "users", "failed_login_attempts", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(client, "users", "locked_until", "TIMESTAMP");
  await addColumn(client, "users", "last_failed_login_at", "TIMESTAMP");
  await addColumn(client, "users", "token_version", "INTEGER NOT NULL DEFAULT 0");

  await addColumn(client, "audit_logs", "user_agent", "TEXT");
  await addColumn(client, "audit_logs", "success", "BOOLEAN DEFAULT true");
  await client.query("CREATE INDEX IF NOT EXISTS audit_logs_entity_idx ON audit_logs (entity_type, entity_id)");
  await client.query("CREATE INDEX IF NOT EXISTS audit_logs_success_idx ON audit_logs (success)");

  await client.query(`
    CREATE TABLE IF NOT EXISTS user_sessions (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      refresh_token_hash TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      expires_at TIMESTAMP NOT NULL,
      revoked_at TIMESTAMP,
      is_active BOOLEAN NOT NULL DEFAULT true
    )
  `);
  await addColumn(client, "user_sessions", "user_id", "INTEGER REFERENCES users(id) ON DELETE CASCADE");
  await addColumn(client, "user_sessions", "refresh_token_hash", "TEXT");
  await addColumn(client, "user_sessions", "ip_address", "TEXT");
  await addColumn(client, "user_sessions", "user_agent", "TEXT");
  await addColumn(client, "user_sessions", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn(client, "user_sessions", "expires_at", "TIMESTAMP DEFAULT (NOW() + INTERVAL '1 hour')");
  await addColumn(client, "user_sessions", "revoked_at", "TIMESTAMP");
  await addColumn(client, "user_sessions", "is_active", "BOOLEAN NOT NULL DEFAULT true");
  await client.query("UPDATE user_sessions SET refresh_token_hash = 'legacy-' || id WHERE refresh_token_hash IS NULL OR refresh_token_hash = ''");
  await client.query("UPDATE user_sessions SET expires_at = created_at + INTERVAL '1 hour' WHERE expires_at IS NULL");
  await client.query("ALTER TABLE user_sessions ALTER COLUMN user_id SET NOT NULL");
  await client.query("ALTER TABLE user_sessions ALTER COLUMN refresh_token_hash SET NOT NULL");
  await client.query("ALTER TABLE user_sessions ALTER COLUMN expires_at SET NOT NULL");
  await client.query("ALTER TABLE user_sessions ALTER COLUMN is_active SET DEFAULT true");
  await client.query("CREATE UNIQUE INDEX IF NOT EXISTS user_sessions_refresh_hash_idx ON user_sessions (refresh_token_hash)");
  await client.query("CREATE INDEX IF NOT EXISTS user_sessions_user_active_idx ON user_sessions (user_id, is_active, expires_at DESC)");

  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'users_failed_login_attempts_nonnegative'
      ) THEN
        ALTER TABLE users
        ADD CONSTRAINT users_failed_login_attempts_nonnegative
        CHECK (failed_login_attempts >= 0);
      END IF;
    END $$;
  `);
}

function roleLiteral(roleName) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(roleName)) {
    throw new Error(`Unsafe PostgreSQL role name: ${roleName}`);
  }
  return roleName;
}

async function applyRlsPolicies(client = pool, {
  appUser = "app_user",
  readonlyUser = "readonly_user"
} = {}) {
  const appRole = roleLiteral(appUser);
  const readonlyRole = roleLiteral(readonlyUser);

  await client.query("ALTER TABLE patients ENABLE ROW LEVEL SECURITY");
  await client.query("ALTER TABLE appointments ENABLE ROW LEVEL SECURITY");
  await client.query("ALTER TABLE payments ENABLE ROW LEVEL SECURITY");

  await client.query("DROP POLICY IF EXISTS patients_app_user_select ON patients");
  await client.query("DROP POLICY IF EXISTS patients_app_user_insert ON patients");
  await client.query("DROP POLICY IF EXISTS patients_app_user_update ON patients");
  await client.query("DROP POLICY IF EXISTS patients_app_user_delete ON patients");
  await client.query("DROP POLICY IF EXISTS patients_readonly_select ON patients");

  await client.query(`
    CREATE POLICY patients_app_user_select ON patients
    FOR SELECT TO ${appRole}
    USING (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND user_id = NULLIF(current_setting('app.current_user_id', true), '')::integer
      )
      OR (
        current_setting('app.current_role', true) = 'doctor'
        AND EXISTS (
          SELECT 1
          FROM appointments a
          WHERE a.patient_id = patients.id
            AND a.doctor_id = NULLIF(current_setting('app.current_doctor_id', true), '')::integer
        )
      )
    )
  `);
  await client.query(`
    CREATE POLICY patients_app_user_insert ON patients
    FOR INSERT TO ${appRole}
    WITH CHECK (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND user_id = NULLIF(current_setting('app.current_user_id', true), '')::integer
      )
    )
  `);
  await client.query(`
    CREATE POLICY patients_app_user_update ON patients
    FOR UPDATE TO ${appRole}
    USING (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND user_id = NULLIF(current_setting('app.current_user_id', true), '')::integer
      )
    )
    WITH CHECK (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND user_id = NULLIF(current_setting('app.current_user_id', true), '')::integer
      )
    )
  `);
  await client.query(`
    CREATE POLICY patients_app_user_delete ON patients
    FOR DELETE TO ${appRole}
    USING (current_setting('app.current_role', true) = 'admin')
  `);
  await client.query(`
    CREATE POLICY patients_readonly_select ON patients
    FOR SELECT TO ${readonlyRole}
    USING (true)
  `);

  await client.query("DROP POLICY IF EXISTS appointments_app_user_select ON appointments");
  await client.query("DROP POLICY IF EXISTS appointments_app_user_insert ON appointments");
  await client.query("DROP POLICY IF EXISTS appointments_app_user_update ON appointments");
  await client.query("DROP POLICY IF EXISTS appointments_app_user_delete ON appointments");
  await client.query("DROP POLICY IF EXISTS appointments_readonly_select ON appointments");
  await client.query(`
    CREATE POLICY appointments_app_user_select ON appointments
    FOR SELECT TO ${appRole}
    USING (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND patient_id = NULLIF(current_setting('app.current_patient_id', true), '')::integer
      )
      OR (
        current_setting('app.current_role', true) = 'doctor'
        AND doctor_id = NULLIF(current_setting('app.current_doctor_id', true), '')::integer
      )
    )
  `);
  await client.query(`
    CREATE POLICY appointments_app_user_insert ON appointments
    FOR INSERT TO ${appRole}
    WITH CHECK (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND patient_id = NULLIF(current_setting('app.current_patient_id', true), '')::integer
      )
      OR (
        current_setting('app.current_role', true) = 'doctor'
        AND doctor_id = NULLIF(current_setting('app.current_doctor_id', true), '')::integer
      )
    )
  `);
  await client.query(`
    CREATE POLICY appointments_app_user_update ON appointments
    FOR UPDATE TO ${appRole}
    USING (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND patient_id = NULLIF(current_setting('app.current_patient_id', true), '')::integer
      )
      OR (
        current_setting('app.current_role', true) = 'doctor'
        AND doctor_id = NULLIF(current_setting('app.current_doctor_id', true), '')::integer
      )
    )
    WITH CHECK (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND patient_id = NULLIF(current_setting('app.current_patient_id', true), '')::integer
      )
      OR (
        current_setting('app.current_role', true) = 'doctor'
        AND doctor_id = NULLIF(current_setting('app.current_doctor_id', true), '')::integer
      )
    )
  `);
  await client.query(`
    CREATE POLICY appointments_app_user_delete ON appointments
    FOR DELETE TO ${appRole}
    USING (current_setting('app.current_role', true) = 'admin')
  `);
  await client.query(`
    CREATE POLICY appointments_readonly_select ON appointments
    FOR SELECT TO ${readonlyRole}
    USING (true)
  `);

  await client.query("DROP POLICY IF EXISTS payments_app_user_select ON payments");
  await client.query("DROP POLICY IF EXISTS payments_app_user_insert ON payments");
  await client.query("DROP POLICY IF EXISTS payments_app_user_update ON payments");
  await client.query("DROP POLICY IF EXISTS payments_app_user_delete ON payments");
  await client.query("DROP POLICY IF EXISTS payments_readonly_select ON payments");
  await client.query(`
    CREATE POLICY payments_app_user_select ON payments
    FOR SELECT TO ${appRole}
    USING (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND patient_id = NULLIF(current_setting('app.current_patient_id', true), '')::integer
      )
      OR (
        current_setting('app.current_role', true) = 'doctor'
        AND EXISTS (
          SELECT 1
          FROM appointments a
          WHERE a.id = payments.appointment_id
            AND a.doctor_id = NULLIF(current_setting('app.current_doctor_id', true), '')::integer
        )
      )
    )
  `);
  await client.query(`
    CREATE POLICY payments_app_user_insert ON payments
    FOR INSERT TO ${appRole}
    WITH CHECK (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND patient_id = NULLIF(current_setting('app.current_patient_id', true), '')::integer
      )
      OR (
        current_setting('app.current_role', true) = 'doctor'
        AND EXISTS (
          SELECT 1
          FROM appointments a
          WHERE a.id = payments.appointment_id
            AND a.doctor_id = NULLIF(current_setting('app.current_doctor_id', true), '')::integer
        )
      )
    )
  `);
  await client.query(`
    CREATE POLICY payments_app_user_update ON payments
    FOR UPDATE TO ${appRole}
    USING (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND patient_id = NULLIF(current_setting('app.current_patient_id', true), '')::integer
        AND COALESCE(status, 'pending') = 'pending'
      )
    )
    WITH CHECK (
      current_setting('app.current_role', true) = 'admin'
      OR (
        current_setting('app.current_role', true) = 'patient'
        AND patient_id = NULLIF(current_setting('app.current_patient_id', true), '')::integer
      )
    )
  `);
  await client.query(`
    CREATE POLICY payments_app_user_delete ON payments
    FOR DELETE TO ${appRole}
    USING (current_setting('app.current_role', true) = 'admin')
  `);
  await client.query(`
    CREATE POLICY payments_readonly_select ON payments
    FOR SELECT TO ${readonlyRole}
    USING (true)
  `);
}

module.exports = {
  applyRlsPolicies,
  ensureSecurityTables
};
