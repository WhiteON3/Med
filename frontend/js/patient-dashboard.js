(function () {
  "use strict";

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.requirePatient?.()) return;

    setupShell();
    bindNavigation();
    document.getElementById("bookAppointmentBtn")?.addEventListener("click", () => {
      window.location.href = "/patient-appointments.html";
    });

    loadDashboard();
  });

  function setupShell(profile) {
    const user = window.AuthGuard?.getUser?.() || {};
    const displayName = profile?.name || user.name || "Пациент";
    const email = profile?.email || user.email || "";

    document.getElementById("userName").textContent = displayName;
    document.getElementById("userEmail").textContent = email;
    document.getElementById("userInitials").textContent = initials(displayName);

    document.querySelectorAll(".menu-item").forEach((link) => {
      const linkPath = new URL(link.href, window.location.origin).pathname;
      link.classList.toggle("active", linkPath === window.location.pathname);
    });

    const logoutBtn = document.getElementById("logout");
    if (logoutBtn && logoutBtn.dataset.bound !== "true") {
      logoutBtn.dataset.bound = "true";
      logoutBtn.addEventListener("click", () => {
        localStorage.removeItem("token");
        localStorage.removeItem("role");
        localStorage.removeItem("user");
        window.location.href = "/login.html";
      });
    }

    if (window.lucide) window.lucide.createIcons();
  }

  function bindNavigation() {
    document.addEventListener("click", (event) => {
      const target = event.target.closest("[data-href]");
      if (!target) return;
      event.preventDefault();
      window.location.href = target.dataset.href;
    });
  }

  async function loadDashboard() {
    const loading = document.getElementById("dashboardLoading");
    const error = document.getElementById("dashboardError");
    const content = document.getElementById("dashboardContent");

    loading.hidden = false;
    error.hidden = true;
    content.hidden = true;

    try {
      const data = await patientFetch("/patient/dashboard");
      if (!data) return;

      const fullName = data.profile?.name || "Пациент";
      const firstName = fullName.trim().split(/\s+/)[0] || "пациент";
      setupShell(data.profile);

      document.getElementById("greetingName").textContent = firstName;
      document.getElementById("visitsStat").textContent = data.stats?.visits ?? 0;
      document.getElementById("activeAppointmentsStat").textContent = data.stats?.activeAppointments ?? 0;
      document.getElementById("unpaidPaymentsStat").textContent = data.stats?.unpaidPayments ?? 0;
      renderNearest(data.nearestAppointment);

      loading.hidden = true;
      content.hidden = false;
    } catch (err) {
      console.error("PATIENT DASHBOARD LOAD ERROR:", err);
      showError(error, "Не удалось загрузить данные пациента");
      loading.hidden = true;
    } finally {
      if (window.lucide) window.lucide.createIcons();
    }
  }

  function renderNearest(appointment) {
    const container = document.getElementById("nearestAppointment");

    if (!appointment) {
      container.innerHTML = `
        <div class="empty-state">
          <i data-lucide="calendar-x"></i>
          <h3>Ближайших записей нет</h3>
          <p>Вы можете выбрать услугу и записаться на удобное время.</p>
          <button class="btn btn-primary" type="button" data-href="/patient-appointments.html">Записаться</button>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="nearest-date">${escapeHtml(formatDate(appointment.date))}</div>
      <div class="nearest-meta">
        <span>${escapeHtml(formatTime(appointment.time))}</span>
        <span>${escapeHtml(appointment.doctor_name || "Врач")}</span>
        <span>${escapeHtml(appointment.service_name || "Услуга")}</span>
      </div>
    `;
  }

  async function patientFetch(url, options = {}) {
    const token = localStorage.getItem("token");
    const response = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
      }
    });

    if (response.status === 401 || response.status === 403) {
      window.AuthGuard?.logout?.();
      return null;
    }

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json") ? await response.json() : await response.text();

    if (!response.ok) {
      const error = new Error(payload?.error || "Request failed");
      error.status = response.status;
      throw error;
    }

    return payload;
  }

  function showError(container, message) {
    container.className = "error-state";
    container.innerHTML = `<h3>${escapeHtml(message)}</h3><p>Попробуйте обновить страницу.</p>`;
    container.hidden = false;
  }

  function initials(name) {
    const parts = String(name || "Пациент").trim().split(/\s+/).filter(Boolean);
    return parts.slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "П";
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "long", year: "numeric" });
  }

  function formatTime(value) {
    return value ? String(value).slice(0, 5) : "—";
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
})();
