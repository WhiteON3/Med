const pool = require("./index");
const bcrypt = require("bcrypt");
const { splitLegacyName, buildFullName } = require("../utils/userProfile");
const { ensureSecurityTables } = require("./securitySchema");

async function addColumn(table, column, definition) {
  await pool.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${definition}`);
}

async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'patient',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await addColumn("users", "name", "TEXT NOT NULL DEFAULT ''");
  await addColumn("users", "email", "TEXT");
  await addColumn("users", "password", "TEXT NOT NULL DEFAULT ''");
  await addColumn("users", "role", "TEXT NOT NULL DEFAULT 'patient'");
  await addColumn("users", "first_name", "TEXT");
  await addColumn("users", "last_name", "TEXT");
  await addColumn("users", "date_of_birth", "DATE");
  await addColumn("users", "phone", "TEXT");
  await addColumn("users", "consent_to_personal_data", "BOOLEAN NOT NULL DEFAULT false");
  await addColumn("users", "consent_date", "TIMESTAMP");
  await addColumn("users", "consent_ip", "TEXT");
  await addColumn("users", "consent_user_agent", "TEXT");
  await addColumn("users", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  try {
    await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique_idx ON users (email)");
  } catch (err) {
    console.warn("[schema] users.email unique index was not created:", err.message);
  }
  await pool.query(`
    UPDATE users
    SET first_name = CASE
          WHEN first_name IS NULL OR TRIM(first_name) = '' THEN NULLIF(split_part(TRIM(name), ' ', 1), '')
          ELSE first_name
        END,
        last_name = CASE
          WHEN last_name IS NULL OR TRIM(last_name) = '' THEN NULLIF(TRIM(regexp_replace(TRIM(name), '^\\S+\\s*', '')), '')
          ELSE last_name
        END
    WHERE NULLIF(TRIM(name), '') IS NOT NULL
  `);
  await pool.query(`
    UPDATE users
    SET name = NULLIF(TRIM(CONCAT_WS(' ', NULLIF(first_name, ''), NULLIF(last_name, ''))), '')
    WHERE (name IS NULL OR TRIM(name) = '')
      AND (NULLIF(first_name, '') IS NOT NULL OR NULLIF(last_name, '') IS NOT NULL)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS clinic_settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      clinic_name TEXT NOT NULL DEFAULT 'WHITE-ONE',
      clinic_subtitle TEXT DEFAULT 'медицинская клиника',
      clinic_description TEXT DEFAULT '',
      clinic_phone TEXT DEFAULT '',
      clinic_email TEXT DEFAULT '',
      clinic_address TEXT DEFAULT '',
      clinic_site TEXT DEFAULT '',
      theme TEXT DEFAULT 'light',
      accent TEXT DEFAULT '#2f8cff',
      currency TEXT DEFAULT 'RUB',
      workday_start TIME DEFAULT '09:00',
      workday_end TIME DEFAULT '18:00',
      working_days JSONB DEFAULT '["mon", "tue", "wed", "thu", "fri"]'::jsonb,
      notifications_enabled BOOLEAN DEFAULT true,
      email_notifications BOOLEAN DEFAULT true,
      sms_notifications BOOLEAN DEFAULT false,
      appointment_reminders BOOLEAN DEFAULT true,
      patient_self_booking BOOLEAN DEFAULT true,
      patient_can_cancel BOOLEAN DEFAULT true,
      doctor_can_complete BOOLEAN DEFAULT true,
      strict_role_check BOOLEAN DEFAULT true,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumn("clinic_settings", "clinic_name", "TEXT NOT NULL DEFAULT 'WHITE-ONE'");
  await addColumn("clinic_settings", "clinic_subtitle", "TEXT DEFAULT 'медицинская клиника'");
  await addColumn("clinic_settings", "clinic_description", "TEXT DEFAULT ''");
  await addColumn("clinic_settings", "clinic_phone", "TEXT DEFAULT ''");
  await addColumn("clinic_settings", "clinic_email", "TEXT DEFAULT ''");
  await addColumn("clinic_settings", "clinic_address", "TEXT DEFAULT ''");
  await addColumn("clinic_settings", "clinic_site", "TEXT DEFAULT ''");
  await addColumn("clinic_settings", "theme", "TEXT DEFAULT 'light'");
  await addColumn("clinic_settings", "accent", "TEXT DEFAULT '#2f8cff'");
  await addColumn("clinic_settings", "currency", "TEXT DEFAULT 'RUB'");
  await addColumn("clinic_settings", "workday_start", "TIME DEFAULT '09:00'");
  await addColumn("clinic_settings", "workday_end", "TIME DEFAULT '18:00'");
  await addColumn("clinic_settings", "working_days", "JSONB DEFAULT '[\"mon\", \"tue\", \"wed\", \"thu\", \"fri\"]'::jsonb");
  await addColumn("clinic_settings", "notifications_enabled", "BOOLEAN DEFAULT true");
  await addColumn("clinic_settings", "email_notifications", "BOOLEAN DEFAULT true");
  await addColumn("clinic_settings", "sms_notifications", "BOOLEAN DEFAULT false");
  await addColumn("clinic_settings", "appointment_reminders", "BOOLEAN DEFAULT true");
  await addColumn("clinic_settings", "patient_self_booking", "BOOLEAN DEFAULT true");
  await addColumn("clinic_settings", "patient_can_cancel", "BOOLEAN DEFAULT true");
  await addColumn("clinic_settings", "doctor_can_complete", "BOOLEAN DEFAULT true");
  await addColumn("clinic_settings", "strict_role_check", "BOOLEAN DEFAULT true");
  await addColumn("clinic_settings", "updated_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query(`
    INSERT INTO clinic_settings (id)
    VALUES (1)
    ON CONFLICT (id) DO NOTHING
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      role TEXT,
      action TEXT NOT NULL,
      entity_type TEXT,
      entity_id INTEGER,
      ip_address TEXT,
      details JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumn("audit_logs", "user_id", "INTEGER REFERENCES users(id) ON DELETE SET NULL");
  await addColumn("audit_logs", "role", "TEXT");
  await addColumn("audit_logs", "action", "TEXT NOT NULL DEFAULT 'unknown'");
  await addColumn("audit_logs", "entity_type", "TEXT");
  await addColumn("audit_logs", "entity_id", "INTEGER");
  await addColumn("audit_logs", "ip_address", "TEXT");
  await addColumn("audit_logs", "details", "JSONB DEFAULT '{}'::jsonb");
  await addColumn("audit_logs", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query("CREATE INDEX IF NOT EXISTS audit_logs_user_id_idx ON audit_logs (user_id)");
  await pool.query("CREATE INDEX IF NOT EXISTS audit_logs_action_idx ON audit_logs (action)");
  await pool.query("CREATE INDEX IF NOT EXISTS audit_logs_created_at_idx ON audit_logs (created_at DESC)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ai_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      role TEXT,
      message TEXT,
      response TEXT,
      intent TEXT,
      status TEXT,
      ip_address TEXT,
      user_agent TEXT,
      action_type TEXT,
      action_payload JSONB DEFAULT '{}'::jsonb,
      success BOOLEAN DEFAULT true,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumn("ai_logs", "user_id", "INTEGER REFERENCES users(id) ON DELETE SET NULL");
  await addColumn("ai_logs", "role", "TEXT");
  await addColumn("ai_logs", "message", "TEXT");
  await addColumn("ai_logs", "response", "TEXT");
  await addColumn("ai_logs", "intent", "TEXT");
  await addColumn("ai_logs", "status", "TEXT");
  await addColumn("ai_logs", "ip_address", "TEXT");
  await addColumn("ai_logs", "user_agent", "TEXT");
  await addColumn("ai_logs", "action_type", "TEXT");
  await addColumn("ai_logs", "action_payload", "JSONB DEFAULT '{}'::jsonb");
  await addColumn("ai_logs", "success", "BOOLEAN DEFAULT true");
  await addColumn("ai_logs", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query("CREATE INDEX IF NOT EXISTS ai_logs_user_id_idx ON ai_logs (user_id)");
  await pool.query("CREATE INDEX IF NOT EXISTS ai_logs_intent_idx ON ai_logs (intent)");
  await pool.query("CREATE INDEX IF NOT EXISTS ai_logs_status_idx ON ai_logs (status)");
  await pool.query("CREATE INDEX IF NOT EXISTS ai_logs_action_type_idx ON ai_logs (action_type)");
  await pool.query("CREATE INDEX IF NOT EXISTS ai_logs_created_at_idx ON ai_logs (created_at DESC)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'system_notification',
      is_read BOOLEAN NOT NULL DEFAULT false,
      entity_type TEXT NOT NULL DEFAULT 'system',
      entity_id INTEGER,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumn("notifications", "user_id", "INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE");
  await addColumn("notifications", "title", "TEXT NOT NULL DEFAULT ''");
  await addColumn("notifications", "message", "TEXT NOT NULL DEFAULT ''");
  await addColumn("notifications", "type", "TEXT NOT NULL DEFAULT 'system_notification'");
  await addColumn("notifications", "is_read", "BOOLEAN NOT NULL DEFAULT false");
  await addColumn("notifications", "entity_type", "TEXT NOT NULL DEFAULT 'system'");
  await addColumn("notifications", "entity_id", "INTEGER");
  await addColumn("notifications", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query("UPDATE notifications SET title = COALESCE(NULLIF(title, ''), 'Уведомление')");
  await pool.query("UPDATE notifications SET message = COALESCE(message, '')");
  await pool.query("UPDATE notifications SET is_read = false WHERE is_read IS NULL");
  await pool.query(`
    UPDATE notifications
    SET type = 'system_notification'
    WHERE type IS NULL OR type NOT IN (
      'appointment_created',
      'appointment_cancelled',
      'appointment_completed',
      'new_payment',
      'payment_paid',
      'payment_cancelled',
      'doctor_new_appointment',
      'system_notification'
    )
  `);
  await pool.query(`
    UPDATE notifications
    SET entity_type = 'system'
    WHERE entity_type IS NULL OR entity_type NOT IN ('appointment', 'payment', 'system')
  `);
  await pool.query("ALTER TABLE notifications ALTER COLUMN title SET NOT NULL");
  await pool.query("ALTER TABLE notifications ALTER COLUMN message SET NOT NULL");
  await pool.query("ALTER TABLE notifications ALTER COLUMN type SET NOT NULL");
  await pool.query("ALTER TABLE notifications ALTER COLUMN is_read SET NOT NULL");
  await pool.query("ALTER TABLE notifications ALTER COLUMN entity_type SET NOT NULL");
  await pool.query("CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON notifications (user_id, created_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS notifications_user_unread_idx ON notifications (user_id, is_read, created_at DESC)");
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'notifications_type_check'
      ) THEN
        ALTER TABLE notifications
        ADD CONSTRAINT notifications_type_check
        CHECK (type IN (
          'appointment_created',
          'appointment_cancelled',
          'appointment_completed',
          'new_payment',
          'payment_paid',
          'payment_cancelled',
          'doctor_new_appointment',
          'system_notification'
        ));
      END IF;
    END $$;
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'notifications_entity_type_check'
      ) THEN
        ALTER TABLE notifications
        ADD CONSTRAINT notifications_entity_type_check
        CHECK (entity_type IN ('appointment', 'payment', 'system'));
      END IF;
    END $$;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS patients (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      visits INTEGER DEFAULT 0,
      age INTEGER,
      diagnosis TEXT,
      notes TEXT,
      status TEXT DEFAULT 'active',
      created_by INTEGER,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await addColumn("patients", "user_id", "INTEGER REFERENCES users(id) ON DELETE CASCADE");
  await addColumn("patients", "name", "TEXT NOT NULL DEFAULT ''");
  await addColumn("patients", "email", "TEXT");
  await addColumn("patients", "phone", "TEXT");
  await addColumn("patients", "visits", "INTEGER DEFAULT 0");
  await addColumn("patients", "age", "INTEGER");
  await addColumn("patients", "diagnosis", "TEXT");
  await addColumn("patients", "notes", "TEXT");
  await addColumn("patients", "status", "TEXT DEFAULT 'active'");
  await addColumn("patients", "created_by", "INTEGER");
  await addColumn("patients", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("patients", "updated_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS doctors (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT,
      specialization TEXT,
      experience INTEGER,
      salary INTEGER,
      status TEXT DEFAULT 'active',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await addColumn("doctors", "user_id", "INTEGER REFERENCES users(id) ON DELETE CASCADE");
  await addColumn("doctors", "name", "TEXT NOT NULL DEFAULT ''");
  await addColumn("doctors", "email", "TEXT");
  await addColumn("doctors", "specialization", "TEXT");
  await addColumn("doctors", "experience", "INTEGER");
  await addColumn("doctors", "salary", "INTEGER");
  await addColumn("doctors", "status", "TEXT DEFAULT 'active'");
  await addColumn("doctors", "is_active", "BOOLEAN DEFAULT true");
  await addColumn("doctors", "availability_status", "TEXT DEFAULT 'active'");
  await addColumn("doctors", "inactive_until", "DATE");
  await addColumn("doctors", "inactive_reason", "TEXT");
  await addColumn("doctors", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("doctors", "updated_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS services (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      category TEXT,
      requirements TEXT,
      preparation TEXT,
      suitable_for TEXT,
      process TEXT,
      process_description TEXT,
      price NUMERIC(12, 2) NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'RUB',
      duration INTEGER NOT NULL DEFAULT 30,
      status TEXT DEFAULT 'active',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await addColumn("services", "name", "TEXT NOT NULL DEFAULT ''");
  await addColumn("services", "description", "TEXT");
  await addColumn("services", "category", "TEXT");
  await addColumn("services", "requirements", "TEXT");
  await addColumn("services", "preparation", "TEXT");
  await addColumn("services", "suitable_for", "TEXT");
  await addColumn("services", "process", "TEXT");
  await addColumn("services", "process_description", "TEXT");
  await addColumn("services", "price", "NUMERIC(12, 2) NOT NULL DEFAULT 0");
  await addColumn("services", "currency", "TEXT NOT NULL DEFAULT 'RUB'");
  await addColumn("services", "duration", "INTEGER NOT NULL DEFAULT 30");
  await addColumn("services", "status", "TEXT DEFAULT 'active'");
  await addColumn("services", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("services", "updated_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query(`
    ALTER TABLE services
    ALTER COLUMN price TYPE NUMERIC(12, 2)
    USING CASE
      WHEN price::text ~ '^[0-9]+([.][0-9]+)?$' THEN price::numeric
      ELSE 0
    END
  `);
  await pool.query(`
    ALTER TABLE services
    ALTER COLUMN duration TYPE INTEGER
    USING CASE
      WHEN duration::text ~ '^[0-9]+$' THEN duration::integer
      ELSE 30
    END
  `);
  await pool.query("UPDATE services SET currency = 'RUB' WHERE currency IS NULL OR TRIM(currency) = ''");
  await pool.query("UPDATE services SET duration = 30 WHERE duration IS NULL OR duration <= 0");
  await pool.query("UPDATE services SET price = 0 WHERE price IS NULL OR price < 0");
  await pool.query("UPDATE services SET status = 'active' WHERE status IS NULL OR status NOT IN ('active', 'inactive')");
  await pool.query(`
    UPDATE services
    SET process_description = process
    WHERE (process_description IS NULL OR TRIM(process_description) = '')
      AND process IS NOT NULL
      AND TRIM(process) <> ''
  `);
  await pool.query(`
    UPDATE services
    SET process = process_description
    WHERE (process IS NULL OR TRIM(process) = '')
      AND process_description IS NOT NULL
      AND TRIM(process_description) <> ''
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS doctor_services (
      id SERIAL PRIMARY KEY,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (doctor_id, service_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS doctor_working_hours (
      id SERIAL PRIMARY KEY,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      day_of_week INTEGER NOT NULL,
      start_time TIME,
      end_time TIME,
      is_working BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumn("doctor_working_hours", "doctor_id", "INTEGER REFERENCES doctors(id) ON DELETE CASCADE");
  await addColumn("doctor_working_hours", "day_of_week", "INTEGER NOT NULL DEFAULT 1");
  await addColumn("doctor_working_hours", "start_time", "TIME");
  await addColumn("doctor_working_hours", "end_time", "TIME");
  await addColumn("doctor_working_hours", "is_working", "BOOLEAN NOT NULL DEFAULT false");
  await addColumn("doctor_working_hours", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("doctor_working_hours", "updated_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query(`
    UPDATE doctor_working_hours
    SET start_time = NULL,
        end_time = NULL
    WHERE is_working = false
  `);
  await pool.query(`
    INSERT INTO doctor_working_hours (doctor_id, day_of_week, start_time, end_time, is_working)
    SELECT
      d.id,
      day.day_of_week,
      CASE WHEN day.day_of_week BETWEEN 1 AND 5 THEN COALESCE(cs.workday_start, '09:00'::time) ELSE NULL END,
      CASE WHEN day.day_of_week BETWEEN 1 AND 5 THEN COALESCE(cs.workday_end, '18:00'::time) ELSE NULL END,
      day.day_of_week BETWEEN 1 AND 5
    FROM doctors d
    CROSS JOIN generate_series(1, 7) AS day(day_of_week)
    LEFT JOIN clinic_settings cs ON cs.id = 1
    ON CONFLICT DO NOTHING
  `);
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS doctor_working_hours_doctor_day_idx ON doctor_working_hours (doctor_id, day_of_week)");
  await pool.query("CREATE INDEX IF NOT EXISTS doctor_working_hours_doctor_idx ON doctor_working_hours (doctor_id)");
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'doctor_working_hours_day_check'
      ) THEN
        ALTER TABLE doctor_working_hours
        ADD CONSTRAINT doctor_working_hours_day_check
        CHECK (day_of_week BETWEEN 1 AND 7);
      END IF;
    END $$;
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'doctor_working_hours_time_check'
      ) THEN
        ALTER TABLE doctor_working_hours
        ADD CONSTRAINT doctor_working_hours_time_check
        CHECK (
          (is_working = false)
          OR (start_time IS NOT NULL AND end_time IS NOT NULL AND start_time < end_time)
        );
      END IF;
    END $$;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS doctor_breaks (
      id SERIAL PRIMARY KEY,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      day_of_week INTEGER NOT NULL,
      start_time TIME NOT NULL,
      end_time TIME NOT NULL,
      title TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumn("doctor_breaks", "doctor_id", "INTEGER REFERENCES doctors(id) ON DELETE CASCADE");
  await addColumn("doctor_breaks", "day_of_week", "INTEGER NOT NULL DEFAULT 1");
  await addColumn("doctor_breaks", "start_time", "TIME");
  await addColumn("doctor_breaks", "end_time", "TIME");
  await addColumn("doctor_breaks", "title", "TEXT");
  await addColumn("doctor_breaks", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query("CREATE INDEX IF NOT EXISTS doctor_breaks_doctor_day_idx ON doctor_breaks (doctor_id, day_of_week)");
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'doctor_breaks_day_check'
      ) THEN
        ALTER TABLE doctor_breaks
        ADD CONSTRAINT doctor_breaks_day_check
        CHECK (day_of_week BETWEEN 1 AND 7);
      END IF;
    END $$;
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'doctor_breaks_time_check'
      ) THEN
        ALTER TABLE doctor_breaks
        ADD CONSTRAINT doctor_breaks_time_check
        CHECK (start_time < end_time);
      END IF;
    END $$;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS doctor_absences (
      id SERIAL PRIMARY KEY,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      reason TEXT,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumn("doctor_absences", "doctor_id", "INTEGER REFERENCES doctors(id) ON DELETE CASCADE");
  await addColumn("doctor_absences", "type", "TEXT NOT NULL DEFAULT 'unavailable'");
  await addColumn("doctor_absences", "start_date", "DATE");
  await addColumn("doctor_absences", "end_date", "DATE");
  await addColumn("doctor_absences", "reason", "TEXT");
  await addColumn("doctor_absences", "created_by", "INTEGER REFERENCES users(id) ON DELETE SET NULL");
  await addColumn("doctor_absences", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("doctor_absences", "updated_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query("CREATE INDEX IF NOT EXISTS doctor_absences_doctor_dates_idx ON doctor_absences (doctor_id, start_date, end_date)");
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'doctor_absences_type_check'
      ) THEN
        ALTER TABLE doctor_absences
        ADD CONSTRAINT doctor_absences_type_check
        CHECK (type IN ('vacation', 'sick_leave', 'personal', 'training', 'unavailable'));
      END IF;
    END $$;
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'doctor_absences_dates_check'
      ) THEN
        ALTER TABLE doctor_absences
        ADD CONSTRAINT doctor_absences_dates_check
        CHECK (start_date <= end_date);
      END IF;
    END $$;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS doctor_schedule_exceptions (
      id SERIAL PRIMARY KEY,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      date DATE NOT NULL,
      start_time TIME,
      end_time TIME,
      is_working BOOLEAN NOT NULL DEFAULT false,
      reason TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumn("doctor_schedule_exceptions", "doctor_id", "INTEGER REFERENCES doctors(id) ON DELETE CASCADE");
  await addColumn("doctor_schedule_exceptions", "date", "DATE");
  await addColumn("doctor_schedule_exceptions", "start_time", "TIME");
  await addColumn("doctor_schedule_exceptions", "end_time", "TIME");
  await addColumn("doctor_schedule_exceptions", "is_working", "BOOLEAN NOT NULL DEFAULT false");
  await addColumn("doctor_schedule_exceptions", "reason", "TEXT");
  await addColumn("doctor_schedule_exceptions", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS doctor_schedule_exceptions_doctor_date_idx ON doctor_schedule_exceptions (doctor_id, date)");
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'doctor_schedule_exceptions_time_check'
      ) THEN
        ALTER TABLE doctor_schedule_exceptions
        ADD CONSTRAINT doctor_schedule_exceptions_time_check
        CHECK (
          (is_working = false)
          OR (start_time IS NOT NULL AND end_time IS NOT NULL AND start_time < end_time)
        );
      END IF;
    END $$;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS appointments (
      id SERIAL PRIMARY KEY,
      patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
      service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
      date DATE NOT NULL,
      time TIME NOT NULL,
      status TEXT DEFAULT 'active',
      comment TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await addColumn("appointments", "patient_id", "INTEGER REFERENCES patients(id) ON DELETE CASCADE");
  await addColumn("appointments", "doctor_id", "INTEGER REFERENCES doctors(id) ON DELETE SET NULL");
  await addColumn("appointments", "service_id", "INTEGER REFERENCES services(id) ON DELETE SET NULL");
  await addColumn("appointments", "date", "DATE");
  await addColumn("appointments", "time", "TIME");
  await addColumn("appointments", "status", "TEXT DEFAULT 'active'");
  await addColumn("appointments", "comment", "TEXT");
  await addColumn("appointments", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("appointments", "updated_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query("CREATE INDEX IF NOT EXISTS appointments_doctor_date_idx ON appointments (doctor_id, date)");
  try {
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS appointments_active_doctor_date_time_idx
      ON appointments (doctor_id, date, time)
      WHERE status = 'active' AND doctor_id IS NOT NULL
    `);
  } catch (err) {
    console.warn("[schema] active appointment unique slot index was not created:", err.message);
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS appointment_history (
      id SERIAL PRIMARY KEY,
      appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      old_status TEXT,
      new_status TEXT,
      changed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      changed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      comment TEXT
    )
  `);

  await addColumn("appointment_history", "appointment_id", "INTEGER REFERENCES appointments(id) ON DELETE CASCADE");
  await addColumn("appointment_history", "action", "TEXT NOT NULL DEFAULT 'updated'");
  await addColumn("appointment_history", "old_status", "TEXT");
  await addColumn("appointment_history", "new_status", "TEXT");
  await addColumn("appointment_history", "changed_by_user_id", "INTEGER REFERENCES users(id) ON DELETE SET NULL");
  await addColumn("appointment_history", "changed_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("appointment_history", "comment", "TEXT");
  await pool.query(`
    INSERT INTO appointment_history (appointment_id, action, old_status, new_status, changed_by_user_id, changed_at, comment)
    SELECT a.id, 'created', NULL, COALESCE(a.status, 'active'), NULL, COALESCE(a.created_at, NOW()), 'Создано системой'
    FROM appointments a
    WHERE NOT EXISTS (
      SELECT 1 FROM appointment_history h WHERE h.appointment_id = a.id
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS appointment_history_appointment_id_idx ON appointment_history (appointment_id)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS medical_records (
      id SERIAL PRIMARY KEY,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
      appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
      complaints TEXT,
      diagnosis TEXT,
      prescriptions TEXT,
      recommendations TEXT,
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumn("medical_records", "patient_id", "INTEGER REFERENCES patients(id) ON DELETE CASCADE");
  await addColumn("medical_records", "doctor_id", "INTEGER REFERENCES doctors(id) ON DELETE SET NULL");
  await addColumn("medical_records", "appointment_id", "INTEGER REFERENCES appointments(id) ON DELETE SET NULL");
  await addColumn("medical_records", "complaints", "TEXT");
  await addColumn("medical_records", "diagnosis", "TEXT");
  await addColumn("medical_records", "prescriptions", "TEXT");
  await addColumn("medical_records", "recommendations", "TEXT");
  await addColumn("medical_records", "notes", "TEXT");
  await addColumn("medical_records", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("medical_records", "updated_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query("CREATE INDEX IF NOT EXISTS medical_records_patient_created_idx ON medical_records (patient_id, created_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS medical_records_doctor_created_idx ON medical_records (doctor_id, created_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS medical_records_appointment_idx ON medical_records (appointment_id)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS medical_files (
      id SERIAL PRIMARY KEY,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      medical_record_id INTEGER REFERENCES medical_records(id) ON DELETE SET NULL,
      uploaded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      file_name TEXT NOT NULL,
      file_url TEXT NOT NULL,
      file_type TEXT NOT NULL,
      file_size BIGINT NOT NULL DEFAULT 0,
      description TEXT,
      storage_name TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumn("medical_files", "patient_id", "INTEGER REFERENCES patients(id) ON DELETE CASCADE");
  await addColumn("medical_files", "medical_record_id", "INTEGER REFERENCES medical_records(id) ON DELETE SET NULL");
  await addColumn("medical_files", "uploaded_by_user_id", "INTEGER REFERENCES users(id) ON DELETE SET NULL");
  await addColumn("medical_files", "file_name", "TEXT NOT NULL DEFAULT 'file'");
  await addColumn("medical_files", "file_url", "TEXT NOT NULL DEFAULT ''");
  await addColumn("medical_files", "file_type", "TEXT NOT NULL DEFAULT 'application/octet-stream'");
  await addColumn("medical_files", "file_size", "BIGINT NOT NULL DEFAULT 0");
  await addColumn("medical_files", "description", "TEXT");
  await addColumn("medical_files", "storage_name", "TEXT");
  await addColumn("medical_files", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query("CREATE INDEX IF NOT EXISTS medical_files_patient_created_idx ON medical_files (patient_id, created_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS medical_files_record_idx ON medical_files (medical_record_id)");
  await pool.query("CREATE INDEX IF NOT EXISTS medical_files_uploaded_by_idx ON medical_files (uploaded_by_user_id)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS medical_documents (
      id SERIAL PRIMARY KEY,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
      appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
      medical_record_id INTEGER REFERENCES medical_records(id) ON DELETE SET NULL,
      document_type TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT,
      diagnosis TEXT,
      recommendations TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      pdf_url TEXT,
      created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumn("medical_documents", "patient_id", "INTEGER REFERENCES patients(id) ON DELETE CASCADE");
  await addColumn("medical_documents", "doctor_id", "INTEGER REFERENCES doctors(id) ON DELETE SET NULL");
  await addColumn("medical_documents", "appointment_id", "INTEGER REFERENCES appointments(id) ON DELETE SET NULL");
  await addColumn("medical_documents", "medical_record_id", "INTEGER REFERENCES medical_records(id) ON DELETE SET NULL");
  await addColumn("medical_documents", "document_type", "TEXT NOT NULL DEFAULT 'doctor_conclusion'");
  await addColumn("medical_documents", "title", "TEXT NOT NULL DEFAULT 'Медицинский документ'");
  await addColumn("medical_documents", "content", "TEXT");
  await addColumn("medical_documents", "diagnosis", "TEXT");
  await addColumn("medical_documents", "recommendations", "TEXT");
  await addColumn("medical_documents", "status", "TEXT NOT NULL DEFAULT 'draft'");
  await addColumn("medical_documents", "pdf_url", "TEXT");
  await addColumn("medical_documents", "created_by_user_id", "INTEGER REFERENCES users(id) ON DELETE SET NULL");
  await addColumn("medical_documents", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("medical_documents", "updated_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query(`
    UPDATE medical_documents
    SET document_type = 'doctor_conclusion'
    WHERE document_type IS NULL
       OR document_type NOT IN ('patient_extract', 'medical_certificate', 'doctor_conclusion')
  `);
  await pool.query(`
    UPDATE medical_documents
    SET status = 'draft'
    WHERE status IS NULL
       OR status NOT IN ('draft', 'issued', 'cancelled')
  `);
  await pool.query("UPDATE medical_documents SET title = 'Медицинский документ' WHERE title IS NULL OR TRIM(title) = ''");
  await pool.query("CREATE INDEX IF NOT EXISTS medical_documents_patient_created_idx ON medical_documents (patient_id, created_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS medical_documents_doctor_created_idx ON medical_documents (doctor_id, created_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS medical_documents_appointment_idx ON medical_documents (appointment_id)");
  await pool.query("CREATE INDEX IF NOT EXISTS medical_documents_record_idx ON medical_documents (medical_record_id)");
  await pool.query("CREATE INDEX IF NOT EXISTS medical_documents_type_status_idx ON medical_documents (document_type, status)");
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'medical_documents_type_check'
      ) THEN
        ALTER TABLE medical_documents
        ADD CONSTRAINT medical_documents_type_check
        CHECK (document_type IN ('patient_extract', 'medical_certificate', 'doctor_conclusion'));
      END IF;
    END $$;
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'medical_documents_status_check'
      ) THEN
        ALTER TABLE medical_documents
        ADD CONSTRAINT medical_documents_status_check
        CHECK (status IN ('draft', 'issued', 'cancelled'));
      END IF;
    END $$;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS payments (
      id SERIAL PRIMARY KEY,
      patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
      appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
      service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
      patient_name TEXT,
      service_name TEXT,
      amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'RUB',
      method TEXT DEFAULT 'cash',
      payment_method TEXT DEFAULT 'cash',
      status TEXT DEFAULT 'pending',
      paid_at TIMESTAMP,
      payment_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      comment TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await addColumn("payments", "patient_id", "INTEGER REFERENCES patients(id) ON DELETE CASCADE");
  await addColumn("payments", "appointment_id", "INTEGER REFERENCES appointments(id) ON DELETE SET NULL");
  await addColumn("payments", "service_id", "INTEGER REFERENCES services(id) ON DELETE SET NULL");
  await addColumn("payments", "patient_name", "TEXT");
  await addColumn("payments", "service_name", "TEXT");
  await addColumn("payments", "amount", "NUMERIC(12, 2) NOT NULL DEFAULT 0");
  await addColumn("payments", "currency", "TEXT NOT NULL DEFAULT 'RUB'");
  await addColumn("payments", "method", "TEXT DEFAULT 'cash'");
  await addColumn("payments", "payment_method", "TEXT DEFAULT 'cash'");
  await addColumn("payments", "status", "TEXT DEFAULT 'pending'");
  await addColumn("payments", "paid_at", "TIMESTAMP");
  await addColumn("payments", "payment_date", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("payments", "comment", "TEXT");
  await addColumn("payments", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("payments", "updated_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await pool.query(`
    ALTER TABLE payments
    ALTER COLUMN amount TYPE NUMERIC(12, 2)
    USING CASE
      WHEN amount::text ~ '^[0-9]+([.][0-9]+)?$' THEN amount::numeric
      ELSE 0
    END
  `);
  await pool.query("ALTER TABLE payments ALTER COLUMN amount SET DEFAULT 0");
  await pool.query("UPDATE payments SET amount = 0 WHERE amount IS NULL OR amount < 0");
  await pool.query("ALTER TABLE payments ALTER COLUMN amount SET NOT NULL");
  await pool.query("ALTER TABLE payments ALTER COLUMN paid_at DROP DEFAULT");
  await pool.query("ALTER TABLE payments ALTER COLUMN paid_at DROP NOT NULL");
  await pool.query("ALTER TABLE payments ALTER COLUMN paid_at TYPE TIMESTAMP USING paid_at::timestamp");
  await pool.query("UPDATE payments SET currency = 'RUB' WHERE currency IS NULL OR TRIM(currency) = ''");
  await pool.query(`
    UPDATE payments p
    SET currency = COALESCE(s.currency, 'RUB')
    FROM services s
    WHERE s.id = p.service_id
      AND (p.currency IS NULL OR p.currency = 'RUB')
  `);
  await pool.query(`
    UPDATE payments p
    SET service_id = a.service_id,
        patient_id = a.patient_id
    FROM appointments a
    WHERE a.id = p.appointment_id
      AND (p.service_id IS NULL OR p.patient_id IS NULL)
  `);
  await pool.query(`
    UPDATE payments p
    SET patient_name = COALESCE(NULLIF(p.patient_name, ''), pt.name, u.name, pt.email, u.email, 'Пациент')
    FROM patients pt
    LEFT JOIN users u ON u.id = pt.user_id
    WHERE pt.id = p.patient_id
      AND (p.patient_name IS NULL OR TRIM(p.patient_name) = '')
  `);
  await pool.query(`
    UPDATE payments p
    SET service_name = COALESCE(NULLIF(p.service_name, ''), s.name, 'Услуга')
    FROM services s
    WHERE s.id = p.service_id
      AND (p.service_name IS NULL OR TRIM(p.service_name) = '')
  `);
  await pool.query(`
    UPDATE payments
    SET payment_method = CASE
      WHEN LOWER(COALESCE(payment_method, method, 'cash')) IN ('cash', 'card', 'online', 'balance') THEN LOWER(COALESCE(payment_method, method, 'cash'))
      WHEN LOWER(COALESCE(payment_method, method, 'cash')) IN ('transfer', 'bank') THEN 'online'
      ELSE 'cash'
    END
  `);
  await pool.query("UPDATE payments SET method = payment_method");
  await pool.query(`
    UPDATE payments
    SET status = CASE
      WHEN LOWER(COALESCE(status, 'pending')) IN ('pending', 'paid', 'cancelled', 'failed', 'refunded') THEN LOWER(COALESCE(status, 'pending'))
      ELSE 'pending'
    END
  `);
  await pool.query("UPDATE payments SET paid_at = COALESCE(paid_at, payment_date, created_at, NOW()) WHERE status = 'paid' AND paid_at IS NULL");
  await pool.query("UPDATE payments SET paid_at = NULL WHERE status IN ('pending', 'cancelled', 'failed')");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS payment_history (
      id SERIAL PRIMARY KEY,
      payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
      old_status TEXT,
      new_status TEXT,
      changed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      changed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      comment TEXT
    )
  `);

  await addColumn("payment_history", "payment_id", "INTEGER REFERENCES payments(id) ON DELETE CASCADE");
  await addColumn("payment_history", "old_status", "TEXT");
  await addColumn("payment_history", "new_status", "TEXT");
  await addColumn("payment_history", "changed_by_user_id", "INTEGER REFERENCES users(id) ON DELETE SET NULL");
  await addColumn("payment_history", "changed_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
  await addColumn("payment_history", "comment", "TEXT");
  await pool.query(`
    INSERT INTO payment_history (payment_id, old_status, new_status, changed_by_user_id, comment)
    SELECT p.id, NULL, COALESCE(p.status, 'pending'), NULL, 'Создано системой'
    FROM payments p
    WHERE NOT EXISTS (
      SELECT 1 FROM payment_history h WHERE h.payment_id = p.id
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS payments_patient_id_idx ON payments (patient_id)");
  await pool.query("CREATE INDEX IF NOT EXISTS payments_appointment_id_idx ON payments (appointment_id)");
  await pool.query("CREATE INDEX IF NOT EXISTS payments_service_id_idx ON payments (service_id)");
  await pool.query("CREATE INDEX IF NOT EXISTS payments_status_idx ON payments (status)");
  await pool.query("CREATE INDEX IF NOT EXISTS payment_history_payment_id_idx ON payment_history (payment_id)");
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'payments_status_check'
      ) THEN
        ALTER TABLE payments
        ADD CONSTRAINT payments_status_check
        CHECK (status IN ('pending', 'paid', 'cancelled', 'failed', 'refunded'));
      END IF;
    END $$;
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'payments_method_check'
      ) THEN
        ALTER TABLE payments
        ADD CONSTRAINT payments_method_check
        CHECK (payment_method IN ('cash', 'card', 'online', 'balance'));
      END IF;
    END $$;
  `);

  await ensureDataSafetyConstraints();

  await backfillRoleUsers({
    table: "patients",
    role: "patient",
    defaultPassword: "patient123"
  });

  await backfillRoleUsers({
    table: "doctors",
    role: "doctor",
    defaultPassword: "123456"
  });

  await ensureUserRoleIntegrity();

  await backfillServiceMedicalContent();
  await backfillDoctorServices();
  await pruneDoctorServiceLinks();
  await ensureServiceIntegrity();
  await ensureSecurityTables(pool);
}

async function ensureDataSafetyConstraints() {
  await pool.query("UPDATE patients SET status = 'active' WHERE status IS NULL OR status NOT IN ('active', 'inactive')");
  await pool.query("UPDATE doctors SET status = 'active' WHERE status IS NULL OR status NOT IN ('active', 'inactive')");
  await pool.query("UPDATE doctors SET availability_status = 'active' WHERE availability_status IS NULL OR availability_status NOT IN ('active', 'inactive', 'vacation', 'sick_leave')");
  await pool.query("UPDATE appointments SET status = 'active' WHERE status IS NULL OR status NOT IN ('active', 'completed', 'cancelled')");
  await pool.query("UPDATE services SET currency = 'RUB' WHERE currency IS NULL OR currency NOT IN ('RUB', 'USD', 'EUR')");

  const constraints = [
    {
      name: "patients_status_check",
      sql: "ALTER TABLE patients ADD CONSTRAINT patients_status_check CHECK (status IN ('active', 'inactive'))"
    },
    {
      name: "doctors_status_check",
      sql: "ALTER TABLE doctors ADD CONSTRAINT doctors_status_check CHECK (status IN ('active', 'inactive'))"
    },
    {
      name: "doctors_availability_status_check",
      sql: "ALTER TABLE doctors ADD CONSTRAINT doctors_availability_status_check CHECK (availability_status IN ('active', 'inactive', 'vacation', 'sick_leave'))"
    },
    {
      name: "appointments_status_check",
      sql: "ALTER TABLE appointments ADD CONSTRAINT appointments_status_check CHECK (status IN ('active', 'completed', 'cancelled'))"
    },
    {
      name: "services_currency_check",
      sql: "ALTER TABLE services ADD CONSTRAINT services_currency_check CHECK (currency IN ('RUB', 'USD', 'EUR'))"
    }
  ];

  for (const constraint of constraints) {
    await pool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = '${constraint.name}'
        ) THEN
          ${constraint.sql};
        END IF;
      END $$;
    `);
  }
}

async function ensureUserRoleIntegrity() {
  await pool.query(`
    UPDATE users
    SET role = LOWER(TRIM(COALESCE(role, 'patient')))
  `);

  await pool.query(`
    UPDATE users
    SET role = 'patient'
    WHERE role IS NULL
       OR role = ''
       OR role NOT IN ('admin', 'doctor', 'patient')
  `);

  await pool.query(`
    UPDATE users u
    SET role = 'doctor'
    FROM doctors d
    WHERE d.user_id = u.id
      AND u.role <> 'admin'
  `);

  await pool.query(`
    UPDATE users u
    SET role = 'patient'
    FROM patients p
    WHERE p.user_id = u.id
      AND u.role NOT IN ('admin', 'doctor')
  `);

  await pool.query(`
    DO $$
    DECLARE
      promoted_id INTEGER;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin') THEN
        SELECT u.id
        INTO promoted_id
        FROM users u
        WHERE NOT EXISTS (SELECT 1 FROM doctors d WHERE d.user_id = u.id)
          AND NOT EXISTS (SELECT 1 FROM patients p WHERE p.user_id = u.id)
        ORDER BY u.id ASC
        LIMIT 1;

        IF promoted_id IS NULL THEN
          SELECT id INTO promoted_id FROM users ORDER BY id ASC LIMIT 1;
        END IF;

        IF promoted_id IS NOT NULL THEN
          UPDATE users SET role = 'admin' WHERE id = promoted_id;
        END IF;
      END IF;
    END $$;
  `);

  await pool.query("UPDATE users SET role = 'patient' WHERE role IS NULL");
  await pool.query("ALTER TABLE users ALTER COLUMN role SET DEFAULT 'patient'");
  await pool.query("ALTER TABLE users ALTER COLUMN role SET NOT NULL");
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check'
      ) THEN
        ALTER TABLE users
        ADD CONSTRAINT users_role_check
        CHECK (role IN ('admin', 'doctor', 'patient'));
      END IF;
    END $$;
  `);
}

async function backfillRoleUsers({ table, role, defaultPassword }) {
  const rows = await pool.query(
    `SELECT id, name, email
     FROM ${table}
     WHERE user_id IS NULL
       AND email IS NOT NULL
       AND TRIM(email) <> ''`
  );

  if (!rows.rows.length) return;

  const hashedPassword = await bcrypt.hash(defaultPassword, 10);

  for (const item of rows.rows) {
    const email = item.email.toLowerCase().trim();
    const fallbackName = item.name?.trim() || email.split("@")[0];
    const legacyName = splitLegacyName(fallbackName);
    const name = buildFullName(legacyName.first_name, legacyName.last_name, fallbackName);

    const existingUser = await pool.query(
      "SELECT id, role FROM users WHERE email = $1",
      [email]
    );

    let userId = existingUser.rows[0]?.id;

    if (existingUser.rows[0] && existingUser.rows[0].role !== role) {
      continue;
    }

    if (!userId) {
      const created = await pool.query(
        `INSERT INTO users (name, first_name, last_name, email, password, role)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [name, legacyName.first_name || name, legacyName.last_name || null, email, hashedPassword, role]
      );
      userId = created.rows[0].id;
    }

    await pool.query(
      `UPDATE ${table}
       SET user_id = $1,
           updated_at = NOW()
       WHERE id = $2 AND user_id IS NULL`,
      [userId, item.id]
    );
  }
}

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]+/g, " ")
    .trim();
}

function specialtyKey(value) {
  const text = normalizeText(value);
  if (/стомат|зуб|дент/.test(text)) return "dentist";
  if (/кардиолог|кардио|серд|экг/.test(text)) return "cardiologist";
  if (/невролог|невро|головн|нерв/.test(text)) return "neurologist";
  if (/дерматолог|дермат|кож/.test(text)) return "dermatologist";
  if (/эндокринолог|гормон|сахар|щитовид/.test(text)) return "endocrinologist";
  if (/гастроэнтеролог|гастро|желуд|брюшн/.test(text)) return "gastroenterologist";
  if (/офтальмолог|окулист|зрен|глаз/.test(text)) return "ophthalmologist";
  if (/(^|\s)(лор|отоларинголог|ухо|ушн|горло|горла|носа|нос|носовой|носовая|носовые)(\s|$)/.test(text)) return "otolaryngologist";
  if (/педиатр|детск|ребен/.test(text)) return "pediatrician";
  if (/процедур|медицинская сестра|инъекц|перевяз/.test(text)) return "procedural";
  if (/гинеколог|гинек/.test(text)) return "gynecologist";
  if (/уролог|почек|почки|мочев/.test(text)) return "urologist";
  if (/хирург|операц|удален|шов/.test(text)) return "surgeon";
  if (/ортопед|травмат|сустав|перелом/.test(text)) return "orthopedist";
  if (/психотерап/.test(text)) return "psychotherapist";
  if (/терапевт|терапия/.test(text)) return "therapist";
  return null;
}

function doctorCanPerformService(doctor, service) {
  const spec = normalizeText(doctor.specialization);
  const serviceText = normalizeText(`${service.name || ""} ${service.category || ""}`);

  if (!spec || !serviceText) return false;

  const doctorKey = specialtyKey(spec);
  const serviceKey = specialtyKey(serviceText);
  if (serviceKey && doctorKey === serviceKey) return true;
  if (doctorKey && serviceText.includes(spec)) return true;

  const rules = [
    { doctor: /стомат|зуб|дент/, service: /стомат|зуб|дент|чистк|кариес|пломб|брекет|десн/ },
    { doctor: /(^|\s)терапевт|врач общей практики/, service: /терапевт|терапия|анализ|кров|моч|глюкоз|холестерин|справк|документ|профилактич|давлен|простуд|орви|лечение|контрольн|спирометр|узи брюш|узи почек|узи щитовид|инъекц/ },
    { doctor: /хирург|операц/, service: /хирург|операц|удален|шов/ },
    { doctor: /кардиолог|кардио|серд/, service: /кардиолог|кардио|серд|экг/ },
    { doctor: /невролог|невро/, service: /невролог|невро|головн|нерв/ },
    { doctor: /лор|отоларинголог/, service: /лор|отоларинголог|ухо|ушн|горл|серн|промыван.*(ух|нос)|(^|\s)нос(а|у|ом)?(\s|$)/ },
    { doctor: /ортопед|травмат/, service: /ортопед|травмат|сустав|перелом/ },
    { doctor: /педиатр|детск/, service: /педиатр|детск|ребен|анализ|кров|моч|справк|документ|осмотр|профилактич|простуд|орви|инъекц|контрольн/ },
    { doctor: /гинеколог|гинек/, service: /гинеколог|гинек/ },
    { doctor: /дерматолог|дермат/, service: /дерматолог|дермат|кож/ },
    { doctor: /процедур|медицинская сестра/, service: /процедур|инъекц|перевяз|рана|шв|кров|анализ|моч/ },
    { doctor: /уролог/, service: /почек|почки|мочев|моч/ },
    { doctor: /офтальмолог|окулист|зрен/, service: /офтальмолог|окулист|зрен|глаз/ }
  ];

  return rules.some((rule) => rule.doctor.test(spec) && rule.service.test(serviceText));
}

function isBlank(value) {
  return value === null || value === undefined || String(value).trim() === "";
}

function isWeakDescription(value) {
  const text = String(value || "").trim();
  return text.length < 40;
}

function serviceMedicalContent(service) {
  const text = normalizeText(`${service.name || ""} ${service.category || ""}`);

  if (/чистк.*зуб|профессиональн.*гигиен|стомат/.test(text) && /чистк|гигиен/.test(text)) {
    return {
      description: "Профессиональная гигиена полости рта с удалением мягкого и плотного налёта.",
      requirements: "Требуется для профилактики кариеса, воспаления дёсен, неприятного запаха и поддержания здоровья зубов.",
      suitable_for: "Подходит пациентам с зубным налётом, кровоточивостью дёсен, брекетами или плановой профилактикой.",
      process: "Врач очищает зубы аппаратными и ручными инструментами, полирует поверхность эмали и даёт рекомендации по уходу.",
      preparation: "Специальная подготовка не требуется; перед визитом достаточно обычной гигиены полости рта."
    };
  }

  if (/кариес|пломб/.test(text)) {
    return {
      description: "Лечение кариеса с восстановлением формы и функции зуба современным пломбировочным материалом.",
      requirements: "Требуется при боли, чувствительности, потемнении эмали или обнаружении кариозной полости.",
      suitable_for: "Подходит пациентам с начальными и средними кариозными поражениями без выраженных осложнений.",
      process: "Стоматолог проводит осмотр, очищает поражённые ткани, устанавливает пломбу и проверяет прикус.",
      preparation: "Специальная подготовка не требуется; желательно поесть за 1-2 часа до приёма."
    };
  }

  if (/удален.*зуб/.test(text)) {
    return {
      description: "Хирургическое удаление зуба при невозможности сохранить его терапевтическим лечением.",
      requirements: "Требуется при разрушении зуба, осложнённом воспалении, травме или подготовке к ортодонтическому лечению.",
      suitable_for: "Подходит пациентам после очного осмотра стоматолога-хирурга и оценки снимков.",
      process: "Врач выполняет местную анестезию, аккуратно удаляет зуб, обрабатывает лунку и объясняет уход после процедуры.",
      preparation: "Перед визитом рекомендуется поесть, сообщить врачу о лекарствах, аллергиях и хронических заболеваниях."
    };
  }

  if (/кардиолог|экг|серд/.test(text)) {
    return {
      description: "Оценка работы сердца, сосудов, давления и факторов риска сердечно-сосудистых заболеваний.",
      requirements: "Требуется при боли или дискомфорте в груди, одышке, перебоях сердцебиения, повышенном давлении или профилактическом контроле.",
      suitable_for: "Подходит взрослым пациентам с жалобами на сердце, гипертонией, наследственными рисками или перед нагрузками.",
      process: "Врач уточняет жалобы и анамнез, проводит осмотр, анализирует показатели и назначает обследования или лечение.",
      preparation: "Возьмите результаты прошлых ЭКГ, анализов и список принимаемых лекарств; за час до визита избегайте тяжёлой нагрузки."
    };
  }

  if (/невролог|мрт|головн|нерв/.test(text)) {
    return {
      description: "Оценка состояния нервной системы, головных болей, чувствительности, движений и координации.",
      requirements: "Требуется при головной боли, головокружении, онемении, боли в спине, нарушении сна или после травм.",
      suitable_for: "Подходит пациентам с неврологическими жалобами, хроническими болями и необходимостью контроля лечения.",
      process: "Врач собирает анамнез, проверяет рефлексы, чувствительность и координацию, затем даёт план обследования и терапии.",
      preparation: "Возьмите результаты МРТ, КТ, выписки и список препаратов, если они есть."
    };
  }

  if (/дермат|кож/.test(text)) {
    return {
      description: "Осмотр кожи, волос и ногтей с оценкой высыпаний, новообразований и признаков воспаления.",
      requirements: "Требуется при сыпи, зуде, шелушении, изменении родинок, акне или длительном раздражении кожи.",
      suitable_for: "Подходит взрослым пациентам с острыми и хроническими кожными жалобами.",
      process: "Врач осматривает кожу, уточняет образ жизни и лечение, при необходимости назначает анализы или дерматоскопию.",
      preparation: "Не наносите лечебные мази и плотную косметику на область жалоб за несколько часов до визита."
    };
  }

  if (/эндокринолог|гормон|сахар/.test(text)) {
    return {
      description: "Оценка гормонального фона, обмена веществ, функции щитовидной железы и уровня глюкозы.",
      requirements: "Требуется при изменении веса, усталости, жажде, нарушении цикла, выпадении волос или повышенном сахаре.",
      suitable_for: "Подходит пациентам с подозрением на эндокринные нарушения, диабет или необходимость контроля терапии.",
      process: "Врач анализирует жалобы, осмотр и результаты анализов, после чего формирует план обследования и лечения.",
      preparation: "Возьмите свежие анализы и список лекарств; если планируется сдача крови, уточните необходимость голода заранее."
    };
  }

  if (/гастро|жкт|брюш|желуд/.test(text)) {
    return {
      description: "Оценка состояния органов пищеварения, жалоб со стороны желудка, кишечника, печени и желчного пузыря.",
      requirements: "Требуется при боли в животе, изжоге, тошноте, нарушении стула, вздутии или профилактическом обследовании.",
      suitable_for: "Подходит пациентам с острыми и хроническими жалобами со стороны ЖКТ.",
      process: "Врач уточняет питание и симптомы, проводит осмотр, оценивает анализы и рекомендует диагностику или лечение.",
      preparation: "Возьмите результаты УЗИ, анализов и выписки; за сутки желательно избегать тяжёлой пищи и алкоголя."
    };
  }

  if (/узи/.test(text)) {
    return {
      description: "Ультразвуковое исследование для визуальной оценки внутренних органов и мягких тканей.",
      requirements: "Требуется для уточнения диагноза, контроля лечения, профилактического осмотра или оценки жалоб.",
      suitable_for: "Подходит пациентам по направлению врача или при необходимости безопасной неинвазивной диагностики.",
      process: "Специалист наносит гель на область исследования, проводит датчиком и фиксирует диагностическое заключение.",
      preparation: /брюш/.test(text)
        ? "За 6-8 часов до УЗИ брюшной полости желательно не есть; воду можно пить небольшими порциями."
        : "Специальная подготовка обычно не требуется, если врач не дал дополнительных рекомендаций."
    };
  }

  if (/кт|флюор|рентген/.test(text)) {
    return {
      description: "Лучевое диагностическое исследование для оценки органов грудной клетки и выявления патологических изменений.",
      requirements: "Требуется при кашле, одышке, боли в груди, контроле после заболеваний или профилактическом обследовании.",
      suitable_for: "Подходит взрослым пациентам по назначению врача или в рамках профилактического контроля.",
      process: "Пациент располагается у аппарата, выполняет инструкции специалиста, после чего врач описывает полученные изображения.",
      preparation: "Снимите металлические предметы в зоне исследования и возьмите предыдущие снимки, если они есть."
    };
  }

  if (/анализ|тест|covid|кров|моч/.test(text)) {
    return {
      description: "Лабораторное исследование биоматериала для оценки показателей здоровья и уточнения диагноза.",
      requirements: "Требуется для диагностики, профилактического контроля, оценки воспаления, обмена веществ или эффективности лечения.",
      suitable_for: "Подходит пациентам по назначению врача, перед обследованием или для регулярного контроля состояния.",
      process: "Медицинский специалист оформляет направление, берёт биоматериал и передаёт его в лабораторию для анализа.",
      preparation: /кров|сахар|биохим|гормон/.test(text)
        ? "Кровь обычно сдают утром натощак; за сутки желательно избегать алкоголя и чрезмерной нагрузки."
        : "Следуйте стандартным правилам сбора биоматериала и уточните детали у администратора перед визитом."
    };
  }

  if (/массаж/.test(text)) {
    return {
      description: "Лечебно-оздоровительная процедура для снижения мышечного напряжения и улучшения самочувствия.",
      requirements: "Требуется при мышечном напряжении, дискомфорте в спине, восстановлении после нагрузок или профилактике зажимов.",
      suitable_for: "Подходит пациентам без противопоказаний к массажу после консультации специалиста.",
      process: "Специалист уточняет жалобы, подбирает интенсивность воздействия и выполняет массаж выбранной зоны.",
      preparation: "Не ешьте плотно за 1-2 часа до процедуры и сообщите специалисту о боли, травмах и хронических заболеваниях."
    };
  }

  if (/капельниц|внутрив/.test(text)) {
    return {
      description: "Внутривенное введение назначенного раствора или препарата под контролем медицинского специалиста.",
      requirements: "Требуется при назначении врача для восполнения жидкости, введения лекарств или поддерживающей терапии.",
      suitable_for: "Подходит пациентам с назначением и отсутствием противопоказаний к внутривенной терапии.",
      process: "Специалист проверяет назначение, устанавливает венозный доступ, контролирует самочувствие и завершает процедуру.",
      preparation: "Возьмите назначение врача, поешьте заранее лёгкую пищу и сообщите об аллергиях на препараты."
    };
  }

  if (/вакцинац|привив/.test(text)) {
    return {
      description: "Профилактическая вакцинация для формирования иммунной защиты от инфекционных заболеваний.",
      requirements: "Требуется для плановой профилактики, подготовки к поездкам, работе или сезонной защите.",
      suitable_for: "Подходит пациентам без острых симптомов инфекции и противопоказаний к выбранной вакцине.",
      process: "Врач оценивает самочувствие, уточняет противопоказания, после чего проводится вакцинация и краткое наблюдение.",
      preparation: "За сутки избегайте алкоголя и тяжёлых нагрузок; при температуре или остром заболевании перенесите визит."
    };
  }

  if (/физиотерап/.test(text)) {
    return {
      description: "Аппаратная физиотерапевтическая процедура для восстановления, уменьшения боли и поддержки лечения.",
      requirements: "Требуется при реабилитации, хронической боли, воспалении или восстановлении после травм по назначению врача.",
      suitable_for: "Подходит пациентам после оценки противопоказаний и выбора безопасного режима воздействия.",
      process: "Специалист настраивает аппарат, размещает датчики или аппликаторы и контролирует состояние во время процедуры.",
      preparation: "Возьмите назначение врача и сообщите о кардиостимуляторе, беременности, температуре или онкологических заболеваниях."
    };
  }

  if (/шв/.test(text)) {
    return {
      description: "Удаление послеоперационных швов с оценкой состояния раны и рекомендациями по дальнейшему уходу.",
      requirements: "Требуется после операции или травмы, когда срок заживления позволяет безопасно снять шовный материал.",
      suitable_for: "Подходит пациентам после хирургических вмешательств при отсутствии признаков активного воспаления.",
      process: "Врач осматривает область шва, аккуратно удаляет материал, обрабатывает кожу и даёт рекомендации.",
      preparation: "Возьмите выписку или рекомендации хирурга и не наносите кремы на область шва перед визитом."
    };
  }

  if (/справк|документ/.test(text)) {
    return {
      description: "Оформление медицинской справки после проверки необходимых данных и оценки состояния пациента.",
      requirements: "Требуется для работы, учёбы, спорта, поездки или предоставления медицинского подтверждения.",
      suitable_for: "Подходит пациентам, которым нужен официальный медицинский документ по установленной форме.",
      process: "Врач сверяет данные, проводит осмотр или проверяет результаты обследований и оформляет справку.",
      preparation: "Возьмите паспорт, имеющиеся анализы и требования организации к форме справки."
    };
  }

  if (/домашн|выезд/.test(text)) {
    return {
      description: "Выезд врача на дом для осмотра, оценки состояния и назначения рекомендаций без посещения клиники.",
      requirements: "Требуется при температуре, слабости, ограниченной мобильности или необходимости консультации дома.",
      suitable_for: "Подходит взрослым пациентам, которым сложно приехать в клинику или нужен первичный осмотр на дому.",
      process: "Врач приезжает по адресу, уточняет жалобы, проводит осмотр, фиксирует рекомендации и план дальнейших действий.",
      preparation: "Подготовьте документы, список лекарств, результаты анализов и обеспечьте доступ к месту осмотра."
    };
  }

  if (/повтор/.test(text)) {
    return {
      description: "Повторная консультация для оценки динамики, результатов обследований и корректировки лечения.",
      requirements: "Требуется после первичного приёма, получения анализов, изменения симптомов или контроля назначений.",
      suitable_for: "Подходит пациентам, которые уже проходили консультацию и нуждаются в продолжении наблюдения.",
      process: "Врач обсуждает изменения состояния, анализирует результаты и обновляет рекомендации по лечению.",
      preparation: "Возьмите результаты обследований, дневник симптомов и список вопросов к врачу."
    };
  }

  return {
    description: "Медицинская услуга для первичной оценки состояния, уточнения жалоб и выбора дальнейшей тактики помощи.",
    requirements: "Требуется при появлении симптомов, профилактическом контроле или необходимости получить рекомендации специалиста.",
    suitable_for: "Подходит пациентам, которым нужна очная медицинская оценка и понятный план дальнейших действий.",
    process: "Специалист уточняет жалобы, проводит осмотр или процедуру, объясняет результат и даёт рекомендации.",
    preparation: "Специальная подготовка не требуется; возьмите медицинские документы и список принимаемых лекарств."
  };
}

async function backfillServiceMedicalContent() {
  const result = await pool.query(`
    SELECT
      id,
      name,
      category,
      description,
      requirements,
      suitable_for,
      process,
      process_description,
      preparation
    FROM services
  `);

  for (const service of result.rows) {
    const content = serviceMedicalContent(service);
    const needsUpdate = [
      service.requirements,
      service.suitable_for,
      service.process_description || service.process,
      service.preparation
    ].some(isBlank) || isWeakDescription(service.description);

    if (!needsUpdate) continue;

    await pool.query(
      `
        UPDATE services
        SET description = CASE
              WHEN description IS NULL OR TRIM(description) = '' OR LENGTH(TRIM(description)) < 40 THEN $2
              ELSE description
            END,
            requirements = CASE WHEN requirements IS NULL OR TRIM(requirements) = '' THEN $3 ELSE requirements END,
            suitable_for = CASE WHEN suitable_for IS NULL OR TRIM(suitable_for) = '' THEN $4 ELSE suitable_for END,
            process = CASE WHEN process IS NULL OR TRIM(process) = '' THEN $5 ELSE process END,
            process_description = CASE WHEN process_description IS NULL OR TRIM(process_description) = '' THEN $5 ELSE process_description END,
            preparation = CASE WHEN preparation IS NULL OR TRIM(preparation) = '' THEN $6 ELSE preparation END,
            updated_at = NOW()
        WHERE id = $1
      `,
      [
        service.id,
        content.description,
        content.requirements,
        content.suitable_for,
        content.process,
        content.preparation
      ]
    );
  }
}

async function ensureServiceIntegrity() {
  await pool.query(`
    UPDATE services
    SET category = 'Консультации'
    WHERE category IS NULL OR TRIM(category) = ''
  `);
  await pool.query(`
    UPDATE services
    SET description = 'Медицинская услуга для очной оценки состояния, уточнения жалоб и выбора дальнейшей тактики помощи.'
    WHERE description IS NULL OR TRIM(description) = ''
  `);
  await pool.query(`
    UPDATE services
    SET process_description = process
    WHERE (process_description IS NULL OR TRIM(process_description) = '')
      AND process IS NOT NULL
      AND TRIM(process) <> ''
  `);
  await pool.query(`
    UPDATE services
    SET process = process_description
    WHERE (process IS NULL OR TRIM(process) = '')
      AND process_description IS NOT NULL
      AND TRIM(process_description) <> ''
  `);
  await pool.query("UPDATE services SET price = 500 WHERE price IS NULL OR price <= 0");
  await pool.query("UPDATE services SET duration = 30 WHERE duration IS NULL OR duration <= 0");
  await pool.query("UPDATE services SET currency = 'RUB' WHERE currency IS NULL OR TRIM(currency) = ''");
  await pool.query("UPDATE services SET status = 'active' WHERE status IS NULL OR status NOT IN ('active', 'inactive')");

  await pool.query("ALTER TABLE services ALTER COLUMN name SET NOT NULL");
  await pool.query("ALTER TABLE services ALTER COLUMN category SET NOT NULL");
  await pool.query("ALTER TABLE services ALTER COLUMN description SET NOT NULL");
  await pool.query("ALTER TABLE services ALTER COLUMN price SET NOT NULL");
  await pool.query("ALTER TABLE services ALTER COLUMN currency SET NOT NULL");
  await pool.query("ALTER TABLE services ALTER COLUMN duration SET NOT NULL");
  await pool.query("ALTER TABLE services ALTER COLUMN status SET DEFAULT 'active'");
  await pool.query("ALTER TABLE services ALTER COLUMN currency SET DEFAULT 'RUB'");
  await pool.query("ALTER TABLE services ALTER COLUMN duration SET DEFAULT 30");

  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'services_name_not_blank_check'
      ) THEN
        ALTER TABLE services
        ADD CONSTRAINT services_name_not_blank_check
        CHECK (TRIM(name) <> '');
      END IF;
    END $$;
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'services_category_not_blank_check'
      ) THEN
        ALTER TABLE services
        ADD CONSTRAINT services_category_not_blank_check
        CHECK (TRIM(category) <> '');
      END IF;
    END $$;
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'services_description_not_blank_check'
      ) THEN
        ALTER TABLE services
        ADD CONSTRAINT services_description_not_blank_check
        CHECK (TRIM(description) <> '');
      END IF;
    END $$;
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'services_price_positive_check'
      ) THEN
        ALTER TABLE services
        ADD CONSTRAINT services_price_positive_check
        CHECK (price > 0);
      END IF;
    END $$;
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'services_duration_positive_check'
      ) THEN
        ALTER TABLE services
        ADD CONSTRAINT services_duration_positive_check
        CHECK (duration > 0);
      END IF;
    END $$;
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'services_status_check'
      ) THEN
        ALTER TABLE services
        ADD CONSTRAINT services_status_check
        CHECK (status IN ('active', 'inactive'));
      END IF;
    END $$;
  `);
}

async function cleanupDoctorServiceMismatches() {
  const result = await pool.query(`
    SELECT
      ds.doctor_id,
      ds.service_id,
      d.specialization,
      s.name,
      s.category
    FROM doctor_services ds
    JOIN doctors d ON d.id = ds.doctor_id
    JOIN services s ON s.id = ds.service_id
  `);

  for (const row of result.rows) {
    if (doctorCanPerformService(row, row)) continue;

    await pool.query(
      "DELETE FROM doctor_services WHERE doctor_id = $1 AND service_id = $2",
      [row.doctor_id, row.service_id]
    );
  }
}

async function backfillDoctorServices() {
  await pool.query(`
    UPDATE doctors
    SET is_active = true,
        availability_status = 'active',
        inactive_until = NULL,
        inactive_reason = NULL,
        updated_at = NOW()
    WHERE COALESCE(availability_status, 'active') <> 'active'
      AND inactive_until IS NOT NULL
      AND inactive_until < CURRENT_DATE
  `);

  const [doctors, services] = await Promise.all([
    pool.query(`
      SELECT id, specialization
      FROM doctors
      WHERE COALESCE(status, 'active') = 'active'
        AND COALESCE(is_active, true) = true
        AND COALESCE(availability_status, 'active') = 'active'
    `),
    pool.query("SELECT id, name, category FROM services")
  ]);

  if (!doctors.rows.length || !services.rows.length) return;

  for (const doctor of doctors.rows) {
    for (const service of services.rows) {
      if (!doctorCanPerformService(doctor, service)) continue;

      await pool.query(
        `
          INSERT INTO doctor_services (doctor_id, service_id)
          VALUES ($1, $2)
          ON CONFLICT (doctor_id, service_id) DO NOTHING
        `,
        [doctor.id, service.id]
      );
    }
  }

  await cleanupDoctorServiceMismatches();

  const [activeDoctors, activeServices] = await Promise.all([
    pool.query(`
      SELECT id, name, specialization
      FROM doctors
      WHERE COALESCE(status, 'active') = 'active'
        AND COALESCE(is_active, true) = true
        AND COALESCE(availability_status, 'active') = 'active'
    `),
    pool.query(`
      SELECT id, name, category
      FROM services
      WHERE COALESCE(status, 'active') = 'active'
    `)
  ]);

  for (const service of activeServices.rows) {
    const linked = await pool.query(
      `
        SELECT COUNT(*)::int AS count
        FROM doctor_services ds
        JOIN doctors d ON d.id = ds.doctor_id
        WHERE ds.service_id = $1
          AND COALESCE(d.status, 'active') = 'active'
          AND COALESCE(d.is_active, true) = true
          AND COALESCE(d.availability_status, 'active') = 'active'
      `,
      [service.id]
    );

    if (Number(linked.rows[0]?.count || 0) > 0) continue;

    const candidates = activeDoctors.rows.filter((doctor) => doctorCanPerformService(doctor, service));

    if (!candidates.length) {
      console.warn(
        `[schema] Для активной услуги "${service.name}" не найден активный врач подходящей специализации`
      );
      continue;
    }

    for (const doctor of candidates) {
      await pool.query(
        `
          INSERT INTO doctor_services (doctor_id, service_id)
          VALUES ($1, $2)
          ON CONFLICT (doctor_id, service_id) DO NOTHING
        `,
        [doctor.id, service.id]
      );
    }
  }
}

async function pruneDoctorServiceLinks() {
  await pool.query(`
    DELETE FROM doctor_services ds
    USING services s, doctors d
    WHERE s.id = ds.service_id
      AND d.id = ds.doctor_id
      AND COALESCE(s.status, 'active') = 'active'
      AND (
        COALESCE(d.status, 'active') <> 'active'
        OR COALESCE(d.is_active, true) <> true
        OR COALESCE(d.availability_status, 'active') <> 'active'
      )
  `);

  await pool.query(`
    DELETE FROM doctor_services ds
    USING (
      SELECT id
      FROM (
        SELECT
          ds.id,
          ROW_NUMBER() OVER (
            PARTITION BY ds.service_id
            ORDER BY d.id ASC
          ) AS link_rank
        FROM doctor_services ds
        JOIN services s ON s.id = ds.service_id
        JOIN doctors d ON d.id = ds.doctor_id
        WHERE COALESCE(s.status, 'active') = 'active'
          AND COALESCE(d.status, 'active') = 'active'
          AND COALESCE(d.is_active, true) = true
          AND COALESCE(d.availability_status, 'active') = 'active'
      ) ranked
      WHERE link_rank > 5
    ) extra
    WHERE ds.id = extra.id
  `);
}

module.exports = {
  ensureSchema
};
