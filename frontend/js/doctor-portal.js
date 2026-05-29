(function () {
  document.addEventListener("DOMContentLoaded", () => {
    if (!window.requireRole?.("doctor")) return;

    const page = document.body.dataset.page;

    const statusLabels = {
      active: "Активна",
      completed: "Завершена",
      cancelled: "Отменена",
      inactive: "Неактивен"
    };
    let appointmentCache = [];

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

    async function api(url, options = {}) {
      const res = await window.AuthGuard.authFetch(url, options);
      if (!res) return null;

      if (!res.ok) {
        const data = await res.json().catch(() => null);
        const error = new Error(data?.error || `API error ${res.status}`);
        error.status = res.status;
        throw error;
      }

      return res.json();
    }

    function empty(text) {
      return `<div class="portal-empty">${escapeHtml(text)}</div>`;
    }

    function appointmentHtml(item, withAction = false) {
      const status = item.status || "active";
      return `
        <div class="portal-row">
          <b>${dateRu(item.date)}</b>
          <span>${escapeHtml(item.time || "—")}</span>
          <div><b>${escapeHtml(item.patient_name || "Пациент")}</b><span>${escapeHtml(item.patient_email || "")}</span></div>
          <div><b>${escapeHtml(item.service_name || "Услуга")}</b><span>${escapeHtml(item.comment || "Без комментария")}</span></div>
          <span class="portal-status ${status}">${statusLabels[status] || status}</span>
          ${withAction && status !== "completed"
            ? `<button class="btn btn-primary complete-appointment" data-id="${item.id}" type="button">Завершить</button>`
            : `<span></span>`}
        </div>
      `;
    }

    async function loadDashboard() {
      const data = await api("/doctor/dashboard");
      if (!data) return;

      document.getElementById("todayCount").textContent = data.todayCount || 0;
      document.getElementById("patientsCount").textContent = data.patientsCount || 0;
      document.getElementById("doctorStatus").textContent = statusLabels[data.doctor?.status] || "Активен";
      document.getElementById("nextTime").textContent = data.nextAppointment?.time || "—";

      const todayList = document.getElementById("todayAppointments");
      todayList.innerHTML = data.todayAppointments?.length
        ? data.todayAppointments.map((item) => appointmentHtml(item)).join("")
        : empty("На сегодня записей нет");

      const next = document.getElementById("nextAppointment");
      next.innerHTML = data.nextAppointment
        ? appointmentHtml(data.nextAppointment)
        : empty("Ближайших активных записей нет");

      if (window.lucide) lucide.createIcons();
    }

    async function loadAppointments() {
      const appointments = await api("/doctor/appointments");
      appointmentCache = Array.isArray(appointments) ? appointments : [];
      const container = document.getElementById("doctorAppointments");
      if (!container) return;

      container.innerHTML = appointmentCache.length
        ? appointmentCache.map((item) => appointmentHtml(item, true)).join("")
        : empty("Записей пока нет");

      container.querySelectorAll(".complete-appointment").forEach((button) => {
        button.addEventListener("click", async () => {
          const confirmed = await window.MedUI?.showConfirmModal?.({
            title: "Завершить приём?",
            description: "Запись получит статус «Завершена».",
            warning: "После завершения запись нельзя будет отменить из этого списка.",
            confirmText: "Завершить",
            cancelText: "Отмена",
            type: "warning"
          });
          if (!confirmed) return;
          window.MedUI?.setButtonLoading?.(button, true, "Завершаю...");
          try {
            const completeUrl = `/doctor/appointments/${button.dataset.id}/complete`;
            try {
              await api(completeUrl, {
                method: "PATCH",
                body: JSON.stringify({ comment: "" })
              });
            } catch (error) {
              const appointment = appointmentCache.find((item) => String(item.id) === String(button.dataset.id));
              if (error.status !== 400 || !/медицинск/i.test(error.message || "") || !appointment?.patient_id) {
                throw error;
              }

              const saved = await window.MedicalCardUI?.openRecordModal?.({
                patientId: appointment.patient_id,
                appointmentId: appointment.id,
                appointments: [{
                  appointment_id: appointment.id,
                  date: appointment.date,
                  time: appointment.time,
                  service_name: appointment.service_name
                }]
              });
              if (!saved) {
                window.MedUI?.setButtonLoading?.(button, false);
                return;
              }
              await api(completeUrl, {
                method: "PATCH",
                body: JSON.stringify({ comment: "" })
              });
            }
            window.MedUI?.showToast?.("Приём завершён", "success");
            loadAppointments();
          } catch (error) {
            window.MedUI?.showToast?.(error.message || "Не удалось завершить приём", "error");
            window.MedUI?.setButtonLoading?.(button, false);
          }
        });
      });

      if (window.lucide) lucide.createIcons();
    }

    async function loadPatients() {
      const patients = await api("/doctor/patients");
      const container = document.getElementById("doctorPatients");
      if (!container) return;

      container.innerHTML = patients?.length
        ? patients.map((patient) => `
          <div class="portal-row doctor-patients">
            <b>${escapeHtml(patient.name || "Пациент")}</b>
            <span>${escapeHtml(patient.email || "—")}</span>
            <span>${Number(patient.visits || 0)} посещ.</span>
            <span>${dateRu(patient.last_appointment)}</span>
          </div>
        `).join("")
        : empty("Пациентов пока нет");
    }

    async function loadProfile() {
      const profile = await api("/doctor/profile");
      if (!profile) return;

      document.getElementById("doctorName").value = profile.name || profile.user_name || "";
      document.getElementById("doctorEmail").value = profile.email || profile.user_email || "";
      document.getElementById("doctorSpecialization").value = profile.specialization || "";
      document.getElementById("doctorExperience").value = profile.experience || 0;
      document.getElementById("doctorProfileStatus").value = profile.status || "active";

      const form = document.getElementById("doctorProfileForm");
      form.addEventListener("submit", async (event) => {
        event.preventDefault();

        const submit = form.querySelector('button[type="submit"]');
        window.MedUI?.setButtonLoading?.(submit, true, "Сохранение...");

        try {
          await api("/doctor/profile", {
            method: "PUT",
            body: JSON.stringify({
              name: document.getElementById("doctorName").value.trim(),
              specialization: document.getElementById("doctorSpecialization").value.trim(),
              experience: Number(document.getElementById("doctorExperience").value) || 0,
              status: document.getElementById("doctorProfileStatus").value
            })
          });

          window.MedUI?.showToast?.("Профиль обновлён", "success");
        } catch (error) {
          window.MedUI?.showToast?.(error.message || "Не удалось обновить профиль", "error");
        } finally {
          window.MedUI?.setButtonLoading?.(submit, false);
        }
      });
    }

    if (page === "doctor-dashboard") loadDashboard();
    if (page === "doctor-appointments") loadAppointments();
    if (page === "doctor-patients") loadPatients();
    if (page === "doctor-profile") loadProfile();
  });
})();
