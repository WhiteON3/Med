(function () {
  const EMPTY_TEXT = "Нет данных для отображения";

  const monthLabels = {
    Jan: "Янв",
    Feb: "Фев",
    Mar: "Мар",
    Apr: "Апр",
    May: "Май",
    Jun: "Июн",
    Jul: "Июл",
    Aug: "Авг",
    Sep: "Сен",
    Oct: "Окт",
    Nov: "Ноя",
    Dec: "Дек",
    January: "Январь",
    February: "Февраль",
    March: "Март",
    April: "Апрель",
    June: "Июнь",
    July: "Июль",
    August: "Август",
    September: "Сентябрь",
    October: "Октябрь",
    November: "Ноябрь",
    December: "Декабрь"
  };

  const statusLabels = {
    active: "Активные",
    pending: "Ожидают",
    confirmed: "Подтвержденные",
    completed: "Завершенные",
    cancelled: "Отмененные",
    failed: "Ошибка",
    paid: "Оплачено",
    refunded: "Возврат"
  };

  const glowPlugin = {
    id: "medsecureLiquidGlow",
    beforeDatasetDraw(chart, args) {
      const dataset = chart.data.datasets[args.index];
      if (!dataset?.medGlow) return;

      chart.ctx.save();
      chart.ctx.shadowColor = dataset.medGlow.color;
      chart.ctx.shadowBlur = dataset.medGlow.blur;
      chart.ctx.shadowOffsetY = dataset.medGlow.offsetY || 8;
      chart.ctx.shadowOffsetX = 0;
    },
    afterDatasetDraw(chart, args) {
      const dataset = chart.data.datasets[args.index];
      if (dataset?.medGlow) chart.ctx.restore();
    }
  };

  function isDark() {
    return (document.documentElement.dataset.theme || window.MedTheme?.get?.() || "light") === "dark";
  }

  function cssVar(name, fallback) {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  }

  function colors() {
    const dark = isDark();
    const accent = cssVar("--app-accent", "#2f8cff");

    return {
      dark,
      accent,
      text: dark ? "#e8f2ff" : "#111827",
      muted: dark ? "#a8b6cb" : "#64748b",
      grid: dark ? "rgba(184, 213, 255, 0.13)" : "rgba(100, 116, 139, 0.16)",
      axis: dark ? "rgba(184, 213, 255, 0.2)" : "rgba(148, 163, 184, 0.28)",
      tooltipBg: dark ? "rgba(7, 17, 31, 0.82)" : "rgba(255, 255, 255, 0.86)",
      tooltipTitle: dark ? "#ffffff" : "#0f172a",
      tooltipBody: dark ? "#dbeafe" : "#334155",
      tooltipBorder: dark ? "rgba(110, 231, 255, 0.24)" : "rgba(47, 140, 255, 0.22)",
      revenue: dark ? "#6ee7ff" : "#2f8cff",
      revenueDeep: dark ? "#38bdf8" : "#2563eb",
      patients: dark ? "#52f7a4" : "#16a34a",
      patientsDeep: dark ? "#22c55e" : "#15803d",
      services: dark ? "#c4b5fd" : "#7c3aed",
      servicesDeep: dark ? "#8b5cf6" : "#6d28d9",
      doctors: dark ? "#f0abfc" : "#c026d3",
      doctorsDeep: dark ? "#d946ef" : "#a21caf",
      active: dark ? "#67e8f9" : "#0891b2",
      completed: dark ? "#86efac" : "#22c55e",
      cancelled: dark ? "#fb7185" : "#ef4444",
      pending: dark ? "#fbbf24" : "#f59e0b",
      paid: dark ? "#6ee7b7" : "#10b981",
      refunded: dark ? "#a5b4fc" : "#6366f1",
      neutral: dark ? "#94a3b8" : "#64748b"
    };
  }

  function alpha(hex, opacity) {
    const clean = String(hex || "").replace("#", "");
    if (clean.length !== 6) return hex;
    const value = parseInt(clean, 16);
    const r = (value >> 16) & 255;
    const g = (value >> 8) & 255;
    const b = value & 255;
    return `rgba(${r}, ${g}, ${b}, ${opacity})`;
  }

  function makeGradient(ctx, area, stops, axis = "vertical") {
    if (!ctx || !area) return stops[0]?.[1] || "#2f8cff";
    const gradient = axis === "horizontal"
      ? ctx.createLinearGradient(area.left, 0, area.right, 0)
      : ctx.createLinearGradient(0, area.bottom, 0, area.top);

    stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
    return gradient;
  }

  function gradientFor(context, stops, axis = "vertical") {
    const chart = context.chart;
    return makeGradient(chart.ctx, chart.chartArea, stops, axis);
  }

  function formatCurrency(value) {
    if (window.MedSettings?.formatCurrency) return window.MedSettings.formatCurrency(value);
    return Number(value || 0).toLocaleString("ru-RU", {
      style: "currency",
      currency: "RUB",
      maximumFractionDigits: 0
    });
  }

  function formatNumber(value) {
    return Number(value || 0).toLocaleString("ru-RU");
  }

  function formatPeriod(label) {
    const text = String(label || "").trim();
    return monthLabels[text] || text || "Период";
  }

  function statusLabel(status) {
    return statusLabels[String(status || "").toLowerCase()] || status || "Без статуса";
  }

  function statusColor(status) {
    const palette = colors();
    const key = String(status || "").toLowerCase();
    if (["active", "confirmed"].includes(key)) return palette.active;
    if (key === "completed" || key === "paid") return palette.completed;
    if (key === "cancelled" || key === "failed") return palette.cancelled;
    if (key === "pending") return palette.pending;
    if (key === "refunded") return palette.refunded;
    return palette.neutral;
  }

  function truncateLabel(value, max = 28) {
    const text = String(value || "Без названия").trim();
    return text.length > max ? `${text.slice(0, max - 3)}...` : text;
  }

  function hasValues(values) {
    return Array.isArray(values) && values.some((value) => Number(value || 0) > 0);
  }

  function deepMerge(target, source) {
    const output = { ...target };
    Object.entries(source || {}).forEach(([key, value]) => {
      const isGradient = typeof CanvasGradient !== "undefined" && value instanceof CanvasGradient;
      if (value && typeof value === "object" && !Array.isArray(value) && !isGradient) {
        output[key] = deepMerge(output[key] || {}, value);
      } else {
        output[key] = value;
      }
    });
    return output;
  }

  function tooltip(callbacks = {}, displayColors = false) {
    const palette = colors();
    return {
      enabled: true,
      displayColors,
      usePointStyle: true,
      backgroundColor: palette.tooltipBg,
      titleColor: palette.tooltipTitle,
      bodyColor: palette.tooltipBody,
      borderColor: palette.tooltipBorder,
      borderWidth: 1,
      padding: 13,
      boxPadding: 6,
      cornerRadius: 16,
      caretSize: 7,
      titleFont: { size: 12, weight: "700" },
      bodyFont: { size: 13, weight: "650" },
      callbacks: {
        title(items) {
          return formatPeriod(items[0]?.label);
        },
        ...callbacks
      }
    };
  }

  function legend(display = false) {
    const palette = colors();
    return {
      display,
      position: "bottom",
      align: "center",
      labels: {
        color: palette.muted,
        boxWidth: 8,
        boxHeight: 8,
        borderRadius: 999,
        usePointStyle: true,
        pointStyle: "circle",
        padding: 14,
        font: { size: 11, weight: "700" }
      }
    };
  }

  function cartesianScales(options = {}) {
    const palette = colors();
    const horizontal = options.horizontal;
    const currency = options.currency;
    const integer = options.integer !== false;

    return {
      x: {
        beginAtZero: horizontal,
        border: { color: "transparent" },
        grid: { color: horizontal ? palette.grid : "transparent", drawTicks: false },
        ticks: {
          color: palette.muted,
          padding: 8,
          precision: integer ? 0 : undefined,
          font: { size: 11, weight: "650" },
          callback(value) {
            if (horizontal) {
              const raw = this.getLabelForValue ? this.getLabelForValue(value) : value;
              return currency ? formatCurrency(raw).replace(",00", "") : formatNumber(raw);
            }
            return formatPeriod(this.getLabelForValue(value));
          }
        }
      },
      y: {
        beginAtZero: true,
        border: { color: "transparent" },
        grid: { color: horizontal ? "transparent" : palette.grid, drawTicks: false },
        ticks: {
          color: palette.muted,
          padding: 8,
          precision: integer ? 0 : undefined,
          font: { size: 11, weight: "650" },
          callback(value) {
            if (horizontal) return truncateLabel(this.getLabelForValue(value), 26);
            return currency ? formatCurrency(value).replace(",00", "") : formatNumber(value);
          }
        }
      }
    };
  }

  function animation(kind = "line") {
    const baseDelay = (context) => {
      if (context.type !== "data" || context.mode !== "default") return 0;
      return context.dataIndex * 70 + context.datasetIndex * 90;
    };

    if (kind === "doughnut") {
      return {
        animateRotate: true,
        animateScale: true,
        duration: 1050,
        easing: "easeOutQuart"
      };
    }

    return {
      duration: kind === "line" ? 1150 : 900,
      easing: "easeOutQuart",
      delay: baseDelay
    };
  }

  function options(kind = "line", extra = {}) {
    const base = {
      responsive: true,
      maintainAspectRatio: false,
      resizeDelay: 120,
      layout: { padding: { top: 8, right: 8, bottom: 0, left: 4 } },
      animation: animation(kind),
      interaction: {
        intersect: false,
        mode: kind === "bar" ? "nearest" : "index"
      },
      plugins: {
        legend: legend(false),
        tooltip: tooltip()
      },
      scales: kind === "doughnut" ? {} : cartesianScales()
    };

    return deepMerge(base, extra);
  }

  function ensureState(canvas) {
    const card = canvas.closest(".chart-card, .report-panel, .metric-card, .card");
    if (!card) return null;

    let state = card.querySelector(`[data-chart-state="${canvas.id}"]`);
    if (!state) {
      state = document.createElement("div");
      state.className = "chart-state";
      state.dataset.chartState = canvas.id;
      card.appendChild(state);
    }

    return { card, state };
  }

  function setChartState(id, stateName, message = EMPTY_TEXT) {
    const canvas = document.getElementById(id);
    if (!canvas) return;

    const stateInfo = ensureState(canvas);
    if (!stateInfo) return;

    const { card, state } = stateInfo;
    card.classList.toggle("chart-is-loading", stateName === "loading");
    card.classList.toggle("chart-is-empty", stateName === "empty");
    card.classList.toggle("chart-is-ready", stateName === "ready");
    canvas.classList.toggle("is-chart-hidden", stateName !== "ready");
    canvas.hidden = stateName !== "ready";

    if (stateName === "loading") {
      state.hidden = false;
      state.innerHTML = `
        <div class="chart-skeleton">
          <span></span><span></span><span></span><span></span><span></span>
        </div>
      `;
      return;
    }

    if (stateName === "empty") {
      state.hidden = false;
      state.innerHTML = `<div class="chart-empty-mark"></div><span>${message}</span>`;
      return;
    }

    state.hidden = true;
    state.innerHTML = "";
  }

  function showLoading(ids) {
    ids.forEach((id) => setChartState(id, "loading"));
  }

  function destroyChart(registry, id) {
    const canvas = document.getElementById(id);
    const chartFromCanvas = window.Chart && canvas ? Chart.getChart(canvas) : null;
    const chart = registry?.[id] || chartFromCanvas;

    if (chart) chart.destroy();
    if (registry) delete registry[id];
  }

  function renderChart(registry, id, config, configOptions = {}) {
    const canvas = document.getElementById(id);
    if (!canvas) return null;

    if (configOptions.empty) {
      destroyChart(registry, id);
      setChartState(id, "empty", configOptions.emptyText || EMPTY_TEXT);
      return null;
    }

    if (typeof Chart === "undefined") {
      destroyChart(registry, id);
      setChartState(id, "empty", "Chart.js не загружен");
      console.error("Chart.js не загружен");
      return null;
    }

    destroyChart(registry, id);
    setChartState(id, "ready");

    const plugins = [glowPlugin, ...(config.plugins || [])];
    const chart = new Chart(canvas, { ...config, plugins });
    if (registry) registry[id] = chart;
    return chart;
  }

  function onThemeChange(callback) {
    let frame = null;
    const redraw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(callback);
    };

    window.addEventListener("medsecure:theme", redraw);
    return () => window.removeEventListener("medsecure:theme", redraw);
  }

  window.MedCharts = {
    EMPTY_TEXT,
    alpha,
    animation,
    cartesianScales,
    colors,
    destroyChart,
    formatCurrency,
    formatNumber,
    formatPeriod,
    gradientFor,
    hasValues,
    legend,
    makeGradient,
    onThemeChange,
    options,
    renderChart,
    setChartState,
    showLoading,
    statusColor,
    statusLabel,
    tooltip,
    truncateLabel
  };
})();
