require("dotenv").config();

const express = require("express");
const cors = require("cors");
const pool = require("./src/db");

const authRoutes = require("./src/routes/auth");
const patientRoutes = require("./src/routes/patients");
const servicesRoutes = require("./src/routes/services");
const paymentsRoutes = require("./src/routes/payments");
const appointmentRoutes = require("./src/routes/appointments").router;
const statsRoutes = require("./src/routes/stats");
const patientPortalRoutes = require("./src/routes/patientPortal");
const doctorPortalRoutes = require("./src/routes/doctorPortal");
const settingsRoutes = require("./src/routes/settings");
const detailsRoutes = require("./src/routes/details");
const notificationsRoutes = require("./src/routes/notifications");
const medicalCardRoutes = require("./src/routes/medicalCard");
const documentRoutes = require("./src/routes/documents");
const searchRoutes = require("./src/routes/search");
const aiRoutes = require("./src/ai/aiRoutes");
const { initializeAI } = require("./src/ai/ollamaClient");
// NOTE: using singular 'doctor.js' route file
const doctorsRoutes = require("./src/routes/doctor.js");
const publicDoctorsRoutes = require("./src/routes/publicDoctors");
const { ensureSchema } = require("./src/db/schema");
const { assertEncryptionReady } = require("./src/utils/encryption");

const { authMiddleware, checkRole } = require("./src/middleware/auth");

const helmet = require("helmet");
const path = require("path");

const { startExportInterval } = require("./src/utils/exportData");

const app = express();
const PORT = process.env.PORT || 3000;

app.disable("x-powered-by");

const defaultCorsOrigins = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  `http://localhost:${PORT}`,
  `http://127.0.0.1:${PORT}`
].join(",");

const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS || defaultCorsOrigins)
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) {
      return callback(null, true);
    }

    return callback(new Error("CORS origin denied"));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: false,
  maxAge: 86400
}));

// ===== SECURITY =====
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);

// ===== JSON =====
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "50kb" }));

// ===== STATIC =====
app.use(express.static(path.join(__dirname, "frontend")));

// ================= PAGE ROUTES =================

// главная → login
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "frontend/login.html"));
});

// 🔥 ДОБАВИЛ — нормальный вход
app.get("/login", (req, res) => {
  res.redirect("/login.html");
});

// 🔥 ДОБАВИЛ — dashboard
app.get("/dashboard", (req, res) => {
  res.redirect("/dashboard.html");
});

// legacy patient route
app.get("/patient", (req, res) => {
  res.redirect("/patient-dashboard.html");
});

// 🔥 ДОБАВИЛ — services page
app.get("/services-page", (req, res) => {
  res.sendFile(path.join(__dirname, "frontend/moneysevice.html"));
});

// ================= API =================

// auth
app.use("/auth", authRoutes);

// local AI assistant
console.log("AI routes mounted at /ai");
app.use("/ai", aiRoutes);

// global search
console.log("Search route mounted at /search");
app.use("/search", searchRoutes);

// medical cards
console.log("Medical card routes mounted");
app.use("/", medicalCardRoutes);

// medical documents
console.log("Document routes mounted at /documents, /patient/documents and /doctor/documents");
app.use("/documents", documentRoutes.adminRouter);
app.use("/patient/documents", documentRoutes.patientRouter);
app.use("/doctor/documents", documentRoutes.doctorRouter);

// patients
app.use("/patients", patientRoutes);
app.use("/api/patients", patientRoutes);

// role-based portals
app.use("/patient", patientPortalRoutes);
app.use("/doctor", doctorPortalRoutes);

// appointments
console.log("Appointments routes mounted at /appointments");
app.use("/appointments", appointmentRoutes);

// FIX: allow direct /services access (frontend compatibility)
console.log("Services routes mounted at /api/services and /services");
app.use("/api/services", servicesRoutes);
app.use("/services", servicesRoutes);

// doctors
console.log("Doctors routes mounted at /api/doctors");
app.use("/doctors", publicDoctorsRoutes);
app.use("/api/doctors", publicDoctorsRoutes);
app.use("/api/doctors", doctorsRoutes);

// payments
console.log("Payments routes mounted at /api/payments");
app.use("/api/payments", paymentsRoutes);
app.use("/payments", paymentsRoutes);

// stats
console.log("Stats routes mounted at /stats");
app.use("/stats", statsRoutes);
app.use("/api/stats", statsRoutes);

// settings
console.log("Settings routes mounted at /settings");
app.use("/settings", settingsRoutes);

// details
console.log("Details routes mounted at /api/details");
app.use("/api/details", detailsRoutes);

// notifications
console.log("Notifications routes mounted at /notifications and /api/notifications");
app.use("/notifications", notificationsRoutes);
app.use("/api/notifications", notificationsRoutes);

// профиль
app.get("/profile", authMiddleware, (req, res) => {
  res.json({
    message: "Ты авторизован",
    user: req.user
  });
});

// админ
app.get("/admin", authMiddleware, checkRole("admin"), (req, res) => {
  res.json({ message: "Ты админ" });
});

// тест БД
app.get("/test-db", async (req, res) => {
  try {
    const result = await pool.query("SELECT NOW()");
    res.json({
      status: "ok",
      time: result.rows[0].now
    });
  } catch (err) {
    console.error("DB ERROR:", err.message);
    res.status(500).json({
      status: "error",
      message: "База данных недоступна"
    });
  }
});

// ================= 404 =================
app.use((req, res) => {
  res.status(404).json({ error: "Не найдено" });
});

// ================= ERROR =================
app.use((err, req, res, next) => {
  console.error("SERVER ERROR:", err);
  res.status(500).json({ error: "Ошибка сервера" });
});

async function logPostgresConnection() {
  const result = await pool.query(`
    SELECT
      current_database() AS db,
      current_user AS "user",
      COALESCE(inet_server_addr()::text, $1) AS host,
      COALESCE(inet_server_port(), $2::integer) AS port
  `, [
    process.env.DB_HOST || "localhost",
    Number(process.env.DB_PORT || 5432)
  ]);
  const info = result.rows[0] || {};

  console.log(
    `Connected to PostgreSQL: db=${info.db}, user=${info.user}, host=${info.host}, port=${info.port}`
  );
}

// ================= START =================
async function start() {
  assertEncryptionReady();
  await logPostgresConnection();

  if (process.env.DB_MIGRATE_ON_START !== "false") {
    await ensureSchema();
  }

  const exportInterval = Number(process.env.EXPORT_DATA_INTERVAL_MS || 0);
  if (exportInterval > 0) {
    startExportInterval(exportInterval);
  }

  app.listen(PORT, () => {
    console.log(`Сервер запущен: http://localhost:${PORT}`);
    initializeAI().then((status) => {
      console.log(`AI status: ${status.available ? "available" : "unavailable"} (${status.model})`);
    }).catch((err) => {
      console.warn("AI startup check failed:", err.message);
    });
  });
}

start().catch((err) => {
  console.error("STARTUP ERROR:", err);
  process.exit(1);
});
