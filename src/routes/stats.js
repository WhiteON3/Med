const express = require("express");
const router = express.Router();
const pool = require("../db");
const { authMiddleware, checkRole } = require("../middleware/auth");

router.use(authMiddleware, checkRole("admin"));

const emptyStats = {
  patientsTotal: 0,
  doctorsTotal: 0,
  appointmentsToday: 0,
  revenueTotal: 0,
  revenueByMonth: [],
  patientsByMonth: [],
  appointmentsByStatus: [],
  popularServices: []
};

async function safeQuery(label, sql, fallbackRows = []) {
  try {
    const result = await pool.query(sql);
    return result.rows;
  } catch (err) {
    console.error(`STATS QUERY ERROR [${label}]:`, err.message);
    return fallbackRows;
  }
}

function firstNumber(rows, key) {
  return Number(rows[0]?.[key] || 0);
}

router.get("/", async (req, res) => {
  const [
    patientsTotalRows,
    doctorsTotalRows,
    appointmentsTotalRows,
    appointmentsTodayRows,
    revenueTotalRows,
    pendingAmountRows,
    paidPaymentsRows,
    unpaidPaymentsRows,
    refundedPaymentsRows,
    cancelledPaymentsRows,
    revenueByMonthRows,
    patientsByMonthRows,
    appointmentsByStatusRows,
    popularServicesRows
  ] = await Promise.all([
    safeQuery("patientsTotal", "SELECT COUNT(*) AS count FROM patients"),
    safeQuery("doctorsTotal", "SELECT COUNT(*) AS count FROM doctors"),
    safeQuery("appointmentsTotal", "SELECT COUNT(*) AS count FROM appointments"),
    safeQuery("appointmentsToday", "SELECT COUNT(*) AS count FROM appointments WHERE date = CURRENT_DATE"),
    safeQuery("revenueTotal", "SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE status = 'paid'"),
    safeQuery("pendingAmount", "SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE COALESCE(status, 'pending') = 'pending'"),
    safeQuery("paidPayments", "SELECT COUNT(*) AS count FROM payments WHERE COALESCE(status, 'pending') = 'paid'"),
    safeQuery("unpaidPayments", "SELECT COUNT(*) AS count FROM payments WHERE COALESCE(status, 'pending') = 'pending'"),
    safeQuery("refundedPayments", "SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total FROM payments WHERE COALESCE(status, 'pending') = 'refunded'"),
    safeQuery("cancelledPayments", "SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total FROM payments WHERE COALESCE(status, 'pending') = 'cancelled'"),
    safeQuery(
      "revenueByMonth",
      `
        SELECT
          TO_CHAR(COALESCE(paid_at, updated_at, created_at), 'Mon') AS month,
          EXTRACT(MONTH FROM COALESCE(paid_at, updated_at, created_at)) AS month_num,
          COALESCE(SUM(amount), 0) AS amount
        FROM payments
        WHERE status = 'paid'
        GROUP BY 1, 2
        ORDER BY month_num
      `
    ),
    safeQuery(
      "patientsByMonth",
      `
        SELECT
          TO_CHAR(created_at, 'Mon') AS month,
          EXTRACT(MONTH FROM created_at) AS month_num,
          COUNT(*) AS count
        FROM patients
        GROUP BY 1, 2
        ORDER BY month_num
      `
    ),
    safeQuery(
      "appointmentsByStatus",
      `
        SELECT COALESCE(status, 'Без статуса') AS status, COUNT(*) AS count
        FROM appointments
        GROUP BY status
        ORDER BY count DESC
      `
    ),
    safeQuery(
      "popularServices",
      `
        SELECT
          COALESCE(s.name, 'Без услуги') AS name,
          COUNT(a.id) AS count
        FROM appointments a
        LEFT JOIN services s ON s.id = a.service_id
        GROUP BY s.name
        ORDER BY count DESC
        LIMIT 5
      `
    )
  ]);

  const stats = {
    ...emptyStats,
    patientsTotal: firstNumber(patientsTotalRows, "count"),
    doctorsTotal: firstNumber(doctorsTotalRows, "count"),
    appointmentsToday: firstNumber(appointmentsTodayRows, "count"),
    revenueTotal: firstNumber(revenueTotalRows, "total"),
    revenueByMonth: revenueByMonthRows.map((row) => ({
      month: String(row.month || "").trim(),
      amount: Number(row.amount || 0)
    })),
    patientsByMonth: patientsByMonthRows.map((row) => ({
      month: String(row.month || "").trim(),
      count: Number(row.count || 0)
    })),
    appointmentsByStatus: appointmentsByStatusRows.map((row) => ({
      status: row.status,
      count: Number(row.count || 0)
    })),
    popularServices: popularServicesRows.map((row) => ({
      name: row.name,
      count: Number(row.count || 0)
    }))
  };

  res.json({
    ...stats,
    patients: stats.patientsTotal,
    doctors: stats.doctorsTotal,
    appointments: firstNumber(appointmentsTotalRows, "count"),
    todayAppointments: stats.appointmentsToday,
    revenue: stats.revenueTotal,
    pendingAmount: firstNumber(pendingAmountRows, "total"),
    paidPayments: firstNumber(paidPaymentsRows, "count"),
    unpaidPayments: firstNumber(unpaidPaymentsRows, "count"),
    refundedPayments: firstNumber(refundedPaymentsRows, "count"),
    refundedAmount: firstNumber(refundedPaymentsRows, "total"),
    cancelledPayments: firstNumber(cancelledPaymentsRows, "count"),
    cancelledAmount: firstNumber(cancelledPaymentsRows, "total")
  });
});

module.exports = router;
