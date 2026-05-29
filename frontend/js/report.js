document.addEventListener("DOMContentLoaded", () => {
  if (!window.requireRole?.("admin")) return;

  const token = localStorage.getItem("token");

  if (!token) {
    window.location.href = "/login.html";
    return;
  }

  const payload = window.AuthGuard?.getUser?.();
  if (!payload || payload.role !== "admin") {
    window.AuthGuard?.logout?.() || (window.location.href = "/login.html");
    return;
  }

  const refreshBtn = document.getElementById("refreshReport");
  const recentPayments = document.getElementById("recentPayments");
  const reportCharts = {};
  const reportChartIds = [
    "reportRevenueChart",
    "reportPatientsChart",
    "reportServicesChart",
    "reportDoctorsChart",
    "reportAppointmentsChart",
    "reportPaymentsChart"
  ];
  let lastReport = null;

  const statusLabels = {
    paid: "Оплачено",
    pending: "Ожидает оплаты",
    cancelled: "Отменено",
    failed: "Ошибка",
    refunded: "Возврат"
  };

  function money(value, currency = "RUB") {
    if (currency === "RUB" && window.MedCharts?.formatCurrency) {
      return window.MedCharts.formatCurrency(value);
    }

    return Number(value || 0).toLocaleString("ru-RU", {
      style: "currency",
      currency: currency || "RUB",
      maximumFractionDigits: currency === "RUB" ? 0 : 2
    });
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function normalizeStats(stats = {}) {
    return {
      patients: Number(stats.patients ?? stats.patientsTotal ?? 0),
      doctors: Number(stats.doctors ?? stats.doctorsTotal ?? 0),
      appointments: Number(stats.appointments ?? 0),
      todayAppointments: Number(stats.todayAppointments ?? stats.appointmentsToday ?? 0),
      revenue: Number(stats.revenue ?? stats.revenueTotal ?? 0),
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

  async function api(url) {
    const res = await fetch(url, {
      headers: {
        Authorization: "Bearer " + token
      }
    });

    if (res.status === 401 || res.status === 403) {
      window.AuthGuard?.logout?.();
      return [];
    }

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`API error ${res.status}: ${text}`);
    }

    return res.json();
  }

  async function loadReport() {
    if (refreshBtn) refreshBtn.disabled = true;
    window.MedCharts?.showLoading(reportChartIds);

    try {
      const [stats, payments, doctors] = await Promise.all([
        api("/stats"),
        api("/api/payments"),
        api("/api/doctors")
      ]);

      lastReport = {
        stats: normalizeStats(stats || {}),
        payments: Array.isArray(payments) ? payments : [],
        doctors: Array.isArray(doctors) ? doctors : []
      };

      render(lastReport);
    } catch (e) {
      console.error("REPORT LOAD ERROR", e);
      reportChartIds.forEach((id) => {
        window.MedCharts?.setChartState(id, "empty");
      });
      if (recentPayments) {
        recentPayments.innerHTML = `<div class="empty-state"><i data-lucide="triangle-alert"></i><h3>Ошибка загрузки отчёта</h3><p>Попробуйте обновить данные.</p></div>`;
      }
    } finally {
      if (refreshBtn) refreshBtn.disabled = false;
      if (window.lucide) lucide.createIcons();
    }
  }

  function paymentSummary(stats, payments) {
    const paidPayments = payments.filter((payment) => payment.status === "paid");
    const pendingPayments = payments.filter((payment) => payment.status === "pending");
    const refundedPayments = payments.filter((payment) => payment.status === "refunded");
    const cancelledPayments = payments.filter((payment) => payment.status === "cancelled");

    const paidFromRows = paidPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const pendingFromRows = pendingPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const paidAmount = Number(stats.revenue || paidFromRows || 0);
    const pendingAmount = Number(stats.pendingAmount || pendingFromRows || 0);
    const totalAmount = paidAmount + pendingAmount;

    return {
      paidPayments,
      pendingPayments,
      refundedPayments,
      cancelledPayments,
      paidAmount,
      pendingAmount,
      paidCount: paidPayments.length || stats.paidPayments,
      pendingCount: pendingPayments.length || stats.unpaidPayments,
      refundedCount: refundedPayments.length || stats.refundedPayments,
      cancelledCount: cancelledPayments.length || stats.cancelledPayments,
      paidPercent: totalAmount ? Math.round((paidAmount / totalAmount) * 100) : 0
    };
  }

  function render({ stats, payments, doctors }) {
    const summary = paymentSummary(stats, payments);

    document.getElementById("patientsCount").textContent = stats.patients;
    document.getElementById("doctorsCount").textContent = stats.doctors;
    document.getElementById("appointmentsCount").textContent = stats.appointments;
    document.getElementById("todayAppointmentsCount").textContent = stats.todayAppointments;
    document.getElementById("revenueCount").textContent = money(summary.paidAmount);
    document.getElementById("pendingCount").textContent = summary.pendingCount;
    document.getElementById("paidCount").textContent = summary.paidCount;
    document.getElementById("pendingPaymentsCount").textContent = [
      summary.pendingCount,
      `возвратов ${summary.refundedCount}`,
      `отмен ${summary.cancelledCount}`
    ].join(" · ");
    document.getElementById("paidBar").style.width = `${summary.paidPercent}%`;
    document.getElementById("paidPercentLabel").textContent = `${summary.paidPercent}%`;

    renderCharts(stats, payments, doctors, summary);
    renderRecent(payments);
  }

  function renderCharts(stats, payments, doctors, summary) {
    renderRevenueChart(stats.revenueByMonth);
    renderPatientsChart(stats.patientsByMonth);
    renderServicesChart(stats.popularServices);
    renderDoctorsChart(doctors);
    renderAppointmentsChart(stats.appointmentsByStatus);
    renderPaymentsChart(stats, payments, summary);
    renderFinanceChart(summary);
  }

  function renderRevenueChart(items) {
    const helper = window.MedCharts;
    if (!helper) return;

    const data = items.map((item) => Number(item.amount || 0));
    const palette = helper.colors();

    helper.renderChart(reportCharts, "reportRevenueChart", {
      type: "line",
      data: {
        labels: items.map((item) => helper.formatPeriod(item.month)),
        datasets: [{
          label: "Доход",
          data,
          borderColor: palette.revenue,
          backgroundColor: (context) => helper.gradientFor(context, [
            [0, helper.alpha(palette.revenue, 0.03)],
            [0.58, helper.alpha(palette.revenue, palette.dark ? 0.18 : 0.12)],
            [1, helper.alpha(palette.revenue, palette.dark ? 0.36 : 0.2)]
          ]),
          pointBackgroundColor: palette.dark ? "#07111f" : "#ffffff",
          pointBorderColor: palette.revenue,
          pointHoverBackgroundColor: palette.revenue,
          pointHoverBorderColor: "#ffffff",
          pointRadius: 4,
          pointHoverRadius: 7,
          pointHitRadius: 16,
          borderWidth: 3,
          tension: 0.44,
          fill: true,
          medGlow: {
            color: helper.alpha(palette.revenue, palette.dark ? 0.5 : 0.18),
            blur: palette.dark ? 20 : 9,
            offsetY: 5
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
      empty: !helper.hasValues(data)
    });
  }

  function renderPatientsChart(items) {
    const helper = window.MedCharts;
    if (!helper) return;

    const data = items.map((item) => Number(item.count || 0));
    const palette = helper.colors();

    helper.renderChart(reportCharts, "reportPatientsChart", {
      type: "bar",
      data: {
        labels: items.map((item) => helper.formatPeriod(item.month)),
        datasets: [{
          label: "Пациенты",
          data,
          backgroundColor: (context) => helper.gradientFor(context, [
            [0, helper.alpha(palette.patientsDeep, 0.34)],
            [1, palette.patients]
          ]),
          hoverBackgroundColor: palette.patients,
          borderColor: helper.alpha(palette.patients, 0.58),
          borderRadius: 14,
          borderSkipped: false,
          medGlow: {
            color: helper.alpha(palette.patients, palette.dark ? 0.32 : 0.14),
            blur: palette.dark ? 18 : 8
          }
        }]
      },
      options: helper.options("bar", {
        scales: helper.cartesianScales(),
        plugins: {
          tooltip: helper.tooltip({
            label(context) {
              return `${context.label}: ${helper.formatNumber(context.parsed.y)} пациента`;
            }
          })
        }
      })
    }, {
      empty: !helper.hasValues(data)
    });
  }

  function renderServicesChart(items) {
    const helper = window.MedCharts;
    if (!helper) return;

    const data = items.map((item) => Number(item.count || 0));
    const palette = helper.colors();

    helper.renderChart(reportCharts, "reportServicesChart", {
      type: "bar",
      data: {
        labels: items.map((item) => item.name || "Без услуги"),
        datasets: [{
          label: "Записи",
          data,
          backgroundColor: (context) => helper.gradientFor(context, [
            [0, helper.alpha(palette.servicesDeep, 0.32)],
            [1, palette.services]
          ], "horizontal"),
          hoverBackgroundColor: palette.services,
          borderColor: helper.alpha(palette.services, 0.6),
          borderRadius: 14,
          borderSkipped: false,
          medGlow: {
            color: helper.alpha(palette.services, palette.dark ? 0.3 : 0.12),
            blur: palette.dark ? 18 : 7
          }
        }]
      },
      options: helper.options("bar", {
        indexAxis: "y",
        scales: helper.cartesianScales({ horizontal: true }),
        plugins: {
          tooltip: helper.tooltip({
            title(context) {
              return items[context[0]?.dataIndex]?.name || "Без услуги";
            },
            label(context) {
              return `${helper.formatNumber(context.parsed.x)} записей`;
            }
          })
        }
      })
    }, {
      empty: !helper.hasValues(data)
    });
  }

  function renderDoctorsChart(doctors) {
    const helper = window.MedCharts;
    if (!helper) return;

    const grouped = doctors.reduce((acc, doctor) => {
      const key = doctor.specialization || "Без специализации";
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});
    const items = Object.entries(grouped)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
    const data = items.map((item) => Number(item.count || 0));
    const palette = helper.colors();

    helper.renderChart(reportCharts, "reportDoctorsChart", {
      type: "bar",
      data: {
        labels: items.map((item) => item.name),
        datasets: [{
          label: "Врачи",
          data,
          backgroundColor: (context) => helper.gradientFor(context, [
            [0, helper.alpha(palette.doctorsDeep, 0.3)],
            [1, palette.doctors]
          ], "horizontal"),
          hoverBackgroundColor: palette.doctors,
          borderColor: helper.alpha(palette.doctors, 0.58),
          borderRadius: 14,
          borderSkipped: false,
          medGlow: {
            color: helper.alpha(palette.doctors, palette.dark ? 0.28 : 0.1),
            blur: palette.dark ? 16 : 7
          }
        }]
      },
      options: helper.options("bar", {
        indexAxis: "y",
        scales: helper.cartesianScales({ horizontal: true }),
        plugins: {
          tooltip: helper.tooltip({
            title(context) {
              return items[context[0]?.dataIndex]?.name || "Без специализации";
            },
            label(context) {
              return `${helper.formatNumber(context.parsed.x)} врачей`;
            }
          })
        }
      })
    }, {
      empty: !helper.hasValues(data)
    });
  }

  function renderAppointmentsChart(items) {
    const helper = window.MedCharts;
    if (!helper) return;

    const labels = items.map((item) => helper.statusLabel(item.status));
    const data = items.map((item) => Number(item.count || 0));
    const itemColors = items.map((item) => helper.statusColor(item.status));
    const palette = helper.colors();

    helper.renderChart(reportCharts, "reportAppointmentsChart", {
      type: "bar",
      data: {
        labels,
        datasets: [{
          label: "Записи",
          data,
          backgroundColor: (context) => {
            const color = itemColors[context.dataIndex] || palette.active;
            return helper.gradientFor(context, [
              [0, helper.alpha(color, 0.3)],
              [1, color]
            ]);
          },
          hoverBackgroundColor: itemColors,
          borderColor: itemColors.map((color) => helper.alpha(color, 0.62)),
          borderRadius: 14,
          borderSkipped: false,
          medGlow: {
            color: helper.alpha(palette.revenue, palette.dark ? 0.24 : 0.08),
            blur: palette.dark ? 18 : 6
          }
        }]
      },
      options: helper.options("bar", {
        scales: helper.cartesianScales(),
        plugins: {
          tooltip: helper.tooltip({
            label(context) {
              return `${context.label}: ${helper.formatNumber(context.parsed.y)} записей`;
            }
          })
        }
      })
    }, {
      empty: !helper.hasValues(data)
    });
  }

  function renderPaymentsChart(stats, payments, summary) {
    const helper = window.MedCharts;
    if (!helper) return;

    const items = [
      { status: "paid", count: summary.paidCount || stats.paidPayments },
      { status: "pending", count: summary.pendingCount || stats.unpaidPayments },
      { status: "refunded", count: summary.refundedCount || stats.refundedPayments },
      { status: "cancelled", count: summary.cancelledCount || stats.cancelledPayments }
    ].filter((item) => Number(item.count || 0) > 0 || payments.length === 0);

    const labels = items.map((item) => helper.statusLabel(item.status));
    const data = items.map((item) => Number(item.count || 0));
    const itemColors = items.map((item) => helper.statusColor(item.status));
    const palette = helper.colors();

    helper.renderChart(reportCharts, "reportPaymentsChart", {
      type: "doughnut",
      data: {
        labels,
        datasets: [{
          data,
          backgroundColor: itemColors,
          borderColor: palette.dark ? "rgba(7, 17, 31, 0.82)" : "rgba(255, 255, 255, 0.9)",
          borderWidth: 4,
          hoverOffset: 7,
          medGlow: {
            color: helper.alpha(palette.revenue, palette.dark ? 0.32 : 0.12),
            blur: palette.dark ? 18 : 7,
            offsetY: 4
          }
        }]
      },
      options: helper.options("doughnut", {
        cutout: "64%",
        plugins: {
          legend: helper.legend(true),
          tooltip: helper.tooltip({
            label(context) {
              return `${context.label}: ${helper.formatNumber(context.raw)} счетов`;
            }
          }, true)
        }
      })
    }, {
      empty: !helper.hasValues(data)
    });
  }

  function renderFinanceChart(summary) {
    const helper = window.MedCharts;
    if (!helper) return;

    const palette = helper.colors();
    const hasFinance = summary.paidAmount + summary.pendingAmount > 0;

    helper.renderChart(reportCharts, "reportFinanceChart", {
      type: "doughnut",
      data: {
        labels: hasFinance ? ["Оплачено", "Ожидает"] : ["Нет данных"],
        datasets: [{
          data: hasFinance ? [summary.paidAmount, summary.pendingAmount] : [1],
          backgroundColor: hasFinance
            ? [palette.paid, palette.pending]
            : [helper.alpha(palette.neutral, 0.34)],
          borderColor: palette.dark ? "rgba(7, 17, 31, 0.82)" : "rgba(255, 255, 255, 0.9)",
          borderWidth: 3,
          hoverOffset: 5,
          medGlow: {
            color: helper.alpha(palette.revenue, palette.dark ? 0.34 : 0.12),
            blur: palette.dark ? 18 : 8,
            offsetY: 3
          }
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

  function renderRecent(payments) {
    recentPayments.innerHTML = "";

    if (!payments.length) {
      recentPayments.innerHTML = `<div class="empty-state"><i data-lucide="receipt"></i><h3>Нет платежей</h3><p>Здесь появится информация после добавления.</p></div>`;
      return;
    }

    payments.slice(0, 8).forEach((payment) => {
      const item = document.createElement("div");
      item.className = "recent-item";
      item.innerHTML = `
        <b>${escapeHtml(payment.patient_name)}</b>
        <span>${escapeHtml(payment.service_name)}</span>
        <b>${money(payment.amount, payment.currency)}</b>
        <span>${escapeHtml(statusLabels[payment.status] || payment.status || "Ожидает оплаты")}</span>
      `;
      recentPayments.appendChild(item);
    });
  }

  refreshBtn.addEventListener("click", loadReport);

  window.MedCharts?.onThemeChange(() => {
    if (!lastReport) return;
    render(lastReport);
  });

  window.addEventListener("medsecure:settings", () => {
    if (!lastReport) {
      loadReport();
      return;
    }

    render(lastReport);
  });

  loadReport();
});
