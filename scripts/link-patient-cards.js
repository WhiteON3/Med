require("dotenv").config();

const pool = require("../src/db");

const rows = [
  {
    user_id: 2,
    name: "Алексей Миронов",
    email: "1@mail.ru",
    phone: "+7 903 421-10-01",
    age: 34,
    diagnosis: "Профилактическое наблюдение",
    notes: "Нужен плановый осмотр"
  },
  {
    user_id: 4,
    name: "Мария Егорова",
    email: "2@mail.ru",
    phone: "+7 903 421-10-02",
    age: 41,
    diagnosis: "Контроль давления",
    notes: "Рекомендован повторный визит"
  },
  {
    user_id: 5,
    name: "Дмитрий Калинин",
    email: "uu@mail.ru",
    phone: "+7 903 421-10-03",
    age: 29,
    diagnosis: "Восстановление после ОРВИ",
    notes: "Состояние стабильное"
  },
  {
    user_id: 6,
    name: "Ольга Савельева",
    email: "100@mail.ru",
    phone: "+7 903 421-10-04",
    age: 52,
    diagnosis: "Контроль лечения",
    notes: "Есть результаты обследований"
  }
];

async function main() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const admin = await client.query("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1");

    let inserted = 0;
    for (const row of rows) {
      const result = await client.query(
        `
          INSERT INTO patients (
            user_id,
            name,
            email,
            phone,
            visits,
            age,
            diagnosis,
            notes,
            status,
            created_by,
            created_at,
            updated_at
          )
          SELECT $1, $2, $3, $4, 0, $5, $6, $7, 'active', $8, NOW(), NOW()
          WHERE EXISTS (
            SELECT 1 FROM users u WHERE u.id = $1 AND u.role = 'patient'
          )
            AND NOT EXISTS (
              SELECT 1 FROM patients p WHERE p.user_id = $1
            )
          RETURNING id
        `,
        [
          row.user_id,
          row.name,
          row.email,
          row.phone,
          row.age,
          row.diagnosis,
          row.notes,
          admin.rows[0]?.id || null
        ]
      );
      inserted += result.rowCount;
    }

    await client.query("COMMIT");
    console.log(JSON.stringify({ insertedPatientCards: inserted }, null, 2));
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
