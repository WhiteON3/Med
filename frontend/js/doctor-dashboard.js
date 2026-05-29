function canUseDoctorPage() {
  return window.AuthGuard?.requireDoctor?.() === true;
}

document.addEventListener("DOMContentLoaded", () => {
  if (!canUseDoctorPage()) return;

  const token = localStorage.getItem("token");

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function dateRu(value) {
    if (!value) return "—";
    return new Date(`${value}T00:00:00`).toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "long"
    });
  }

  function firstName(name) {
    return String(name || "врач").trim().split(/\s+/)[0] || "врач";
  }

  function setInitials(name) {
    const initials = String(name || "Д")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase();

    document.querySelectorAll("#doctorInitials").forEach((node) => {
      node.textContent = initials || "Д";
    });
  }

  function showToast(message, type = "info") {
    window.MedUI?.showToast?.(message, type);
  }

  async function api(url) {
    const response = await fetch(url, {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      }
    });

    if (response.status === 401 || response.status === 403) {
      window.location.href = "/login.html";
      return null;
    }

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Не удалось загрузить данные");
    }

    return response.json();
  }

  function emptyState(text) {
    return `<div class="empty-state">${escapeHtml(text)}</div>`;
  }

  function appointmentCard(item) {
    const status = item.status || "active";

    return `
      <article class="appointment-item">
        <div class="appointment-time">${escapeHtml(item.time || "—")}</div>
        <div class="appointment-main">
          <b>${escapeHtml(item.patient_name || "Пациент")}</b>
          <span>${escapeHtml(item.service_name || "Услуга не указана")}</span>
        </div>
        <span class="status-badge ${escapeHtml(status)}">${statusText(status)}</span>
      </article>
    `;
  }

  function statusText(status) {
    const labels = {
      active: "Активна",
      completed: "Завершена",
      cancelled: "Отменена"
    };

    return labels[status] || status || "—";
  }

  async function loadDashboard() {
    const list = document.getElementById("todayAppointmentsList");

    try {
      const data = await api("/doctor/dashboard");
      if (!data) return;

      const doctorName = data.name || "врач";
      const nearest = data.nearestAppointment || null;
      const nearestDetails = data.nearestAppointmentDetails || nearest;
      const todayList = Array.isArray(data.todayAppointmentsList)
        ? data.todayAppointmentsList
        : [];

      document.getElementById("doctorGreeting").textContent =
        `Здравствуйте, ${firstName(doctorName)}`;
      document.getElementById("todayAppointmentsCount").textContent =
        Number(data.todayAppointments || todayList.length || 0);
      document.getElementById("patientsCount").textContent =
        Number(data.patientsCount || 0);
      document.getElementById("nearestAppointmentTime").textContent =
        nearest?.time || "—";
      document.getElementById("nearestAppointmentPatient").textContent =
        nearest?.patient_name
          ? `${nearest.patient_name}${nearestDetails?.date ? `, ${dateRu(nearestDetails.date)}` : ""}`
          : "Ближайших активных записей нет";

      const userName = document.getElementById("userName");
      if (userName) userName.textContent = doctorName;
      setInitials(doctorName);

      list.innerHTML = todayList.length
        ? todayList.map(appointmentCard).join("")
        : emptyState("На сегодня записей нет");

      if (window.lucide) window.lucide.createIcons();
    } catch (error) {
      console.error("DOCTOR DASHBOARD ERROR:", error);
      if (list) list.innerHTML = `<div class="error-state">${escapeHtml(error.message)}</div>`;
      showToast("Не удалось загрузить главную врача", "error");
    }
  }

  loadDashboard();
});
