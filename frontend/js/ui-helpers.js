(function () {
  "use strict";

  const TOAST_ICONS = {
    success: "check-circle-2",
    error: "circle-alert",
    warning: "triangle-alert",
    info: "info"
  };

  const CONFIRM_DEFAULTS = {
    title: "Подтвердите действие",
    description: "Это действие требует подтверждения.",
    warning: "Действие может быть необратимым.",
    cancelText: "Отмена",
    confirmText: "Удалить",
    type: "danger"
  };

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#039;"
    }[char]));
  }

  function ensureToastRegion() {
    let region = document.getElementById("medToastRegion");
    if (region) return region;

    region = document.createElement("div");
    region.id = "medToastRegion";
    region.className = "toast-region";
    region.setAttribute("aria-live", "polite");
    region.setAttribute("aria-atomic", "false");
    document.body.appendChild(region);
    return region;
  }

  function normalizeToastArgs(messageOrOptions, type) {
    if (typeof messageOrOptions === "object" && messageOrOptions !== null) {
      return {
        message: messageOrOptions.message || messageOrOptions.text || "",
        title: messageOrOptions.title || "",
        type: messageOrOptions.type || type || "info",
        duration: Number(messageOrOptions.duration || 3400)
      };
    }

    return {
      message: String(messageOrOptions || ""),
      title: "",
      type: type || "info",
      duration: 3400
    };
  }

  function showToast(messageOrOptions, type) {
    const options = normalizeToastArgs(messageOrOptions, type);
    const toastType = TOAST_ICONS[options.type] ? options.type : "info";
    const region = ensureToastRegion();
    const toast = document.createElement("div");

    toast.className = `toast-item toast-${toastType}`;
    toast.setAttribute("role", options.type === "error" ? "alert" : "status");
    toast.innerHTML = `
      <div class="toast-icon"><i data-lucide="${TOAST_ICONS[toastType]}"></i></div>
      <div class="toast-copy">
        ${options.title ? `<b>${escapeHtml(options.title)}</b>` : ""}
        <span>${escapeHtml(options.message)}</span>
      </div>
      <button class="toast-close" type="button" aria-label="Закрыть уведомление">
        <i data-lucide="x"></i>
      </button>
    `;

    region.appendChild(toast);
    refreshIcons();

    const dismiss = () => {
      toast.classList.add("is-leaving");
      window.setTimeout(() => toast.remove(), 180);
    };

    toast.querySelector(".toast-close")?.addEventListener("click", dismiss);
    window.setTimeout(dismiss, options.duration);
    return toast;
  }

  function showLegacyToast(toastElement, message, type = "info", duration = 3000) {
    if (!toastElement) return showToast(message, type);
    toastElement.className = `toast toast-${type} is-visible`;
    toastElement.textContent = message;
    toastElement.hidden = false;
    window.clearTimeout(toastElement._medToastTimer);
    toastElement._medToastTimer = window.setTimeout(() => {
      toastElement.hidden = true;
      toastElement.classList.remove("is-visible");
    }, duration);
    return toastElement;
  }

  function detailRows(details) {
    if (!Array.isArray(details) || !details.length) return "";
    return `
      <div class="confirm-details">
        ${details.map((item) => `
          <div>
            <span>${escapeHtml(item.label)}</span>
            <b>${escapeHtml(item.value || "—")}</b>
          </div>
        `).join("")}
      </div>
    `;
  }

  function showConfirmModal(options = {}) {
    const config = { ...CONFIRM_DEFAULTS, ...options };

    return new Promise((resolve) => {
      const backdrop = document.createElement("div");
      const previousActive = document.activeElement;

      backdrop.className = "modal-backdrop confirm-backdrop";
      backdrop.innerHTML = `
        <section class="modal-card confirm-card" role="dialog" aria-modal="true" aria-labelledby="confirmModalTitle">
          <div class="confirm-icon confirm-${escapeHtml(config.type)}">
            <i data-lucide="${config.type === "warning" ? "triangle-alert" : "trash-2"}"></i>
          </div>
          <div class="confirm-copy">
            <h2 id="confirmModalTitle">${escapeHtml(config.title)}</h2>
            <p>${escapeHtml(config.description)}</p>
            ${detailRows(config.details)}
            <div class="confirm-warning">
              <i data-lucide="shield-alert"></i>
              <span>${escapeHtml(config.warning)}</span>
            </div>
          </div>
          <div class="modal-actions confirm-actions">
            <button class="btn btn-secondary" type="button" data-confirm-cancel>${escapeHtml(config.cancelText)}</button>
            <button class="btn ${config.type === "danger" ? "btn-danger" : "btn-primary"}" type="button" data-confirm-ok>
              ${escapeHtml(config.confirmText)}
            </button>
          </div>
        </section>
      `;

      function close(value) {
        backdrop.classList.add("is-leaving");
        document.removeEventListener("keydown", onKeydown);
        window.setTimeout(() => {
          backdrop.remove();
          if (previousActive?.focus) previousActive.focus();
          resolve(value);
        }, 170);
      }

      function onKeydown(event) {
        if (event.key === "Escape") close(false);
      }

      backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop) close(false);
      });
      backdrop.querySelector("[data-confirm-cancel]")?.addEventListener("click", () => close(false));
      backdrop.querySelector("[data-confirm-ok]")?.addEventListener("click", () => close(true));
      document.addEventListener("keydown", onKeydown);
      document.body.appendChild(backdrop);
      refreshIcons();
      window.setTimeout(() => backdrop.querySelector("[data-confirm-cancel]")?.focus(), 20);
    });
  }

  function showSkeleton(container, count = 5, variant = "table") {
    const node = typeof container === "string" ? document.querySelector(container) : container;
    if (!node) return;

    const row = variant === "card"
      ? '<div class="skeleton skeleton-card"></div>'
      : `
        <div class="skeleton-row">
          <div class="service-left">
            <div class="skeleton skel-circle"></div>
            <div>
              <div class="skeleton skel-text"></div>
              <div class="skeleton skel-text small"></div>
            </div>
          </div>
          <div class="skeleton skel-pill"></div>
          <div class="skeleton skel-text small"></div>
          <div class="skeleton skel-pill"></div>
          <div class="actions">
            <div class="skeleton skel-btn"></div>
            <div class="skeleton skel-btn"></div>
          </div>
        </div>
      `;

    node.innerHTML = Array.from({ length: count }, () => row).join("");
  }

  function showEmptyState(container, options = {}) {
    const node = typeof container === "string" ? document.querySelector(container) : container;
    if (!node) return;

    const icon = options.icon || "inbox";
    const title = options.title || "Данных пока нет";
    const description = options.description || "Здесь появится информация после добавления.";
    const action = options.actionLabel
      ? `<button class="btn btn-primary" type="button" data-empty-action>${escapeHtml(options.actionLabel)}</button>`
      : "";

    node.hidden = false;
    node.classList.remove("is-hidden");
    node.classList.add("empty-state");
    node.innerHTML = `
      <i data-lucide="${escapeHtml(icon)}"></i>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(description)}</p>
      ${action}
    `;

    if (options.onAction || options.actionHref) {
      node.querySelector("[data-empty-action]")?.addEventListener("click", () => {
        if (options.actionHref) {
          window.location.href = options.actionHref;
          return;
        }
        options.onAction?.();
      });
    }

    refreshIcons();
  }

  function setButtonLoading(button, isLoading, text = "Сохранение...") {
    if (!button) return;

    if (isLoading) {
      if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
      button.disabled = true;
      button.classList.add("is-ui-loading");
      button.innerHTML = `<span class="button-spinner" aria-hidden="true"></span><span>${escapeHtml(text)}</span>`;
      return;
    }

    button.disabled = false;
    button.classList.remove("is-ui-loading");
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
    refreshIcons();
  }

  function clearFormErrors(form) {
    const node = typeof form === "string" ? document.querySelector(form) : form;
    if (!node) return;

    node.querySelectorAll(".field-error-text").forEach((error) => error.remove());
    node.querySelectorAll(".has-field-error").forEach((field) => field.classList.remove("has-field-error"));
    node.querySelectorAll("[aria-invalid='true']").forEach((field) => {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    });
  }

  function showFieldError(field, message) {
    const input = typeof field === "string" ? document.querySelector(field) : field;
    if (!input) return;

    const holder = input.closest("label") || input.parentElement;
    if (!holder) return;

    const old = holder.querySelector(".field-error-text");
    if (old) old.remove();

    const id = input.id || input.name || `field-${Math.random().toString(36).slice(2)}`;
    if (!input.id) input.id = id;

    const error = document.createElement("span");
    error.className = "field-error-text";
    error.id = `${id}-error`;
    error.textContent = message;
    holder.appendChild(error);
    holder.classList.add("has-field-error");
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", error.id);
  }

  function formatDate(value, options = {}) {
    if (!value) return "—";
    const raw = String(value);
    const date = new Date(raw.includes("T") ? raw : `${raw.slice(0, 10)}T00:00:00`);
    if (Number.isNaN(date.getTime())) return raw;
    return date.toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: options.long ? "long" : "2-digit",
      year: "numeric",
      ...(options.time ? { hour: "2-digit", minute: "2-digit" } : {})
    });
  }

  function formatMoney(value, currency = "RUB") {
    return Number(value || 0).toLocaleString("ru-RU", {
      style: "currency",
      currency: currency || "RUB",
      maximumFractionDigits: currency === "RUB" ? 0 : 2
    });
  }

  function errorMessage(error, fallback = "Не удалось выполнить действие") {
    return error?.message || fallback;
  }

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons();
    }
  }

  window.MedUI = {
    showToast,
    showLegacyToast,
    showConfirmModal,
    showSkeleton,
    showEmptyState,
    setButtonLoading,
    clearFormErrors,
    showFieldError,
    formatDate,
    formatMoney,
    errorMessage,
    escapeHtml,
    refreshIcons
  };

  window.showToast = window.showToast || showToast;
  window.showConfirmModal = window.showConfirmModal || showConfirmModal;
})();
