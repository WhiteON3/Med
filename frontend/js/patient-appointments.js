(function () {
  "use strict";

  const statusLabels = {
    active: "Активна",
    completed: "Завершена",
    cancelled: "Отменена"
  };

  let appointments = [];
  let services = [];
  let doctors = [];
  let detailsAppointment = null;
  let sortState = { key: "date", direction: "asc" };

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.requirePatient?.()) return;

    setupShell();
    bindNavigation();
    bindBooking();
    bindDetails();
    applyInitialFilters();
    const debouncedSearch = window.MedData?.debounce?.(loadAppointments, 400) || loadAppointments;
    document.getElementById("patientAppointmentSearch")?.addEventListener("input", debouncedSearch);
    document.getElementById("patientAppointmentStatusFilter")?.addEventListener("change", loadAppointments);
    document.getElementById("patientAppointmentDatePreset")?.addEventListener("change", onDatePresetChange);
    document.getElementById("patientAppointmentDateFrom")?.addEventListener("change", loadAppointments);
    document.getElementById("patientAppointmentDateTo")?.addEventListener("change", loadAppointments);
    document.getElementById("applyPatientAppointmentFilters")?.addEventListener("click", loadAppointments);
    document.getElementById("resetPatientAppointmentFilters")?.addEventListener("click", resetFilters);
    document.getElementById("patientAppointmentFilterChips")?.addEventListener("click", onFilterChipClick);
    document.getElementById("patientAppointmentSort")?.addEventListener("change", (event) => {
      const [key, direction] = String(event.target.value || "date:asc").split(":");
      sortState = { key, direction };
      renderAppointments();
    });
    loadAppointments();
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

  function bindBooking() {
    const modal = document.getElementById("bookingModal");
    const form = document.getElementById("bookingForm");
    const openBtn = document.getElementById("openBookingBtn");
    const closeBtn = document.getElementById("closeBookingBtn");
    const cancelBtn = document.getElementById("cancelBookingBtn");

    openBtn?.addEventListener("click", openBooking);
    closeBtn?.addEventListener("click", closeBooking);
    cancelBtn?.addEventListener("click", closeBooking);

    document.addEventListener("click", (event) => {
      if (event.target.closest("[data-open-booking]")) openBooking();
    });

    modal?.addEventListener("click", (event) => {
      if (event.target === modal) closeBooking();
    });

    form?.addEventListener("submit", submitBooking);

    const serviceSelect = document.getElementById("serviceSelect");
    if (serviceSelect && serviceSelect.dataset.bound !== "true") {
      serviceSelect.dataset.bound = "true";
      serviceSelect.addEventListener("change", async () => {
        document.getElementById("appointmentDate").value = "";
        updateServiceInfo();
        resetSlotSelect();
        await loadDoctorsForService(serviceSelect.value);
      });
    }

    document.getElementById("doctorSelect")?.addEventListener("change", () => {
      document.getElementById("appointmentDate").value = "";
      resetSlotSelect("Выберите дату");
    });
    document.getElementById("appointmentDate")?.addEventListener("change", loadAvailableSlots);
  }

  function bindDetails() {
    const modal = document.getElementById("appointmentDetailsModal");
    document.getElementById("closeAppointmentDetailsBtn")?.addEventListener("click", closeDetails);
    modal?.addEventListener("click", (event) => {
      if (event.target === modal) closeDetails();
    });

    document.getElementById("appointmentsContent")?.addEventListener("click", (event) => {
      const row = event.target.closest("[data-appointment-id]");
      if (!row) return;
      window.location.href = `/appointment-details.html?id=${encodeURIComponent(row.dataset.appointmentId)}`;
    });

    document.getElementById("appointmentDetailsActions")?.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-cancel-appointment]");
      if (!button || !detailsAppointment) return;

      const confirmed = await window.MedUI?.showConfirmModal?.({
        title: "Отменить запись?",
        description: "Запись будет отменена.",
        warning: "Запись будет отменена и исчезнет из будущих приёмов.",
        confirmText: "Отменить запись",
        cancelText: "Не отменять",
        details: [
          { label: "Пациент", value: document.getElementById("userName")?.textContent || "Пациент" },
          { label: "Врач", value: detailsAppointment.doctor_name || "—" },
          { label: "Дата", value: formatDate(detailsAppointment.date) },
          { label: "Время", value: formatTime(detailsAppointment.time) },
          { label: "Услуга", value: detailsAppointment.service_name || "—" }
        ]
      });

      if (!confirmed) return;

      window.MedUI?.setButtonLoading?.(button, true, "Отменяю...");

      try {
        await patientFetch(`/patient/appointments/${detailsAppointment.id}/cancel`, {
          method: "PUT"
        });
        closeDetails();
        showToast("Запись отменена", "success");
        await loadAppointments();
      } catch (err) {
        console.error("PATIENT CANCEL APPOINTMENT ERROR:", err);
        window.MedUI?.setButtonLoading?.(button, false);
        showToast(err.message || "Не удалось отменить запись", "error");
      }
    });
  }

  async function loadAppointments() {
    const loading = document.getElementById("appointmentsLoading");
    const error = document.getElementById("appointmentsError");
    const content = document.getElementById("appointmentsContent");

    loading.hidden = false;
    error.hidden = true;
    content.hidden = true;

    try {
      const params = appointmentFilterParams();
      syncFiltersToUrl(params);
      renderFilterChips();
      appointments = await patientFetch(`/patient/appointments${params.toString() ? `?${params.toString()}` : ""}`) || [];
      renderAppointments();
      loading.hidden = true;
      content.hidden = false;
    } catch (err) {
      console.error("PATIENT APPOINTMENTS LOAD ERROR:", err);
      showError(error, "Не удалось загрузить записи пациента");
      loading.hidden = true;
    } finally {
      if (window.lucide) window.lucide.createIcons();
    }
  }

  function renderAppointments() {
    const futureContainer = document.getElementById("futureAppointments");
    const pastContainer = document.getElementById("pastAppointments");
    const now = new Date();
    const statusFilter = document.getElementById("patientAppointmentStatusFilter")?.value || "all";
    const query = window.MedData?.normalizeText?.(document.getElementById("patientAppointmentSearch")?.value || "") || "";
    const range = window.MedData?.rangeForPreset?.(
      document.getElementById("patientAppointmentDatePreset")?.value || "all",
      document.getElementById("patientAppointmentDateFrom")?.value,
      document.getElementById("patientAppointmentDateTo")?.value
    ) || { from: "", to: "" };
    const future = [];
    const past = [];

    const filtered = appointments
      .filter((appointment) => {
        if (!query) return true;
        const searchable = window.MedData?.normalizeText?.([
          appointment.id,
          appointment.doctor_name,
          appointment.specialization,
          appointment.service_name,
          appointment.comment
        ].join(" ")) || "";
        return searchable.includes(query);
      })
      .filter((appointment) => statusFilter === "all" || appointment.status === statusFilter)
      .filter((appointment) => !range.from && !range.to ? true : window.MedData?.isInDateRange?.(appointment.date, range));

    (window.MedData?.sortItems?.(filtered, sortState, {
      date: (appointment) => `${appointment.date || ""} ${appointment.time || ""}`,
      doctor: (appointment) => appointment.doctor_name || "",
      patient: () => document.getElementById("userName")?.textContent || "",
      status: (appointment) => appointment.status || "",
      service: (appointment) => appointment.service_name || ""
    }) || filtered)
      .forEach((appointment) => {
      const date = appointmentDateTime(appointment);
      const isFuture = date >= now && !["completed", "cancelled"].includes(appointment.status);
      (isFuture ? future : past).push(appointment);
    });

    futureContainer.innerHTML = future.length
      ? future.map(appointmentHtml).join("")
      : emptyHtml("У вас пока нет записей", "Выберите услугу и создайте новую запись.", true);

    pastContainer.innerHTML = past.length
      ? past.map(appointmentHtml).join("")
      : emptyHtml("Прошедших записей пока нет", "После завершённых визитов они появятся здесь.", false);
  }

  function onDatePresetChange(event) {
    const custom = document.querySelector("[data-date-custom]");
    if (custom) custom.hidden = event.target.value !== "custom";
    loadAppointments();
  }

  function appointmentFilterParams() {
    const params = new URLSearchParams({ limit: "300" });
    const search = document.getElementById("patientAppointmentSearch")?.value.trim();
    const status = document.getElementById("patientAppointmentStatusFilter")?.value || "all";
    const range = window.MedData?.rangeForPreset?.(
      document.getElementById("patientAppointmentDatePreset")?.value || "all",
      document.getElementById("patientAppointmentDateFrom")?.value,
      document.getElementById("patientAppointmentDateTo")?.value
    ) || { from: "", to: "" };
    if (search) params.set("search", search);
    if (status !== "all") params.set("status", status);
    if (range.from) params.set("date_from", range.from);
    if (range.to) params.set("date_to", range.to);
    return params;
  }

  function syncFiltersToUrl(params) {
    const next = new URLSearchParams(params);
    next.delete("limit");
    const query = next.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }

  function renderFilterChips() {
    const host = document.getElementById("patientAppointmentFilterChips");
    if (!host) return;
    const chips = [];
    const search = document.getElementById("patientAppointmentSearch")?.value.trim();
    const preset = document.getElementById("patientAppointmentDatePreset");
    const status = document.getElementById("patientAppointmentStatusFilter");
    const statusMap = { active: "Активные", completed: "Завершённые", cancelled: "Отменённые" };
    if (search) chips.push(["search", `Поиск: ${search}`]);
    if (preset?.value && preset.value !== "all") chips.push(["date", preset.selectedOptions[0]?.textContent || "Период"]);
    if (status?.value && status.value !== "all") chips.push(["status", statusMap[status.value] || status.value]);
    host.innerHTML = chips.map(([key, label]) => `
      <span class="filter-chip">${escapeHtml(label)}<button type="button" data-remove-filter="${key}" aria-label="Удалить фильтр">×</button></span>
    `).join("");
  }

  function resetFilters() {
    const search = document.getElementById("patientAppointmentSearch");
    const preset = document.getElementById("patientAppointmentDatePreset");
    if (search) search.value = "";
    if (preset) preset.value = "all";
    document.querySelector("[data-date-custom]")?.setAttribute("hidden", "");
    const from = document.getElementById("patientAppointmentDateFrom");
    const to = document.getElementById("patientAppointmentDateTo");
    if (from) from.value = "";
    if (to) to.value = "";
    const status = document.getElementById("patientAppointmentStatusFilter");
    if (status) status.value = "all";
    loadAppointments();
  }

  function onFilterChipClick(event) {
    const button = event.target.closest("[data-remove-filter]");
    if (!button) return;
    if (button.dataset.removeFilter === "search") {
      const search = document.getElementById("patientAppointmentSearch");
      if (search) search.value = "";
    }
    if (button.dataset.removeFilter === "date") {
      const preset = document.getElementById("patientAppointmentDatePreset");
      if (preset) preset.value = "all";
      document.querySelector("[data-date-custom]")?.setAttribute("hidden", "");
      const from = document.getElementById("patientAppointmentDateFrom");
      const to = document.getElementById("patientAppointmentDateTo");
      if (from) from.value = "";
      if (to) to.value = "";
    }
    if (button.dataset.removeFilter === "status") {
      const status = document.getElementById("patientAppointmentStatusFilter");
      if (status) status.value = "all";
    }
    loadAppointments();
  }

  function applyInitialFilters() {
    const params = new URLSearchParams(window.location.search);
    const search = document.getElementById("patientAppointmentSearch");
    if (search) search.value = params.get("search") || "";
    const status = document.getElementById("patientAppointmentStatusFilter");
    if (status && params.get("status")) status.value = params.get("status");
    if (params.get("date_from") || params.get("date_to")) {
      const preset = document.getElementById("patientAppointmentDatePreset");
      if (preset) preset.value = "custom";
      const custom = document.querySelector("[data-date-custom]");
      if (custom) custom.hidden = false;
      const from = document.getElementById("patientAppointmentDateFrom");
      const to = document.getElementById("patientAppointmentDateTo");
      if (from) from.value = params.get("date_from") || "";
      if (to) to.value = params.get("date_to") || "";
    }
  }

  function appointmentHtml(appointment) {
    const status = appointment.status || "active";
    return `
      <div class="data-row appointment-row interactive" data-appointment-id="${escapeHtml(appointment.id)}">
        <div class="appointment-date">
          <strong>${escapeHtml(formatDate(appointment.date))}</strong>
          <span>${escapeHtml(dayName(appointment.date))}</span>
        </div>
        <div class="appointment-time">${escapeHtml(formatTime(appointment.time))}</div>
        <div>
          <b>${escapeHtml(appointment.doctor_name || "Врач")}</b>
          <span>${escapeHtml(appointment.specialization || "Специалист")}</span>
        </div>
        <div>
          <b>${escapeHtml(appointment.service_name || "Услуга")}</b>
          <span>${escapeHtml(appointment.comment || "Без комментария")}</span>
        </div>
        <span class="status-badge ${statusClass(status)}">${escapeHtml(statusLabels[status] || status)}</span>
      </div>
    `;
  }

  async function openBooking() {
    const modal = document.getElementById("bookingModal");
    const message = document.getElementById("bookingMessage");
    const dateInput = document.getElementById("appointmentDate");

    message.textContent = "Загрузка услуг...";
    dateInput.min = todayInput();
    dateInput.value = "";
    modal.hidden = false;

    try {
      if (!services.length) {
        services = await patientFetch("/patient/services");
      }

      populateSelect(
        document.getElementById("serviceSelect"),
        services || [],
        "Выберите услугу",
        (service) => `${service.name} · ${money(service.price, service.currency)} · ${service.duration || 0} мин.`
      );
      resetDoctorSelect();
      resetSlotSelect();
      updateServiceInfo();
      message.textContent = "";
      setBookingSubmitEnabled();
    } catch (err) {
      console.error("PATIENT BOOKING OPTIONS ERROR:", err);
      message.textContent = "Не удалось загрузить услуги";
    } finally {
      if (window.lucide) window.lucide.createIcons();
    }
  }

  function closeBooking() {
    document.getElementById("bookingModal").hidden = true;
    document.getElementById("bookingMessage").textContent = "";
    resetDoctorSelect();
    resetSlotSelect();
    setBookingSubmitEnabled();
  }

  async function submitBooking(event) {
    event.preventDefault();

    const form = event.currentTarget;
    const message = document.getElementById("bookingMessage");
    const submitButton = form.querySelector("button[type='submit']");
    const payload = {
      service_id: Number(document.getElementById("serviceSelect").value),
      doctor_id: Number(document.getElementById("doctorSelect").value),
      date: document.getElementById("appointmentDate").value,
      time: document.getElementById("appointmentTime").value,
      comment: document.getElementById("appointmentComment").value.trim()
    };

    message.textContent = "";
    window.MedUI?.clearFormErrors?.(form);

    const errors = [];
    if (!payload.service_id) errors.push([document.getElementById("serviceSelect"), "Выберите услугу"]);
    if (!payload.doctor_id) errors.push([document.getElementById("doctorSelect"), "Выберите врача"]);
    if (!payload.date) errors.push([document.getElementById("appointmentDate"), "Выберите дату"]);
    if (payload.date && payload.date < todayInput()) errors.push([document.getElementById("appointmentDate"), "Дата не может быть в прошлом"]);
    if (!payload.time) errors.push([document.getElementById("appointmentTime"), "Выберите время"]);

    if (errors.length) {
      errors.forEach(([field, text]) => window.MedUI?.showFieldError?.(field, text));
      showToast("Проверьте поля формы", "warning");
      return;
    }

    window.MedUI?.setButtonLoading?.(submitButton, true, "Сохранение...");

    try {
      await patientFetch("/patient/appointments", {
        method: "POST",
        body: JSON.stringify(payload)
      });

      form.reset();
      closeBooking();
      showToast("Запись создана", "success");
      await loadAppointments();
    } catch (err) {
      console.error("PATIENT BOOKING CREATE ERROR:", err);
      message.textContent = err.message || "Не удалось создать запись";
      showToast(err.message || "Не удалось создать запись", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(submitButton, false);
    }
  }

  function openDetails(appointment) {
    detailsAppointment = appointment;
    document.getElementById("appointmentDetails").innerHTML = [
      detailLine("Дата", formatDate(appointment.date)),
      detailLine("Время", formatTime(appointment.time)),
      detailLine("Врач", appointment.doctor_name || "Врач"),
      detailLine("Специализация", appointment.specialization || "—"),
      detailLine("Услуга", appointment.service_name || "Услуга"),
      detailLine("Статус", statusLabels[appointment.status] || appointment.status || "Активна"),
      detailLine("Комментарий", appointment.comment || "Без комментария")
    ].join("");

    const canCancel = (appointment.status || "active") === "active" && appointmentDateTime(appointment) >= new Date();
    document.getElementById("appointmentDetailsActions").innerHTML = canCancel
      ? `<button class="btn btn-secondary" type="button" data-cancel-appointment>Отменить запись</button>`
      : "";
    document.getElementById("appointmentDetailsModal").hidden = false;
  }

  function closeDetails() {
    detailsAppointment = null;
    document.getElementById("appointmentDetailsModal").hidden = true;
  }

  function resetDoctorSelect(text = "Сначала выберите услугу") {
    const doctorSelect = document.getElementById("doctorSelect");
    const doctorInfo = document.getElementById("doctorInfo");
    doctors = [];
    doctorSelect.innerHTML = '<option value="">Выберите врача</option>';
    doctorSelect.disabled = true;
    doctorInfo.textContent = text;
  }

  async function loadDoctorsForService(serviceId) {
    const doctorSelect = document.getElementById("doctorSelect");
    const doctorInfo = document.getElementById("doctorInfo");

    if (!serviceId) {
      resetDoctorSelect();
      return;
    }

    doctorSelect.disabled = true;
    doctorSelect.innerHTML = '<option value="">Загрузка врачей...</option>';
    doctorInfo.textContent = "Загружаю подходящих врачей";

    try {
      doctors = await patientFetch(`/services/${serviceId}/doctors`) || [];
      populateSelect(
        doctorSelect,
        doctors,
        "Выберите врача",
        (doctor) => `${doctor.name} · ${doctor.specialization || "Специалист"}`
      );
      doctorSelect.disabled = doctors.length === 0;
      doctorInfo.textContent = doctors.length
        ? `Доступно врачей: ${doctors.length}`
        : "Нет доступных врачей для этой услуги";
      resetSlotSelect();
    } catch (err) {
      console.error("PATIENT SERVICE DOCTORS ERROR:", err);
      resetDoctorSelect(err.message || "Не удалось загрузить врачей");
      resetSlotSelect();
    }
  }

  async function loadAvailableSlots() {
    const serviceId = document.getElementById("serviceSelect").value;
    const doctorId = document.getElementById("doctorSelect").value;
    const date = document.getElementById("appointmentDate").value;
    const message = document.getElementById("bookingMessage");

    if (!serviceId || !doctorId || !date) {
      resetSlotSelect();
      return;
    }

    resetSlotSelect("Загружаю свободное время...");
    message.textContent = "";

    try {
      const params = new URLSearchParams({ date, service_id: serviceId });
      const slots = await patientFetch(`/doctors/${encodeURIComponent(doctorId)}/available-slots?${params.toString()}`);

      if (!Array.isArray(slots) || !slots.length) {
        resetSlotSelect("На выбранную дату свободного времени нет");
        message.textContent = "На выбранную дату свободного времени нет";
        return;
      }

      renderSlotButtons(slots);
    } catch (err) {
      console.error("PATIENT AVAILABLE SLOTS ERROR:", err);
      resetSlotSelect("Не удалось загрузить свободное время");
      message.textContent = err.message || "Не удалось загрузить свободное время";
    }
  }

  function resetSlotSelect(text = "Сначала выберите врача и дату") {
    const timeInput = document.getElementById("appointmentTime");
    const slotsContainer = document.getElementById("appointmentSlots");
    if (timeInput) timeInput.value = "";
    if (slotsContainer) {
      slotsContainer.innerHTML = `<span class="slot-empty">${escapeHtml(text)}</span>`;
    }
    setBookingSubmitEnabled();
  }

  function renderSlotButtons(slots, selected = "") {
    const timeInput = document.getElementById("appointmentTime");
    const slotsContainer = document.getElementById("appointmentSlots");
    if (!timeInput || !slotsContainer) return;

    timeInput.value = selected && slots.includes(selected) ? selected : "";
    slotsContainer.innerHTML = slots.map((slot) => `
      <button class="slot-button${slot === timeInput.value ? " is-selected" : ""}" type="button" data-slot="${escapeHtml(slot)}">
        ${escapeHtml(slot)}
      </button>
    `).join("");

    slotsContainer.querySelectorAll("[data-slot]").forEach((button) => {
      button.addEventListener("click", () => {
        timeInput.value = button.dataset.slot || "";
        slotsContainer.querySelectorAll(".slot-button").forEach((node) => {
          node.classList.toggle("is-selected", node === button);
        });
        setBookingSubmitEnabled();
      });
    });

    setBookingSubmitEnabled();
  }

  function setBookingSubmitEnabled() {
    const button = document.getElementById("bookingSubmitBtn");
    const timeInput = document.getElementById("appointmentTime");
    if (button) button.disabled = !timeInput?.value;
  }

  function updateServiceInfo() {
    const serviceSelect = document.getElementById("serviceSelect");
    const serviceInfo = document.getElementById("serviceInfo");
    const service = services.find((item) => String(item.id) === String(serviceSelect.value));
    serviceInfo.textContent = service
      ? `${money(service.price, service.currency)} · ${Number(service.duration || 0)} мин.`
      : "";
  }

  function populateSelect(select, items, placeholder, labelFactory) {
    select.innerHTML = "";
    const placeholderOption = document.createElement("option");
    placeholderOption.value = "";
    placeholderOption.textContent = placeholder;
    placeholderOption.disabled = true;
    placeholderOption.selected = true;
    select.appendChild(placeholderOption);

    items.forEach((item) => {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = labelFactory(item);
      select.appendChild(option);
    });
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

  function detailLine(label, value) {
    return `<div class="detail-line"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`;
  }

  function emptyHtml(title, text, withButton) {
    return `
      <div class="empty-state">
        <i data-lucide="calendar-x"></i>
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(text)}</p>
        ${withButton ? '<button class="btn btn-primary" type="button" data-open-booking>Записаться на приём</button>' : ""}
      </div>
    `;
  }

  function showError(container, message) {
    container.className = "error-state";
    container.innerHTML = `<h3>${escapeHtml(message)}</h3><p>Попробуйте обновить страницу.</p>`;
    container.hidden = false;
  }

  function showToast(message, type = "info") {
    window.MedUI?.showToast?.(message, type);
  }

  function appointmentDateTime(appointment) {
    const date = appointment.date ? String(appointment.date).slice(0, 10) : todayInput();
    const time = appointment.time ? String(appointment.time).slice(0, 5) : "00:00";
    const result = new Date(`${date}T${time}`);
    return Number.isNaN(result.getTime()) ? new Date(0) : result;
  }

  function todayInput() {
    const date = new Date();
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 10);
  }

  function dayName(value) {
    if (!value) return "—";
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleDateString("ru-RU", { weekday: "long" });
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

  function money(value, currency = "RUB") {
    return Number(value || 0).toLocaleString("ru-RU", {
      style: "currency",
      currency: currency || "RUB",
      maximumFractionDigits: currency === "RUB" ? 0 : 2
    });
  }

  function statusClass(status) {
    return `status-${["active", "completed", "cancelled"].includes(status) ? status : "active"}`;
  }

  function initials(name) {
    const parts = String(name || "Пациент").trim().split(/\s+/).filter(Boolean);
    return parts.slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "П";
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
