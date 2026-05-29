(function () {
  "use strict";

  const statusLabels = {
    active: "Активна",
    inactive: "Неактивен",
    completed: "Завершена",
    cancelled: "Отменена",
    pending: "Ожидает оплаты",
    paid: "Оплачено",
    failed: "Ошибка",
    refunded: "Возврат"
  };

  const methodLabels = {
    cash: "Наличные",
    card: "Карта",
    online: "Онлайн",
    balance: "Баланс"
  };

  function getId() {
    const id = Number(new URLSearchParams(window.location.search).get("id"));
    return Number.isInteger(id) && id > 0 ? id : null;
  }

  function role() {
    return window.AuthGuard?.getUser?.()?.role || "patient";
  }

  function setupSidebarRole() {
    document.body.dataset.sidebarRole = role();
  }

  function requireAuth() {
    return window.AuthGuard?.requireAuth?.() !== false;
  }

  async function api(url, options = {}) {
    const token = localStorage.getItem("token");
    const response = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
      }
    });

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json") ? await response.json() : await response.text();

    if (response.status === 401) {
      window.AuthGuard?.logout?.();
      return null;
    }

    if (!response.ok) {
      const error = new Error(payload?.error || "Ошибка запроса");
      error.status = response.status;
      throw error;
    }

    return payload;
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#039;"
    }[char]));
  }

  function date(value, withTime = false) {
    if (!value) return "—";
    const raw = String(value);
    const parsed = new Date(raw.includes("T") ? raw : `${raw.slice(0, 10)}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return raw;
    return parsed.toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "long",
      year: "numeric",
      ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {})
    });
  }

  function time(value) {
    return value ? String(value).slice(0, 5) : "—";
  }

  function money(value, currency = "RUB") {
    return Number(value || 0).toLocaleString("ru-RU", {
      style: "currency",
      currency: currency || "RUB",
      maximumFractionDigits: currency === "RUB" ? 0 : 2
    });
  }

  function fact(label, value) {
    return `<div class="details-fact"><span>${escapeHtml(label)}</span><b>${escapeHtml(value || "—")}</b></div>`;
  }

  function empty(title, description, icon = "inbox") {
    return `
      <div class="empty-state details-empty">
        <i data-lucide="${escapeHtml(icon)}"></i>
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(description)}</p>
      </div>
    `;
  }

  function error(container, message, status = "") {
    if (!container) return;
    container.hidden = false;
    container.className = "error-state";
    container.innerHTML = `
      <h3>${escapeHtml(status === 403 ? "Нет доступа" : "Не удалось открыть детали")}</h3>
      <p>${escapeHtml(message || "Попробуйте вернуться назад и открыть страницу снова.")}</p>
    `;
    refreshIcons();
  }

  function loading(container, message = "Загрузка деталей...") {
    if (!container) return;
    container.hidden = false;
    container.className = "loading";
    container.textContent = message;
  }

  function setUserInfo() {
    const user = window.AuthGuard?.getUser?.() || {};
    const name = document.getElementById("userName");
    const email = document.getElementById("userEmail");
    if (name) name.textContent = user.name || role();
    if (email) email.textContent = user.email || "";
  }

  function refreshIcons() {
    if (window.lucide) window.lucide.createIcons();
  }

  function setBackButton(fallback) {
    const button = document.getElementById("detailsBackBtn");
    if (!button) return;
    button.addEventListener("click", () => {
      if (window.history.length > 1) {
        window.history.back();
        return;
      }
      window.location.href = fallback || "/";
    });
  }

  window.DetailUI = {
    api,
    date,
    empty,
    error,
    escapeHtml,
    fact,
    getId,
    loading,
    methodLabels,
    money,
    refreshIcons,
    requireAuth,
    role,
    setBackButton,
    setUserInfo,
    setupSidebarRole,
    statusLabels,
    time
  };
})();
