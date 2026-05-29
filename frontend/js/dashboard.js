document.addEventListener("DOMContentLoaded", () => {
  if (!window.requireRole?.("admin")) return;

  const token = localStorage.getItem("token");
  const payload = window.AuthGuard?.getUser?.();
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  if (!token) {
    window.location.href = "/login.html";
    return;
  }

  if (!payload || payload.role !== "admin") {
    logout();
    return;
  }

  const userEmailEl = document.querySelector(".user span");
  if (userEmailEl) userEmailEl.textContent = payload.email || "";
  if (window.lucide) lucide.createIcons();
  document.querySelector(".main")?.classList.remove("fade-out", "page-leave");
  document.querySelectorAll("[data-reveal]").forEach((element) => {
    element.style.opacity = "1";
    element.style.transform = "none";
  });

  const state = {
    appointments: [],
    charts: {},
    doctors: [],
    patients: [],
    payments: [],
    revenuePeriod: "month",
    stats: null
  };

  const dashboardChartIds = [
    "revenueChart",
    "patientsChart",
    "appointmentsStatusChart",
    "servicesChart"
  ];

  const dateFormatter = {
    day: new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" }),
    month: new Intl.DateTimeFormat("ru-RU", { month: "short" }),
    year: new Intl.DateTimeFormat("ru-RU", { year: "numeric" })
  };

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function initials(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "—";
    return parts.slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  }

  function money(value) {
    return window.MedSettings
      ? window.MedSettings.formatCurrency(value)
      : `${Number(value || 0).toLocaleString("ru-RU")} ₽`;
  }

  function number(value) {
    return Number(value || 0).toLocaleString("ru-RU");
  }

  function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  function animateMetric(id, to, formatter = number) {
    const el = document.getElementById(id);
    if (!el) return;

    const end = Number(to || 0);
    const from = Number(el.dataset.value || 0);
    el.dataset.value = String(end);

    if (reducedMotion || Math.abs(end - from) < 1) {
      el.textContent = formatter(end);
      return;
    }

    const startedAt = performance.now();
    const duration = 920;

    function tick(now) {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - progress, 4);
      const current = from + (end - from) * eased;
      el.textContent = formatter(Math.round(current));
      if (progress < 1) requestAnimationFrame(tick);
    }

    requestAnimationFrame(tick);
  }

  function normalizeStats(stats = {}) {
    return {
      patientsTotal: Number(stats.patientsTotal ?? stats.patients ?? 0),
      doctorsTotal: Number(stats.doctorsTotal ?? stats.doctors ?? 0),
      appointmentsToday: Number(stats.appointmentsToday ?? stats.todayAppointments ?? 0),
      revenueTotal: Number(stats.revenueTotal ?? stats.revenue ?? 0),
      pendingAmount: Number(stats.pendingAmount ?? 0),
      paidPayments: Number(stats.paidPayments ?? 0),
      unpaidPayments: Number(stats.unpaidPayments ?? 0),
      refundedPayments: Number(stats.refundedPayments ?? 0),
      cancelledPayments: Number(stats.cancelledPayments ?? 0),
      revenueByMonth: Array.isArray(stats.revenueByMonth) ? stats.revenueByMonth : [],
      patientsByMonth: Array.isArray(stats.patientsByMonth) ? stats.patientsByMonth : [],
      appointmentsByStatus: Array.isArray(stats.appointmentsByStatus) ? stats.appointmentsByStatus : [],
      popularServices: Array.isArray(stats.popularServices) ? stats.popularServices : []
    };
  }

  function renderStatsSummary(stats) {
    animateMetric("patientsTotal", stats.patientsTotal);
    animateMetric("doctorsTotal", stats.doctorsTotal);
    animateMetric("appointmentsToday", stats.appointmentsToday);
    animateMetric("revenueTotal", stats.revenueTotal, money);
  }

  function parseDate(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function startOf(date, period) {
    const result = new Date(date);
    if (period === "year") {
      result.setMonth(0, 1);
      result.setHours(0, 0, 0, 0);
      return result;
    }
    if (period === "month") {
      result.setDate(1);
      result.setHours(0, 0, 0, 0);
      return result;
    }
    result.setHours(0, 0, 0, 0);
    return result;
  }

  function addPeriod(date, period, amount) {
    const result = new Date(date);
    if (period === "year") result.setFullYear(result.getFullYear() + amount);
    if (period === "month") result.setMonth(result.getMonth() + amount);
    if (period === "day") result.setDate(result.getDate() + amount);
    return result;
  }

  function bucketKey(date, period) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    if (period === "year") return String(year);
    if (period === "month") return `${year}-${month}`;
    return `${year}-${month}-${day}`;
  }

  function bucketLabel(date, period) {
    return dateFormatter[period].format(date).replace(".", "");
  }

  function recentBuckets(period, sourceDates = []) {
    const count = period === "day" ? 14 : period === "year" ? 5 : 12;
    const validDates = sourceDates.filter(Boolean).sort((a, b) => a - b);
    const end = startOf(validDates.at(-1) || new Date(), period);
    const buckets = [];

    for (let index = count - 1; index >= 0; index -= 1) {
      const date = addPeriod(end, period, -index);
      buckets.push({
        date,
        key: bucketKey(date, period),
        label: bucketLabel(date, period)
      });
    }

    return buckets;
  }

  function sum(values) {
    return values.reduce((total, value) => total + Number(value || 0), 0);
  }

  function compareHalves(values) {
    const clean = values.map((value) => Number(value || 0));
    const midpoint = Math.max(1, Math.floor(clean.length / 2));
    const previous = sum(clean.slice(0, midpoint));
    const current = sum(clean.slice(midpoint));
    if (!previous && !current) return "Без динамики";
    if (!previous) return "Рост от нового периода";
    const percent = Math.round(((current - previous) / previous) * 100);
    if (percent === 0) return "Стабильно";
    return `${percent > 0 ? "+" : ""}${percent}% к прошлому периоду`;
  }

  function setMeta(id, value) {
    setText(id, value);
  }

  function paymentDate(payment) {
    return parseDate(payment.paid_at || payment.updated_at || payment.created_at || payment.payment_date);
  }

  function buildRevenueSeries() {
    const period = state.revenuePeriod;
    const paidPayments = state.payments
      .filter((payment) => String(payment.status || "").toLowerCase() === "paid")
      .map((payment) => ({
        amount: Number(payment.amount || 0),
        date: paymentDate(payment)
      }))
      .filter((payment) => payment.date);

    if (!paidPayments.length && period === "month" && state.stats?.revenueByMonth?.length) {
      const values = state.stats.revenueByMonth.map((item) => Number(item.amount || 0));
      const labels = state.stats.revenueByMonth.map((item) => charts().formatPeriod(item.month));
      return {
        labels,
        values,
        meta: `${money(sum(values))} по данным /stats`,
        trend: compareHalves(values)
      };
    }

    const buckets = recentBuckets(period, paidPayments.map((payment) => payment.date));
    const valuesByKey = new Map(buckets.map((bucket) => [bucket.key, 0]));

    paidPayments.forEach((payment) => {
      const key = bucketKey(payment.date, period);
      if (valuesByKey.has(key)) valuesByKey.set(key, valuesByKey.get(key) + payment.amount);
    });

    const values = buckets.map((bucket) => valuesByKey.get(bucket.key) || 0);
    const label = period === "day" ? "за 14 дней" : period === "year" ? "за 5 лет" : "за 12 месяцев";

    return {
      labels: buckets.map((bucket) => bucket.label),
      values,
      meta: `${money(sum(values))} ${label}`,
      trend: compareHalves(values)
    };
  }

  function buildPatientsSeries() {
    const patientItems = state.patients
      .map((patient) => ({
        date: parseDate(patient.created_at),
        active: String(patient.status || "active").toLowerCase() !== "inactive"
      }));

    if (!patientItems.some((patient) => patient.date) && state.stats?.patientsByMonth?.length) {
      const values = state.stats.patientsByMonth.map((item) => Number(item.count || 0));
      const active = values.reduce((acc, value, index) => {
        acc.push((acc[index - 1] || 0) + value);
        return acc;
      }, []);

      return {
        labels: state.stats.patientsByMonth.map((item) => charts().formatPeriod(item.month)),
        active,
        newPatients: values,
        meta: `${number(sum(values))} регистраций по /stats`
      };
    }

    const dated = patientItems.filter((patient) => patient.date);
    const buckets = recentBuckets("month", dated.map((patient) => patient.date));
    const newByKey = new Map(buckets.map((bucket) => [bucket.key, 0]));

    dated.forEach((patient) => {
      const key = bucketKey(patient.date, "month");
      if (newByKey.has(key)) newByKey.set(key, newByKey.get(key) + 1);
    });

    const active = buckets.map((bucket) => {
      const nextMonth = addPeriod(bucket.date, "month", 1);
      return dated.filter((patient) => patient.active && patient.date < nextMonth).length;
    });

    const newPatients = buckets.map((bucket) => newByKey.get(bucket.key) || 0);

    return {
      labels: buckets.map((bucket) => bucket.label),
      active,
      newPatients,
      meta: `${number(sum(newPatients))} новых за 12 месяцев`
    };
  }

  function buildAppointmentsSeries() {
    const dated = state.appointments
      .map((appointment) => ({
        date: parseDate(appointment.date || appointment.created_at),
        status: String(appointment.status || "active").toLowerCase()
      }))
      .filter((appointment) => appointment.date);

    const buckets = recentBuckets("month", dated.map((appointment) => appointment.date));
    const series = {
      active: new Map(buckets.map((bucket) => [bucket.key, 0])),
      completed: new Map(buckets.map((bucket) => [bucket.key, 0])),
      cancelled: new Map(buckets.map((bucket) => [bucket.key, 0]))
    };

    dated.forEach((appointment) => {
      const key = bucketKey(appointment.date, "month");
      const status = series[appointment.status] ? appointment.status : "active";
      if (series[status].has(key)) series[status].set(key, series[status].get(key) + 1);
    });

    if (!dated.length && state.stats?.appointmentsByStatus?.length) {
      const labels = state.stats.appointmentsByStatus.map((item) => charts().statusLabel(item.status));
      return {
        labels,
        active: state.stats.appointmentsByStatus.map((item) => String(item.status).toLowerCase() === "active" ? Number(item.count || 0) : 0),
        completed: state.stats.appointmentsByStatus.map((item) => String(item.status).toLowerCase() === "completed" ? Number(item.count || 0) : 0),
        cancelled: state.stats.appointmentsByStatus.map((item) => String(item.status).toLowerCase() === "cancelled" ? Number(item.count || 0) : 0),
        meta: "Статусы записей по /stats"
      };
    }

    return {
      labels: buckets.map((bucket) => bucket.label),
      active: buckets.map((bucket) => series.active.get(bucket.key) || 0),
      completed: buckets.map((bucket) => series.completed.get(bucket.key) || 0),
      cancelled: buckets.map((bucket) => series.cancelled.get(bucket.key) || 0),
      meta: `${number(dated.length)} записей за период`
    };
  }

  function setDashboardTrends(stats) {
    const revenue = buildRevenueSeries();
    const patients = buildPatientsSeries();
    const appointments = buildAppointmentsSeries();
    const completed = sum(appointments.completed);
    const cancelled = sum(appointments.cancelled);
    const totalAppointments = sum(appointments.active) + completed + cancelled;

    setText("revenueTrend", revenue.trend);
    setText("patientsTrend", `${number(sum(patients.newPatients))} новых за год`);
    setText("appointmentsTrend", totalAppointments ? `${Math.round((completed / totalAppointments) * 100)}% завершено` : "Нет записей в периоде");
    setText("doctorsTrend", `${number(stats.doctorsTotal)} специалистов в системе`);
  }

  async function fetchJson(url, fallback) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` }
    });

    if (response.status === 401 || response.status === 403) {
      logout();
      return fallback;
    }

    if (!response.ok) return fallback;
    return response.json();
  }

  async function loadStats() {
    window.MedCharts?.showLoading(dashboardChartIds);

    try {
      const stats = normalizeStats(await fetchJson("/stats", {}));
      state.stats = stats;

      renderStatsSummary(stats);

      const [patientsResult, doctorsResult, appointmentsResult, paymentsResult] = await Promise.allSettled([
        fetchJson("/api/patients?limit=200", []),
        fetchJson("/api/doctors", []),
        fetchJson("/appointments?limit=1000", []),
        fetchJson("/api/payments?limit=300", [])
      ]);

      state.patients = Array.isArray(patientsResult.value) ? patientsResult.value : [];
      state.doctors = Array.isArray(doctorsResult.value) ? doctorsResult.value : [];
      state.appointments = Array.isArray(appointmentsResult.value) ? appointmentsResult.value : [];
      state.payments = Array.isArray(paymentsResult.value) ? paymentsResult.value : [];

      renderPreview(state.patients);
      renderDoctorsPreview(state.doctors);
      renderTodayAppointments(state.appointments);
      setDashboardTrends(stats);
      renderDashboardCharts();
      revealDashboard();
    } catch (err) {
      console.error("STATS ERROR:", err);
      dashboardChartIds.forEach((id) => window.MedCharts?.setChartState(id, "empty"));
      revealDashboard();
    }
  }

  function renderTodayAppointments(appointments) {
    const container = document.querySelector(".appointments");
    if (!container) return;

    const today = new Date().toISOString().slice(0, 10);
    const items = (appointments || []).filter((item) => String(item.date || "").startsWith(today));
    container.innerHTML = "";

    if (!items.length) {
      container.innerHTML = "<span class='muted'>На сегодня записей нет</span>";
      return;
    }

    items.slice(0, 5).forEach((appointment) => {
      const item = document.createElement("div");
      item.className = "preview-item";
      item.innerHTML = `
        <div class="dashboard-card-icon"><i data-lucide="calendar"></i></div>
        <div>
          <b>${escapeHtml(appointment.time || "—")} ${escapeHtml(appointment.patient_name || "Пациент")}</b>
          <span>${escapeHtml(appointment.doctor_name || "Врач")} · ${escapeHtml(appointment.service_name || "Услуга")}</span>
        </div>
      `;
      container.appendChild(item);
    });

    if (window.lucide) lucide.createIcons();
  }

  function renderPreview(data) {
    const container = document.getElementById("patientsPreview");
    if (!container) return;

    container.innerHTML = "";

    if (!data.length) {
      container.innerHTML = "<span class='muted'>Нет пациентов</span>";
      return;
    }

    data.slice(0, 5).forEach((patient) => {
      let name = "";

      if (patient.name && patient.name.trim()) {
        name = patient.name.trim();
      } else if (patient.email) {
        name = patient.email.split("@")[0];
      } else {
        name = "Без имени";
      }

      if (/^\d+$/.test(name)) name = "User";

      const div = document.createElement("div");
      div.className = "preview-item";
      div.dataset.href = "/human.html";
      div.innerHTML = `
        <div class="avatar">${escapeHtml(initials(name))}</div>
        <div>
          <b>${escapeHtml(name)}</b>
          <span>${escapeHtml(patient.email || "-")}</span>
        </div>
      `;

      container.appendChild(div);
    });
  }

  function renderDoctorsPreview(doctors) {
    const container = document.getElementById("doctorsPreview");
    if (!container) return;

    container.innerHTML = "";

    if (!doctors.length) {
      container.innerHTML = "<span class='muted'>Нет врачей</span>";
      return;
    }

    doctors.slice(0, 4).forEach((doctor) => {
      const item = document.createElement("div");
      item.className = "dashboard-card-item";
      item.dataset.href = "/doctors.html";
      item.innerHTML = `
        <div class="dashboard-card-icon"><i data-lucide="user-check"></i></div>
        <div>
          <b>${escapeHtml(doctor.name || "Врач")}</b>
          <span>${escapeHtml(doctor.specialization || "Специалист")}</span>
        </div>
        <small>${Number(doctor.experience || 0)} л.</small>
      `;
      container.appendChild(item);
    });

    if (window.lucide) lucide.createIcons();
  }

  function charts() {
    return window.MedCharts;
  }

  function renderDashboardCharts() {
    if (!state.stats) return;
    renderRevenueChart();
    renderPatientsChart();
    renderAppointmentsStatusChart();
    renderServicesChart();
    renderFinanceChart(state.stats);
  }

  function renderRevenueChart() {
    const helper = charts();
    if (!helper) return;

    const palette = helper.colors();
    const series = buildRevenueSeries();
    setMeta("revenueChartMeta", `${series.meta} · ${series.trend}`);

    helper.renderChart(state.charts, "revenueChart", {
      type: "line",
      data: {
        labels: series.labels,
        datasets: [{
          label: "Доход",
          data: series.values,
          borderColor: palette.revenue,
          backgroundColor: (context) => helper.gradientFor(context, [
            [0, helper.alpha(palette.revenue, 0.02)],
            [0.45, helper.alpha(palette.revenue, palette.dark ? 0.16 : 0.1)],
            [1, helper.alpha(palette.revenue, palette.dark ? 0.42 : 0.22)]
          ]),
          pointBackgroundColor: palette.dark ? "#07111f" : "#ffffff",
          pointBorderColor: palette.revenue,
          pointHoverBackgroundColor: palette.revenue,
          pointHoverBorderColor: "#ffffff",
          pointRadius: 3.5,
          pointHoverRadius: 7,
          pointHitRadius: 18,
          borderWidth: 3,
          tension: 0.48,
          fill: true,
          medGlow: {
            color: helper.alpha(palette.revenue, palette.dark ? 0.55 : 0.22),
            blur: palette.dark ? 24 : 12,
            offsetY: 6
          }
        }]
      },
      options: helper.options("line", {
        scales: helper.cartesianScales({ currency: true }),
        plugins: {
          tooltip: helper.tooltip({
            label(context) {
              return `${context.label}: ${money(context.parsed.y)}`;
            }
          })
        }
      })
    }, {
      empty: !helper.hasValues(series.values)
    });
  }

  function renderPatientsChart() {
    const helper = charts();
    if (!helper) return;

    const palette = helper.colors();
    const series = buildPatientsSeries();
    setMeta("patientsChartMeta", series.meta);

    helper.renderChart(state.charts, "patientsChart", {
      type: "line",
      data: {
        labels: series.labels,
        datasets: [
          {
            label: "Новые",
            data: series.newPatients,
            borderColor: palette.patients,
            backgroundColor: (context) => helper.gradientFor(context, [
              [0, helper.alpha(palette.patients, 0.02)],
              [1, helper.alpha(palette.patients, palette.dark ? 0.26 : 0.14)]
            ]),
            pointBackgroundColor: palette.dark ? "#07111f" : "#ffffff",
            pointBorderColor: palette.patients,
            pointRadius: 3,
            pointHoverRadius: 6,
            borderWidth: 3,
            tension: 0.46,
            fill: true,
            medGlow: {
              color: helper.alpha(palette.patients, palette.dark ? 0.34 : 0.16),
              blur: palette.dark ? 20 : 9,
              offsetY: 5
            }
          },
          {
            label: "Активные",
            data: series.active,
            borderColor: palette.revenue,
            backgroundColor: helper.alpha(palette.revenue, 0.08),
            pointBackgroundColor: palette.revenue,
            pointRadius: 2,
            pointHoverRadius: 5,
            borderWidth: 2.5,
            tension: 0.42,
            fill: false
          }
        ]
      },
      options: helper.options("line", {
        plugins: {
          legend: helper.legend(true),
          tooltip: helper.tooltip({
            label(context) {
              return `${context.dataset.label}: ${helper.formatNumber(context.parsed.y)}`;
            }
          }, true)
        }
      })
    }, {
      empty: !helper.hasValues(series.newPatients) && !helper.hasValues(series.active)
    });
  }

  function renderAppointmentsStatusChart() {
    const helper = charts();
    if (!helper) return;

    const palette = helper.colors();
    const series = buildAppointmentsSeries();
    setMeta("appointmentsChartMeta", series.meta);

    helper.renderChart(state.charts, "appointmentsStatusChart", {
      type: "bar",
      data: {
        labels: series.labels,
        datasets: [
          {
            label: "Активные",
            data: series.active,
            backgroundColor: (context) => helper.gradientFor(context, [
              [0, helper.alpha(palette.active, 0.3)],
              [1, palette.active]
            ]),
            borderColor: helper.alpha(palette.active, 0.62),
            borderRadius: 14,
            borderSkipped: false
          },
          {
            label: "Завершённые",
            data: series.completed,
            backgroundColor: (context) => helper.gradientFor(context, [
              [0, helper.alpha(palette.completed, 0.32)],
              [1, palette.completed]
            ]),
            borderColor: helper.alpha(palette.completed, 0.62),
            borderRadius: 14,
            borderSkipped: false
          },
          {
            label: "Отменённые",
            data: series.cancelled,
            backgroundColor: (context) => helper.gradientFor(context, [
              [0, helper.alpha(palette.cancelled, 0.3)],
              [1, palette.cancelled]
            ]),
            borderColor: helper.alpha(palette.cancelled, 0.62),
            borderRadius: 14,
            borderSkipped: false
          }
        ]
      },
      options: helper.options("bar", {
        scales: {
          x: { ...helper.cartesianScales().x, stacked: true },
          y: { ...helper.cartesianScales().y, stacked: true }
        },
        plugins: {
          legend: helper.legend(true),
          tooltip: helper.tooltip({
            label(context) {
              return `${context.dataset.label}: ${helper.formatNumber(context.parsed.y)} записей`;
            }
          }, true)
        }
      })
    }, {
      empty: !helper.hasValues(series.active) && !helper.hasValues(series.completed) && !helper.hasValues(series.cancelled)
    });
  }

  function renderServicesChart() {
    const helper = charts();
    if (!helper) return;

    const items = state.stats?.popularServices || [];
    const data = items.map((item) => Number(item.count || 0));
    const total = sum(data);
    const palette = helper.colors();
    const colors = [
      palette.services,
      palette.revenue,
      palette.patients,
      palette.pending,
      palette.refunded
    ];

    setMeta("servicesChartMeta", total ? `${helper.formatNumber(total)} записей в топ-услугах` : "Данные по услугам появятся после записей");

    helper.renderChart(state.charts, "servicesChart", {
      type: "doughnut",
      data: {
        labels: items.map((item) => item.name || "Без услуги"),
        datasets: [{
          label: "Записи",
          data,
          backgroundColor: colors.map((color, index) => helper.alpha(color, index === 0 ? 0.92 : 0.78)),
          borderColor: palette.dark ? "rgba(7, 17, 31, 0.78)" : "rgba(255, 255, 255, 0.92)",
          borderWidth: 3,
          hoverOffset: 10,
          medGlow: {
            color: helper.alpha(palette.services, palette.dark ? 0.35 : 0.15),
            blur: palette.dark ? 22 : 10,
            offsetY: 5
          }
        }]
      },
      options: helper.options("doughnut", {
        cutout: "68%",
        layout: { padding: 12 },
        plugins: {
          legend: helper.legend(true),
          tooltip: helper.tooltip({
            label(context) {
              const value = Number(context.raw || 0);
              const percent = total ? Math.round((value / total) * 100) : 0;
              return `${context.label}: ${helper.formatNumber(value)} · ${percent}%`;
            }
          }, true)
        }
      })
    }, {
      empty: !helper.hasValues(data)
    });
  }

  function renderFinanceChart(stats) {
    const helper = charts();
    if (!helper) return;

    const canvas = document.getElementById("dashboardFinanceChart");
    if (typeof Chart === "undefined") {
      if (canvas) canvas.hidden = true;
      return;
    }

    const palette = helper.colors();
    const paid = Number(stats.revenueTotal || 0);
    const pending = Number(stats.pendingAmount || 0);
    const hasFinance = paid + pending > 0;

    helper.renderChart(state.charts, "dashboardFinanceChart", {
      type: "doughnut",
      data: {
        labels: hasFinance ? ["Оплачено", "Ожидает"] : ["Нет данных"],
        datasets: [{
          data: hasFinance ? [paid, pending] : [1],
          backgroundColor: hasFinance
            ? [palette.paid, palette.pending]
            : [helper.alpha(palette.neutral, 0.34)],
          borderColor: palette.dark ? "rgba(7, 17, 31, 0.82)" : "rgba(255, 255, 255, 0.9)",
          borderWidth: 3,
          hoverOffset: 4
        }]
      },
      options: helper.options("doughnut", {
        cutout: "72%",
        layout: { padding: 0 },
        plugins: {
          legend: helper.legend(false),
          tooltip: helper.tooltip({
            label(context) {
              if (!hasFinance) return "Нет данных";
              return `${context.label}: ${money(context.raw)}`;
            }
          })
        }
      })
    });
  }

  function revealDashboard() {
    document.querySelectorAll("[data-reveal]").forEach((element, index) => {
      element.style.opacity = "1";
      element.style.transform = "none";
      element.style.setProperty("--reveal-delay", `${index * 90}ms`);
      element.classList.add("is-revealed");
    });
  }

  function updatePointerGlow(event) {
    const target = event.target.closest(".card, .quick-action");
    if (!target) return;
    const rect = target.getBoundingClientRect();
    target.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    target.style.setProperty("--my", `${event.clientY - rect.top}px`);
  }

  function setRevenuePeriod(period) {
    if (!["day", "month", "year"].includes(period) || state.revenuePeriod === period) return;
    state.revenuePeriod = period;
    document.querySelectorAll("[data-revenue-period]").forEach((button) => {
      button.classList.toggle("active", button.dataset.revenuePeriod === period);
    });
    setDashboardTrends(state.stats);
    renderRevenueChart();
  }

  function logout() {
    if (window.AuthGuard) {
      window.AuthGuard.logout();
      return;
    }

    localStorage.removeItem("token");
    localStorage.removeItem("role");
    localStorage.removeItem("user");
    window.location.href = "/login.html";
  }

  const logoutBtn = document.getElementById("logout");
  if (logoutBtn) logoutBtn.addEventListener("click", logout);

  window.goTo = function (url) {
    const page = document.getElementById("pageContent") || document.querySelector(".main");

    if (!page) {
      window.location.href = url;
      return;
    }

    page.classList.add("fade-out");
    setTimeout(() => {
      window.location.href = url;
    }, 200);
  };

  document.addEventListener("pointermove", updatePointerGlow, { passive: true });

  document.addEventListener("click", (event) => {
    const periodButton = event.target.closest("[data-revenue-period]");
    if (periodButton) {
      setRevenuePeriod(periodButton.dataset.revenuePeriod);
      return;
    }

    const btn = event.target.closest("[data-href]");
    if (!btn) return;

    event.preventDefault();
    const url = btn.getAttribute("data-href");
    if (url) window.goTo(url);
  });

  loadStats();

  window.MedCharts?.onThemeChange(() => {
    renderStatsSummary(state.stats || {});
    renderDashboardCharts();
  });

  window.addEventListener("medsecure:settings", () => {
    if (!state.stats) {
      loadStats();
      return;
    }

    renderStatsSummary(state.stats);
    renderDashboardCharts();
  });
});
