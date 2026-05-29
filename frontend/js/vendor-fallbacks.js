(function () {
  "use strict";

  const ICON_PATHS = {
    "arrow-left": '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
    "arrow-up-right": '<path d="M7 17 17 7"/><path d="M7 7h10v10"/>',
    "bar-chart": '<path d="M3 3v18h18"/><path d="M8 17V9"/><path d="M13 17V5"/><path d="M18 17v-4"/>',
    "bar-chart-3": '<path d="M3 3v18h18"/><path d="M8 17V9"/><path d="M13 17V5"/><path d="M18 17v-4"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
    "bell-off": '<path d="m2 2 20 20"/><path d="M8.6 4.7A6 6 0 0 1 18 8c0 2.1.3 3.6.8 4.7"/><path d="M6 8c0 7-3 7-3 9h14"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/>',
    "badge-check": '<path d="M3.9 9.2a2 2 0 0 1 0-2.4l1.3-1.6a2 2 0 0 1 2.4-.5l1.9.8a2 2 0 0 0 1.6 0l1.9-.8a2 2 0 0 1 2.4.5l1.3 1.6a2 2 0 0 1 0 2.4l-1.1 1.4a2 2 0 0 0-.4 1.5l.3 1.8a2 2 0 0 1-1.4 2.2l-1.8.5a2 2 0 0 0-1.2.9l-1 1.6a2 2 0 0 1-3.4 0l-1-1.6a2 2 0 0 0-1.2-.9l-1.8-.5a2 2 0 0 1-1.4-2.2l.3-1.8a2 2 0 0 0-.4-1.5Z"/><path d="m9 12 2 2 4-5"/>',
    calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M3 10h18"/>',
    "calendar-check": '<path d="M8 2v4"/><path d="M16 2v4"/><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M3 10h18"/><path d="m9 16 2 2 4-5"/>',
    "calendar-days": '<path d="M8 2v4"/><path d="M16 2v4"/><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M3 10h18"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M16 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/>',
    "calendar-off": '<path d="m2 2 20 20"/><path d="M8 2v4"/><path d="M16 2v4"/><path d="M3 10h7"/><path d="M14 10h7"/><path d="M19 19H5a2 2 0 0 1-2-2V7c0-.6.2-1.1.6-1.5"/><path d="M9 4h10a2 2 0 0 1 2 2v10"/>',
    "calendar-plus": '<path d="M8 2v4"/><path d="M16 2v4"/><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M3 10h18"/><path d="M12 14v5"/><path d="M9.5 16.5h5"/>',
    "calendar-x": '<path d="M8 2v4"/><path d="M16 2v4"/><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M3 10h18"/><path d="m10 15 4 4"/><path d="m14 15-4 4"/>',
    check: '<path d="m20 6-11 11-5-5"/>',
    "check-check": '<path d="m18 6-7 7-3-3"/><path d="m22 10-7.5 7.5L13 16"/><path d="m2 12 5 5L17 7"/>',
    "check-circle": '<path d="m9 12 2 2 4-5"/><circle cx="12" cy="12" r="10"/>',
    "check-circle-2": '<path d="m9 12 2 2 4-5"/><circle cx="12" cy="12" r="10"/>',
    "chevron-left": '<path d="m15 18-6-6 6-6"/>',
    "chevron-right": '<path d="m9 18 6-6-6-6"/>',
    "circle-alert": '<circle cx="12" cy="12" r="10"/><path d="M12 8v5"/><path d="M12 16h.01"/>',
    "circle-check": '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-5"/>',
    "credit-card": '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    "edit-3": '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    "headphones": '<path d="M3 14a9 9 0 0 1 18 0"/><path d="M21 14v3a2 2 0 0 1-2 2h-1v-7h1a2 2 0 0 1 2 2Z"/><path d="M3 14v3a2 2 0 0 0 2 2h1v-7H5a2 2 0 0 0-2 2Z"/>',
    "heart-pulse": '<path d="M19 14c1.5-1.5 2-3.5.8-5.5-1.6-2.7-5.4-2.9-7.8-.5-2.4-2.4-6.2-2.2-7.8.5C3 10.5 3.5 12.5 5 14l7 7Z"/><path d="M3 13h4l2-4 4 8 2-4h6"/>',
    home: '<path d="m3 11 9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M9 20v-6h6v6"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="m5 5-3 7v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-7l-3-7Z"/>',
    "info": '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    "log-out": '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
    "panel-right-open": '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/><path d="m10 10 2 2-2 2"/>',
    "pencil": '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    "pie-chart": '<path d="M21 12c0 5-4 9-9 9s-9-4-9-9 4-9 9-9v9Z"/><path d="M12 3a9 9 0 0 1 9 9h-9Z"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
    receipt: '<path d="M4 2v20l3-2 3 2 3-2 3 2 4-2V2Z"/><path d="M8 7h8"/><path d="M8 12h8"/><path d="M8 17h5"/>',
    "receipt-text": '<path d="M4 2v20l3-2 3 2 3-2 3 2 4-2V2Z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/>',
    "refresh-cw": '<path d="M21 12a9 9 0 0 1-15.5 6.3L3 16"/><path d="M3 21v-5h5"/><path d="M3 12A9 9 0 0 1 18.5 5.7L21 8"/><path d="M21 3v5h-5"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    "search-x": '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="m9 9 4 4"/><path d="m13 9-4 4"/>',
    settings: '<path d="M12 15.5A3.5 3.5 0 1 0 12 8a3.5 3.5 0 0 0 0 7.5Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1A2 2 0 1 1 4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1A2 2 0 1 1 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h.1a1.7 1.7 0 0 0 1.9-.3l.1-.1A2 2 0 1 1 19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
    "shield-alert": '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="M12 8v5"/><path d="M12 16h.01"/>',
    stethoscope: '<path d="M6 3v6a4 4 0 0 0 8 0V3"/><path d="M10 13v2a5 5 0 0 0 10 0v-3"/><circle cx="20" cy="10" r="2"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.9 4.9 1.4 1.4"/><path d="m17.7 17.7 1.4 1.4"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.3 17.7-1.4 1.4"/><path d="m19.1 4.9-1.4 1.4"/>',
    "toggle-left": '<rect x="2" y="7" width="20" height="10" rx="5"/><circle cx="7" cy="12" r="3"/>',
    "toggle-right": '<rect x="2" y="7" width="20" height="10" rx="5"/><circle cx="17" cy="12" r="3"/>',
    "trash": '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 15H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    "trash-2": '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 15H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    "trending-up": '<path d="m3 17 6-6 4 4 8-8"/><path d="M14 7h7v7"/>',
    "triangle-alert": '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    user: '<path d="M19 21a7 7 0 0 0-14 0"/><circle cx="12" cy="7" r="4"/>',
    "user-check": '<path d="M16 21a6 6 0 0 0-12 0"/><circle cx="10" cy="7" r="4"/><path d="m16 11 2 2 4-4"/>',
    "user-plus": '<path d="M16 21a6 6 0 0 0-12 0"/><circle cx="10" cy="7" r="4"/><path d="M19 8v6"/><path d="M16 11h6"/>',
    "user-round-plus": '<path d="M18 21a6 6 0 0 0-12 0"/><circle cx="12" cy="7" r="4"/><path d="M19 8v6"/><path d="M16 11h6"/>',
    "user-round-x": '<path d="M18 21a6 6 0 0 0-12 0"/><circle cx="12" cy="7" r="4"/><path d="m17 8 4 4"/><path d="m21 8-4 4"/>',
    "user-x": '<path d="M16 21a6 6 0 0 0-12 0"/><circle cx="10" cy="7" r="4"/><path d="m17 8 4 4"/><path d="m21 8-4 4"/>',
    users: '<path d="M16 21a6 6 0 0 0-12 0"/><circle cx="10" cy="7" r="4"/><path d="M22 21a5 5 0 0 0-4-5"/><path d="M16 3.1a4 4 0 0 1 0 7.8"/>',
    wallet: '<path d="M19 7V5a2 2 0 0 0-2-2H5a3 3 0 0 0 0 6h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a3 3 0 0 1-3-3V6"/><path d="M16 14h.01"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    "x-circle": '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>'
  };

  function iconSvg(name) {
    const path = ICON_PATHS[name] || ICON_PATHS.info;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-lucide="${name}">${path}</svg>`;
  }

  if (!window.lucide) {
    window.lucide = {
      createIcons() {
        document.querySelectorAll("i[data-lucide]").forEach((node) => {
          const name = node.getAttribute("data-lucide") || "info";
          node.outerHTML = iconSvg(name);
        });
      }
    };
  }

  if (!window.Chart) {
    const charts = new WeakMap();

    function asArray(value) {
      return Array.isArray(value) ? value : [];
    }

    function escapeHtml(value) {
      return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
    }

    function cssVar(name, fallback) {
      return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
    }

    function resolveColor(value, context, fallback) {
      if (typeof value === "function") {
        try {
          return value(context);
        } catch {
          return fallback;
        }
      }
      if (Array.isArray(value)) return value[context?.dataIndex % value.length] || fallback;
      return value || fallback;
    }

    function resizeCanvas(canvas) {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(180, Math.round(rect.width || canvas.parentElement?.clientWidth || 420));
      const height = Math.max(120, Math.round(rect.height || canvas.parentElement?.clientHeight || 240));
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const ctx = canvas.getContext("2d");
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      return { ctx, width, height };
    }

    function datasets(config) {
      return asArray(config?.data?.datasets);
    }

    function valuesOf(dataset) {
      return asArray(dataset?.data).map((value) => Number(value || 0));
    }

    function allValues(config) {
      return datasets(config).flatMap(valuesOf);
    }

    function roundedRect(ctx, x, y, width, height, radius) {
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(x, y, width, height, radius);
        ctx.fill();
        return;
      }

      ctx.fillRect(x, y, width, height);
    }

    function drawNoData(ctx, width, height) {
      ctx.fillStyle = cssVar("--app-muted", "rgba(100, 116, 139, 0.72)");
      ctx.font = "800 13px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Нет данных", width / 2, height / 2);
    }

    function drawGrid(ctx, width, height, pad, horizontal = false) {
      const grid = cssVar("--app-line", "rgba(148, 163, 184, 0.22)");
      ctx.save();
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.72;
      for (let i = 0; i < 4; i += 1) {
        const t = i / 3;
        ctx.beginPath();
        if (horizontal) {
          const x = pad.left + (width - pad.left - pad.right) * t;
          ctx.moveTo(x, pad.top);
          ctx.lineTo(x, height - pad.bottom);
        } else {
          const y = pad.top + (height - pad.top - pad.bottom) * t;
          ctx.moveTo(pad.left, y);
          ctx.lineTo(width - pad.right, y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawLabels(ctx, labels, width, height, pad, horizontal = false) {
      const muted = cssVar("--app-muted", "rgba(100, 116, 139, 0.82)");
      ctx.save();
      ctx.fillStyle = muted;
      ctx.font = "750 10px Inter, system-ui, sans-serif";
      ctx.textAlign = horizontal ? "right" : "center";
      const step = Math.max(1, Math.ceil(labels.length / 6));
      labels.forEach((label, index) => {
        if (index % step !== 0 && index !== labels.length - 1) return;
        if (horizontal) {
          const y = pad.top + ((height - pad.top - pad.bottom) * index) / Math.max(labels.length - 1, 1);
          ctx.fillText(String(label).slice(0, 13), pad.left - 10, y + 4);
        } else {
          const x = pad.left + ((width - pad.left - pad.right) * index) / Math.max(labels.length - 1, 1);
          ctx.fillText(String(label).slice(0, 10), x, height - 8);
        }
      });
      ctx.restore();
    }

    function smoothPath(ctx, points) {
      if (!points.length) return;
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let index = 1; index < points.length; index += 1) {
        const previous = points[index - 1];
        const point = points[index];
        const midX = (previous.x + point.x) / 2;
        const midY = (previous.y + point.y) / 2;
        ctx.quadraticCurveTo(previous.x, previous.y, midX, midY);
      }
      const last = points[points.length - 1];
      ctx.lineTo(last.x, last.y);
    }

    function drawLine(chart, width, height) {
      const { config, ctx, progress } = chart;
      const labels = asArray(config?.data?.labels);
      const sets = datasets(config);
      const values = allValues(config);
      if (!labels.length || !values.length || values.every((value) => value <= 0)) return drawNoData(ctx, width, height);

      const pad = { top: 18, right: 18, bottom: 28, left: 36 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;
      const max = Math.max(...values, 1);
      chart.chartArea = { left: pad.left, right: width - pad.right, top: pad.top, bottom: height - pad.bottom };
      drawGrid(ctx, width, height, pad);

      sets.forEach((dataset, datasetIndex) => {
        const setValues = valuesOf(dataset);
        const points = labels.map((label, dataIndex) => {
          const raw = Number(setValues[dataIndex] || 0);
          const x = pad.left + (plotW * dataIndex) / Math.max(labels.length - 1, 1);
          const y = height - pad.bottom - ((raw * progress) / max) * plotH;
          return { dataIndex, dataset, datasetIndex, label, raw, x, y };
        });
        const context = { chart, dataset, datasetIndex, dataIndex: 0 };
        const stroke = resolveColor(dataset.borderColor || dataset.backgroundColor, context, "#2f8cff");

        if (dataset.fill) {
          const fill = resolveColor(dataset.backgroundColor, context, "rgba(47, 140, 255, 0.14)");
          ctx.save();
          smoothPath(ctx, points);
          ctx.lineTo(points[points.length - 1].x, height - pad.bottom);
          ctx.lineTo(points[0].x, height - pad.bottom);
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.globalAlpha = 0.9;
          ctx.fill();
          ctx.restore();
        }

        ctx.save();
        ctx.shadowColor = dataset.medGlow?.color || "transparent";
        ctx.shadowBlur = dataset.medGlow?.blur || 0;
        ctx.shadowOffsetY = dataset.medGlow?.offsetY || 0;
        smoothPath(ctx, points);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = dataset.borderWidth || 3;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();
        ctx.restore();

        points.forEach((point) => {
          ctx.save();
          ctx.fillStyle = resolveColor(dataset.pointBackgroundColor || stroke, { ...point, chart }, stroke);
          ctx.strokeStyle = resolveColor(dataset.pointBorderColor || stroke, { ...point, chart }, stroke);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(point.x, point.y, dataset.pointRadius || 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          chart.hitItems.push({ ...point, type: "point" });
        });
      });

      drawLabels(ctx, labels, width, height, pad);
    }

    function drawBar(chart, width, height) {
      const { config, ctx, progress } = chart;
      const labels = asArray(config?.data?.labels);
      const sets = datasets(config);
      const values = allValues(config);
      if (!labels.length || !values.length || values.every((value) => value <= 0)) return drawNoData(ctx, width, height);

      const horizontal = config?.options?.indexAxis === "y";
      const stacked = Boolean(config?.options?.scales?.x?.stacked || config?.options?.scales?.y?.stacked);
      const pad = horizontal
        ? { top: 16, right: 18, bottom: 18, left: 92 }
        : { top: 18, right: 18, bottom: 28, left: 36 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;
      const stackedTotals = labels.map((_, index) => sum(sets.map((dataset) => valuesOf(dataset)[index] || 0)));
      const max = Math.max(...(stacked ? stackedTotals : values), 1);

      chart.chartArea = { left: pad.left, right: width - pad.right, top: pad.top, bottom: height - pad.bottom };
      drawGrid(ctx, width, height, pad, horizontal);

      if (horizontal) {
        const rowH = plotH / Math.max(labels.length, 1);
        const barH = Math.min(18, rowH * 0.5);
        labels.forEach((label, dataIndex) => {
          let xOffset = pad.left;
          sets.forEach((dataset, datasetIndex) => {
            const value = Number(valuesOf(dataset)[dataIndex] || 0);
            const barW = (value / max) * plotW * progress;
            const x = stacked ? xOffset : pad.left;
            const y = pad.top + rowH * dataIndex + (rowH - barH) / 2 + (stacked ? 0 : datasetIndex * Math.min(5, barH / 4));
            const context = { chart, dataset, datasetIndex, dataIndex };
            ctx.save();
            ctx.fillStyle = resolveColor(dataset.backgroundColor || dataset.borderColor, context, "#2f8cff");
            roundedRect(ctx, x, y, Math.max(2, barW), barH, 9);
            ctx.restore();
            chart.hitItems.push({ dataset, datasetIndex, dataIndex, label, raw: value, type: "bar", x, y, width: barW, height: barH, horizontal: true });
            if (stacked) xOffset += barW;
          });
        });
        drawLabels(ctx, labels, width, height, pad, true);
        return;
      }

      const groupW = plotW / Math.max(labels.length, 1);
      const gap = Math.min(18, groupW * 0.22);
      const barW = stacked
        ? Math.max(10, Math.min(46, groupW - gap))
        : Math.max(8, Math.min(28, (groupW - gap) / Math.max(sets.length, 1)));

      labels.forEach((label, dataIndex) => {
        let yBase = height - pad.bottom;
        sets.forEach((dataset, datasetIndex) => {
          const value = Number(valuesOf(dataset)[dataIndex] || 0);
          const barH = (value / max) * plotH * progress;
          const xBase = pad.left + groupW * dataIndex + (groupW - (stacked ? barW : barW * sets.length)) / 2;
          const x = stacked ? xBase : xBase + barW * datasetIndex;
          const y = stacked ? yBase - barH : height - pad.bottom - barH;
          const context = { chart, dataset, datasetIndex, dataIndex };
          ctx.save();
          ctx.shadowColor = dataset.medGlow?.color || "transparent";
          ctx.shadowBlur = dataset.medGlow?.blur || 0;
          ctx.fillStyle = resolveColor(dataset.backgroundColor || dataset.borderColor, context, "#2f8cff");
          roundedRect(ctx, x, y, barW * 0.86, Math.max(2, barH), Math.min(14, barW / 2));
          ctx.restore();
          chart.hitItems.push({ dataset, datasetIndex, dataIndex, label, raw: value, type: "bar", x, y, width: barW, height: barH });
          if (stacked) yBase = y;
        });
      });

      drawLabels(ctx, labels, width, height, pad);
    }

    function drawDoughnut(chart, width, height) {
      const { config, ctx, progress } = chart;
      const labels = asArray(config?.data?.labels);
      const dataset = datasets(config)[0] || {};
      const values = valuesOf(dataset);
      const total = values.reduce((acc, value) => acc + Math.max(0, value), 0);
      if (!total) return drawNoData(ctx, width, height);

      const cx = width / 2;
      const cy = height / 2;
      const radius = Math.min(width, height) * 0.32;
      const lineWidth = Math.max(18, radius * 0.34);
      let start = -Math.PI / 2;

      ctx.save();
      ctx.lineWidth = lineWidth;
      ctx.lineCap = "round";
      values.forEach((value, dataIndex) => {
        const slice = (Math.max(0, value) / total) * Math.PI * 2 * progress;
        const end = start + slice;
        const context = { chart, dataset, datasetIndex: 0, dataIndex };
        ctx.beginPath();
        ctx.strokeStyle = resolveColor(dataset.backgroundColor, context, "#2f8cff");
        ctx.arc(cx, cy, radius, start, end);
        ctx.stroke();
        chart.hitItems.push({
          cx,
          cy,
          dataIndex,
          dataset,
          datasetIndex: 0,
          end,
          label: labels[dataIndex],
          radius,
          raw: value,
          start,
          type: "arc",
          width: lineWidth
        });
        start = end + 0.04;
      });
      ctx.restore();

      if (Math.min(width, height) >= 150) {
        ctx.save();
        ctx.fillStyle = cssVar("--app-text", "#0f172a");
        ctx.font = "850 20px Inter, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(total.toLocaleString("ru-RU"), cx, cy + 4);
        ctx.fillStyle = cssVar("--app-muted", "#64748b");
        ctx.font = "750 10px Inter, system-ui, sans-serif";
        ctx.fillText("всего", cx, cy + 22);
        ctx.restore();
      }
    }

    function sum(values) {
      return values.reduce((acc, value) => acc + Number(value || 0), 0);
    }

    function ensureTooltip() {
      let tooltip = document.querySelector(".premium-chart-tooltip");
      if (!tooltip) {
        tooltip = document.createElement("div");
        tooltip.className = "premium-chart-tooltip";
        document.body.appendChild(tooltip);
      }
      return tooltip;
    }

    function hideTooltip() {
      document.querySelector(".premium-chart-tooltip")?.classList.remove("is-visible");
    }

    function tooltipContent(chart, item) {
      const callbacks = chart.config?.options?.plugins?.tooltip?.callbacks || {};
      const titleItem = { label: item.label, dataIndex: item.dataIndex, datasetIndex: item.datasetIndex };
      const parsed = item.horizontal ? { x: item.raw, y: item.label } : { x: item.dataIndex, y: item.raw };
      const context = {
        chart,
        dataIndex: item.dataIndex,
        dataset: item.dataset,
        datasetIndex: item.datasetIndex,
        label: item.label,
        parsed,
        raw: item.raw
      };

      let title = item.label || "";
      let label = `${item.dataset?.label || "Значение"}: ${Number(item.raw || 0).toLocaleString("ru-RU")}`;

      try {
        if (callbacks.title) title = callbacks.title([titleItem]);
        if (callbacks.label) label = callbacks.label(context);
      } catch {
        // Keep the default tooltip text.
      }

      return { label: String(label || ""), title: String(title || "") };
    }

    function nearestItem(chart, x, y) {
      let best = null;
      let bestDistance = Infinity;

      chart.hitItems.forEach((item) => {
        if (item.type === "point") {
          const distance = Math.hypot(item.x - x, item.y - y);
          if (distance < 22 && distance < bestDistance) {
            best = item;
            bestDistance = distance;
          }
          return;
        }

        if (item.type === "bar") {
          const inside = x >= item.x - 4 && x <= item.x + item.width + 4 && y >= item.y - 8 && y <= item.y + item.height + 8;
          if (inside) {
            best = item;
            bestDistance = 0;
          }
          return;
        }

        if (item.type === "arc") {
          const distance = Math.hypot(x - item.cx, y - item.cy);
          let angle = Math.atan2(y - item.cy, x - item.cx);
          if (angle < -Math.PI / 2) angle += Math.PI * 2;
          const inRadius = distance > item.radius - item.width && distance < item.radius + item.width;
          if (inRadius && angle >= item.start && angle <= item.end) {
            best = item;
            bestDistance = 0;
          }
        }
      });

      return best;
    }

    class MiniChart {
      constructor(canvas, config = {}) {
        this.canvas = canvas;
        this.config = config;
        this.data = config.data || {};
        this.progress = 0;
        this.hitItems = [];
        this.destroyed = false;
        this.frame = null;
        this.handleMove = this.handleMove.bind(this);
        this.handleLeave = this.handleLeave.bind(this);
        this.canvas.addEventListener("mousemove", this.handleMove);
        this.canvas.addEventListener("mouseleave", this.handleLeave);
        charts.set(canvas, this);
        this.animate();
      }

      animate() {
        const startedAt = performance.now();
        const duration = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? 1 : 920;
        const step = (now) => {
          if (this.destroyed) return;
          const raw = Math.min(1, (now - startedAt) / duration);
          this.progress = 1 - Math.pow(1 - raw, 4);
          this.draw();
          if (raw < 1) this.frame = requestAnimationFrame(step);
        };
        this.frame = requestAnimationFrame(step);
      }

      draw() {
        const { ctx, width, height } = resizeCanvas(this.canvas);
        this.ctx = ctx;
        this.width = width;
        this.height = height;
        this.hitItems = [];
        ctx.clearRect(0, 0, width, height);

        if (this.config.type === "doughnut" || this.config.type === "pie") {
          drawDoughnut(this, width, height);
        } else if (this.config.type === "bar") {
          drawBar(this, width, height);
        } else {
          drawLine(this, width, height);
        }
      }

      handleMove(event) {
        const rect = this.canvas.getBoundingClientRect();
        const item = nearestItem(this, event.clientX - rect.left, event.clientY - rect.top);
        if (!item) {
          hideTooltip();
          return;
        }

        const tooltip = ensureTooltip();
        const content = tooltipContent(this, item);
        tooltip.innerHTML = `<b>${escapeHtml(content.title)}</b><span>${escapeHtml(content.label)}</span>`;
        tooltip.style.left = `${event.clientX}px`;
        tooltip.style.top = `${event.clientY}px`;
        tooltip.classList.add("is-visible");
      }

      handleLeave() {
        hideTooltip();
      }

      destroy() {
        this.destroyed = true;
        if (this.frame) cancelAnimationFrame(this.frame);
        this.canvas.removeEventListener("mousemove", this.handleMove);
        this.canvas.removeEventListener("mouseleave", this.handleLeave);
        charts.delete(this.canvas);
        hideTooltip();
        const ctx = this.canvas.getContext("2d");
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }

      static getChart(canvas) {
        return charts.get(canvas) || null;
      }
    }

    window.Chart = MiniChart;
  }
})();
