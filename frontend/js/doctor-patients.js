function canUseDoctorPage() {
  return window.AuthGuard?.requireDoctor?.() === true;
}

document.addEventListener("DOMContentLoaded", () => {
  if (!canUseDoctorPage()) return;

  const token = localStorage.getItem("token");
  const patientsTable = document.getElementById("doctorPatients");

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
    return new Date(`${value}T00:00:00`).toLocaleDateString("ru-RU");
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

  document.addEventListener("click", (event) => {
    const row = event.target.closest("[data-href]");
    if (!row) return;
    event.preventDefault();
    window.location.href = row.dataset.href;
  });

  function setInitialsFromUser() {
    let user = null;
    try {
      user = JSON.parse(localStorage.getItem("user") || "null");
    } catch {
      user = null;
    }

    const name = user?.name || "Д";
    const initials = name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase();

    const node = document.getElementById("doctorInitials");
    if (node) node.textContent = initials || "Д";
  }

  function patientRow(patient) {
    return `
      <article class="table-row patient-row" data-href="/patient-details.html?id=${encodeURIComponent(patient.id)}">
        <div class="patient-main">
          <b>${escapeHtml(patient.name || "Пациент")}</b>
          <span>ID: ${escapeHtml(patient.id)}</span>
        </div>
        <div class="patient-value">${escapeHtml(patient.email || "—")}</div>
        <div class="patient-value">${Number(patient.visits || 0)}</div>
        <div class="patient-value">${dateRu(patient.last_visit)}</div>
        <div class="patient-actions">
          <a class="btn btn-secondary" href="/patient-details.html?id=${encodeURIComponent(patient.id)}">
            <i data-lucide="clipboard-list"></i>
            Открыть
          </a>
        </div>
      </article>
    `;
  }

  async function loadPatients() {
    try {
      patientsTable.innerHTML = '<div class="skeleton skeleton-card"></div>';
      const patients = await api("/doctor/patients");
      if (!patients) return;

      patientsTable.innerHTML = patients.length
        ? patients.map(patientRow).join("")
        : '<div class="empty-state"><i data-lucide="user-x"></i><h3>Нет пациентов</h3><p>Здесь появятся пациенты после записи к врачу.</p></div>';

      if (window.lucide) window.lucide.createIcons();
    } catch (error) {
      console.error("DOCTOR PATIENTS ERROR:", error);
      patientsTable.innerHTML = `<div class="error-state">${escapeHtml(error.message)}</div>`;
      showToast("Не удалось загрузить пациентов", "error");
    }
  }

  setInitialsFromUser();
  loadPatients();
});
