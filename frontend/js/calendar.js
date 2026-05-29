document.addEventListener("DOMContentLoaded", async () => {
  if (!window.requireRole?.("admin")) return;

  const calendarEl = document.getElementById("calendar");
  const monthTitle = document.getElementById("monthTitle");
  const prevBtn = document.getElementById("prevMonth");
  const nextBtn = document.getElementById("nextMonth");
  const searchInput = document.getElementById("appointmentSearch");
  const statusFilter = document.getElementById("appointmentStatusFilter");
  const datePreset = document.getElementById("appointmentDatePreset");
  const dateFrom = document.getElementById("appointmentDateFrom");
  const dateTo = document.getElementById("appointmentDateTo");
  const dateCustom = document.querySelector("[data-date-custom]");
  const doctorFilter = document.getElementById("appointmentDoctorFilter");
  const patientFilter = document.getElementById("appointmentPatientFilter");
  const serviceFilter = document.getElementById("appointmentServiceFilter");
  const paymentStatusFilter = document.getElementById("appointmentPaymentStatusFilter");
  const applyFiltersBtn = document.getElementById("applyAppointmentFilters");
  const resetFiltersBtn = document.getElementById("resetAppointmentFilters");
  const filterChips = document.getElementById("appointmentFilterChips");
  const sortSelect = document.getElementById("appointmentSort");
  const modal = document.getElementById("appointmentModal");
  const form = document.getElementById("appointmentForm");
  const closeModalBtn = document.getElementById("closeAppointmentModal");
  const modalTitle = document.getElementById("appointmentModalTitle");
  const dateInput = document.getElementById("appointmentDate");
  const dateLabel = document.getElementById("appointmentDateLabel");
  const patientSelect = document.getElementById("appointmentPatient");
  const doctorSelect = document.getElementById("appointmentDoctor");
  const serviceSelect = document.getElementById("appointmentService");
  const timeInput = document.getElementById("appointmentTime");
  const slotsContainer = document.getElementById("appointmentSlots");
  const serviceMeta = document.getElementById("appointmentServiceMeta");
  const doctorHint = document.getElementById("appointmentDoctorHint");
  const statusSelect = document.getElementById("appointmentStatus");
  const message = document.getElementById("appointmentMessage");
  const cancelAppointmentBtn = document.getElementById("cancelAppointmentBtn");
  const completeAppointmentBtn = document.getElementById("completeAppointmentBtn");
  const appointmentSubmitBtn = document.getElementById("appointmentSubmitBtn");

  if (!calendarEl || !monthTitle) return;

  const statusLabels = {
    active: "Активна",
    completed: "Завершена",
    cancelled: "Отменена"
  };

  let currentDate = new Date();
  let appointments = [];
  let patients = [];
  let doctors = [];
  let services = [];
  let editingAppointment = null;
  let sortState = { key: "date", direction: "asc" };

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  async function api(url, options = {}) {
    const res = await window.AuthGuard.authFetch(url, options);
    if (!res) throw new Error("Нет доступа");

    const contentType = res.headers.get("content-type") || "";
    const payload = contentType.includes("application/json")
      ? await res.json()
      : await res.text();

    if (!res.ok) {
      throw new Error(payload?.error || "Ошибка запроса");
    }

    return payload;
  }

  function formatDate(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function toDateString(year, month, day) {
    return formatDate(new Date(year, month, day));
  }

  function displayDate(value) {
    if (!value) return "";
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric"
    });
  }

  function todayInput() {
    const date = new Date();
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 10);
  }

  function money(value, currency = "RUB") {
    return Number(value || 0).toLocaleString("ru-RU", {
      style: "currency",
      currency: currency || "RUB",
      maximumFractionDigits: currency === "RUB" ? 0 : 2
    });
  }

  function showToast(text, type = "info") {
    window.MedUI?.showToast?.(text, type);
  }

  function groupAppointments() {
    const selectedStatus = statusFilter?.value || "all";
    const selectedDoctor = doctorFilter?.value || "all";
    const selectedPatient = patientFilter?.value || "all";
    const selectedService = serviceFilter?.value || "all";
    const selectedPayment = paymentStatusFilter?.value || "all";
    const query = window.MedData?.normalizeText?.(searchInput?.value || "") || "";
    const range = window.MedData?.rangeForPreset?.(datePreset?.value || "all", dateFrom?.value, dateTo?.value) || { from: "", to: "" };

    const filtered = appointments
      .filter((appointment) => {
        if (!query) return true;
        const searchable = window.MedData?.normalizeText?.([
          appointment.id,
          appointment.patient_name,
          appointment.patient_email,
          appointment.doctor_name,
          appointment.doctor_specialization,
          appointment.service_name,
          appointment.comment
        ].join(" ")) || "";
        return searchable.includes(query);
      })
      .filter((appointment) => selectedStatus === "all" || appointment.status === selectedStatus)
      .filter((appointment) => selectedDoctor === "all" || String(appointment.doctor_id) === selectedDoctor)
      .filter((appointment) => selectedPatient === "all" || String(appointment.patient_id) === selectedPatient)
      .filter((appointment) => selectedService === "all" || String(appointment.service_id) === selectedService)
      .filter((appointment) => selectedPayment === "all" || String(appointment.payment_status || "pending") === selectedPayment)
      .filter((appointment) => !range.from && !range.to ? true : window.MedData?.isInDateRange?.(appointment.date, range))
      .sort((left, right) => String(left.time || "").localeCompare(String(right.time || "")));

    return (window.MedData?.sortItems?.(filtered, sortState, {
      date: (appointment) => `${appointment.date || ""} ${appointment.time || ""}`,
      status: (appointment) => appointment.status || "",
      doctor: (appointment) => appointment.doctor_name || "",
      patient: (appointment) => appointment.patient_name || "",
      service: (appointment) => appointment.service_name || ""
    }) || filtered)
      .reduce((acc, appointment) => {
        const date = String(appointment.date || "").slice(0, 10);
        if (!date) return acc;
        acc[date] = acc[date] || [];
        acc[date].push(appointment);
        return acc;
      }, {});
  }

  async function loadAppointments() {
    syncFiltersToUrl();
    renderFilterChips();
    const params = appointmentFilterParams();
    appointments = await api(`/appointments${params.toString() ? `?${params.toString()}` : ""}`);
    if (!Array.isArray(appointments)) appointments = [];
  }

  async function loadDictionaries() {
    const [patientsData, doctorsData, servicesData] = await Promise.all([
      api("/api/patients"),
      api("/api/doctors"),
      api("/services")
    ]);

    patients = Array.isArray(patientsData) ? patientsData : [];
    doctors = Array.isArray(doctorsData) ? doctorsData : [];
    services = Array.isArray(servicesData)
      ? servicesData.filter((service) => (service.status || "active") === "active")
      : [];
    fillPatientSelect();
    fillServiceSelect();
    fillDoctorFilter();
    fillPatientFilter();
    fillServiceFilter();
    resetDoctorSelect();
  }

  function fillDoctorFilter() {
    if (!doctorFilter) return;
    const current = new URLSearchParams(window.location.search).get("doctor_id") || doctorFilter.value || "all";
    doctorFilter.innerHTML = '<option value="all">Все врачи</option>';
    doctors
      .slice()
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ru"))
      .forEach((doctor) => {
        const option = document.createElement("option");
        option.value = doctor.id;
        option.textContent = doctor.name || "Врач";
        doctorFilter.appendChild(option);
      });
    doctorFilter.value = [...doctorFilter.options].some((option) => option.value === current) ? current : "all";
  }

  function fillPatientFilter() {
    if (!patientFilter) return;
    const current = new URLSearchParams(window.location.search).get("patient_id") || patientFilter.value || "all";
    patientFilter.innerHTML = '<option value="all">Все пациенты</option>';
    patients.forEach((patient) => {
      const id = patient.patient_id || patient.id;
      if (!id) return;
      const option = document.createElement("option");
      option.value = id;
      option.textContent = patient.name || patient.email || "Пациент";
      patientFilter.appendChild(option);
    });
    patientFilter.value = [...patientFilter.options].some((option) => option.value === current) ? current : "all";
  }

  function fillServiceFilter() {
    if (!serviceFilter) return;
    const current = new URLSearchParams(window.location.search).get("service_id") || serviceFilter.value || "all";
    serviceFilter.innerHTML = '<option value="all">Все услуги</option>';
    services.forEach((service) => {
      const option = document.createElement("option");
      option.value = service.id;
      option.textContent = service.name || "Услуга";
      serviceFilter.appendChild(option);
    });
    serviceFilter.value = [...serviceFilter.options].some((option) => option.value === current) ? current : "all";
  }

  function appointmentFilterParams() {
    const params = new URLSearchParams({ limit: "1000" });
    const range = window.MedData?.rangeForPreset?.(datePreset?.value || "all", dateFrom?.value, dateTo?.value) || { from: "", to: "" };
    if (searchInput?.value.trim()) params.set("search", searchInput.value.trim());
    if (range.from) params.set("date_from", range.from);
    if (range.to) params.set("date_to", range.to);
    if (doctorFilter?.value && doctorFilter.value !== "all") params.set("doctor_id", doctorFilter.value);
    if (patientFilter?.value && patientFilter.value !== "all") params.set("patient_id", patientFilter.value);
    if (serviceFilter?.value && serviceFilter.value !== "all") params.set("service_id", serviceFilter.value);
    if (statusFilter?.value && statusFilter.value !== "all") params.set("status", statusFilter.value);
    if (paymentStatusFilter?.value && paymentStatusFilter.value !== "all") params.set("payment_status", paymentStatusFilter.value);
    return params;
  }

  function syncFiltersToUrl() {
    const params = appointmentFilterParams();
    params.delete("limit");
    const query = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }

  function renderFilterChips() {
    if (!filterChips) return;
    const chips = [];
    const statusMap = { active: "Активные", completed: "Завершённые", cancelled: "Отменённые" };
    const paymentMap = { paid: "Оплачено", pending: "Ожидает оплаты", cancelled: "Отменено" };
    if (searchInput?.value.trim()) chips.push(["search", `Поиск: ${searchInput.value.trim()}`]);
    if (datePreset?.value && datePreset.value !== "all") chips.push(["date", datePreset.selectedOptions[0]?.textContent || "Период"]);
    if (doctorFilter?.value && doctorFilter.value !== "all") chips.push(["doctor", doctorFilter.selectedOptions[0]?.textContent || "Врач"]);
    if (patientFilter?.value && patientFilter.value !== "all") chips.push(["patient", patientFilter.selectedOptions[0]?.textContent || "Пациент"]);
    if (serviceFilter?.value && serviceFilter.value !== "all") chips.push(["service", serviceFilter.selectedOptions[0]?.textContent || "Услуга"]);
    if (statusFilter?.value && statusFilter.value !== "all") chips.push(["status", statusMap[statusFilter.value] || statusFilter.value]);
    if (paymentStatusFilter?.value && paymentStatusFilter.value !== "all") chips.push(["payment", paymentMap[paymentStatusFilter.value] || paymentStatusFilter.value]);
    filterChips.innerHTML = chips.map(([key, label]) => `
      <span class="filter-chip">${escapeHtml(label)}<button type="button" data-remove-filter="${key}" aria-label="Удалить фильтр">×</button></span>
    `).join("");
  }

  async function applyAppointmentFilters() {
    applyFiltersBtn?.setAttribute("disabled", "disabled");
    searchInput?.closest(".search")?.classList.add("is-searching");
    try {
      await loadAppointments();
      const range = window.MedData?.rangeForPreset?.(datePreset?.value || "all", dateFrom?.value, dateTo?.value);
      if (range?.from) currentDate = new Date(`${range.from}T00:00:00`);
      renderCalendar(currentDate);
    } finally {
      applyFiltersBtn?.removeAttribute("disabled");
      searchInput?.closest(".search")?.classList.remove("is-searching");
    }
  }

  function resetAppointmentFilters() {
    if (searchInput) searchInput.value = "";
    if (datePreset) datePreset.value = "all";
    if (dateCustom) dateCustom.hidden = true;
    if (dateFrom) dateFrom.value = "";
    if (dateTo) dateTo.value = "";
    if (doctorFilter) doctorFilter.value = "all";
    if (patientFilter) patientFilter.value = "all";
    if (serviceFilter) serviceFilter.value = "all";
    if (statusFilter) statusFilter.value = "all";
    if (paymentStatusFilter) paymentStatusFilter.value = "all";
    applyAppointmentFilters();
  }

  function applyInitialFilters() {
    const params = new URLSearchParams(window.location.search);
    if (searchInput) searchInput.value = params.get("search") || "";
    if (datePreset && (params.get("date_from") || params.get("date_to"))) {
      datePreset.value = "custom";
      if (dateCustom) dateCustom.hidden = false;
      if (dateFrom) dateFrom.value = params.get("date_from") || "";
      if (dateTo) dateTo.value = params.get("date_to") || "";
    }
    if (statusFilter && params.get("status")) statusFilter.value = params.get("status");
    if (paymentStatusFilter && params.get("payment_status")) paymentStatusFilter.value = params.get("payment_status");
  }

  function fillPatientSelect(selectedId = "") {
    patientSelect.innerHTML = `<option value="">Выберите пациента</option>`;
    patients.forEach((patient) => {
      const id = patient.patient_id || patient.id;
      const name = patient.name || patient.email || "Пациент";
      if (!id) return;
      patientSelect.innerHTML += `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`;
    });
    patientSelect.value = selectedId ? String(selectedId) : "";
  }

  function fillServiceSelect(selectedId = "") {
    serviceSelect.innerHTML = `<option value="">Выберите услугу</option>`;
    services.forEach((service) => {
      serviceSelect.innerHTML += `<option value="${escapeHtml(service.id)}">${escapeHtml(service.name || "Услуга")}</option>`;
    });
    serviceSelect.value = selectedId ? String(selectedId) : "";
    updateServiceMeta();
  }

  function resetDoctorSelect(text = "Сначала выберите услугу") {
    doctorSelect.innerHTML = `<option value="">Выберите врача</option>`;
    doctorSelect.disabled = true;
    doctorHint.textContent = text;
  }

  function resetSlotSelect(text = "Сначала выберите услугу, врача и дату") {
    if (timeInput) timeInput.value = "";
    if (slotsContainer) {
      slotsContainer.innerHTML = `<span class="slot-empty">${escapeHtml(text)}</span>`;
    }
    setAppointmentSubmitEnabled();
  }

  function renderSlotButtons(slots, selected = "") {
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
        setAppointmentSubmitEnabled();
      });
    });

    setAppointmentSubmitEnabled();
  }

  function setAppointmentSubmitEnabled() {
    if (appointmentSubmitBtn) appointmentSubmitBtn.disabled = !timeInput?.value;
  }

  function isDoctorSelectable(doctor) {
    return (doctor.status || "active") === "active" &&
      doctor.is_active !== false &&
      (doctor.availability_status || "active") === "active";
  }

  async function loadDoctorsForService(serviceId, selectedDoctorId = "") {
    if (!serviceId) {
      resetDoctorSelect();
      return;
    }

    doctorSelect.disabled = true;
    doctorSelect.innerHTML = `<option value="">Загрузка врачей...</option>`;
    doctorHint.textContent = "Загружаю подходящих врачей";

    try {
      let serviceDoctors = await api(`/services/${serviceId}/doctors?include=all`);
      serviceDoctors = Array.isArray(serviceDoctors) ? serviceDoctors : [];

      const hasSelected = serviceDoctors.some((doctor) => String(doctor.id) === String(selectedDoctorId));
      if (selectedDoctorId && !hasSelected) {
        const fallbackDoctor = doctors.find((doctor) => String(doctor.id) === String(selectedDoctorId));
        if (fallbackDoctor) {
          serviceDoctors.push({
            ...fallbackDoctor,
            availability_status: fallbackDoctor.availability_status || "inactive",
            availability_label: "Не привязан к услуге"
          });
        }
      }

      doctorSelect.innerHTML = `<option value="">Выберите врача</option>`;
      serviceDoctors.forEach((doctor) => {
        const option = document.createElement("option");
        const selectable = isDoctorSelectable(doctor);
        option.value = doctor.id;
        option.disabled = !selectable;
        option.textContent = `${doctor.name || "Врач"} · ${doctor.specialization || "Специалист"}${selectable ? "" : ` · ${doctor.availability_label || "недоступен"}`}`;
        doctorSelect.appendChild(option);
      });

      if (selectedDoctorId) {
        doctorSelect.value = String(selectedDoctorId);
      }

      const activeCount = serviceDoctors.filter(isDoctorSelectable).length;
      doctorSelect.disabled = serviceDoctors.length === 0;
      doctorHint.textContent = activeCount
        ? `Доступно врачей: ${activeCount}`
        : "Нет доступных врачей для этой услуги";
    } catch (error) {
      console.error("LOAD SERVICE DOCTORS ERROR:", error);
      resetDoctorSelect(error.message || "Не удалось загрузить врачей");
    }
  }

  function updateServiceMeta() {
    const service = services.find((item) => String(item.id) === String(serviceSelect.value));
    serviceMeta.textContent = service
      ? `${money(service.price, service.currency)}${service.duration ? ` · ${service.duration} мин.` : ""}`
      : "";
  }

  async function loadAvailableSlots() {
    if (!serviceSelect.value || !doctorSelect.value || !dateInput.value) {
      resetSlotSelect();
      return;
    }

    resetSlotSelect("Загружаю свободное время...");
    message.textContent = "";

    try {
      const params = new URLSearchParams({
        date: dateInput.value,
        service_id: serviceSelect.value
      });
      const slots = await api(`/doctors/${encodeURIComponent(doctorSelect.value)}/available-slots?${params.toString()}`);
      const slotList = Array.isArray(slots) ? slots : [];
      const currentTime = editingAppointment
        && String(editingAppointment.date || "").slice(0, 10) === dateInput.value
        && String(editingAppointment.doctor_id || "") === String(doctorSelect.value)
        && String(editingAppointment.service_id || "") === String(serviceSelect.value)
        ? String(editingAppointment.time || "").slice(0, 5)
        : "";
      const mergedSlots = currentTime && !slotList.includes(currentTime)
        ? [currentTime, ...slotList].sort()
        : slotList;

      if (!mergedSlots.length) {
        resetSlotSelect("На выбранную дату свободного времени нет");
        message.textContent = "На выбранную дату свободного времени нет";
        return;
      }

      renderSlotButtons(mergedSlots, currentTime);
    } catch (error) {
      console.error("ADMIN AVAILABLE SLOTS ERROR:", error);
      resetSlotSelect("Не удалось загрузить свободное время");
      message.textContent = error.message || "Не удалось загрузить свободное время";
    }
  }

  function renderCalendar(date) {
    const year = date.getFullYear();
    const month = date.getMonth();
    const firstDay = new Date(year, month, 1);
    const startDay = firstDay.getDay() === 0 ? 7 : firstDay.getDay();
    const today = new Date();
    const grouped = groupAppointments();

    monthTitle.textContent = date.toLocaleString("ru-RU", {
      month: "long",
      year: "numeric"
    });

    calendarEl.innerHTML = "";

    const prevMonthLastDay = new Date(year, month, 0).getDate();
    for (let i = startDay - 1; i > 0; i--) {
      const day = prevMonthLastDay - i + 1;
      const dateStr = toDateString(year, month - 1, day);
      calendarEl.appendChild(createDay(day, dateStr, grouped[dateStr] || [], true, false));
    }

    const totalDays = new Date(year, month + 1, 0).getDate();
    for (let day = 1; day <= totalDays; day++) {
      const dateStr = toDateString(year, month, day);
      const isToday =
        day === today.getDate() &&
        month === today.getMonth() &&
        year === today.getFullYear();

      calendarEl.appendChild(createDay(day, dateStr, grouped[dateStr] || [], false, isToday));
    }

    const nextDays = 42 - calendarEl.children.length;
    for (let day = 1; day <= nextDays; day++) {
      const dateStr = toDateString(year, month + 1, day);
      calendarEl.appendChild(createDay(day, dateStr, grouped[dateStr] || [], true, false));
    }

    if (window.lucide) lucide.createIcons();
  }

  function appointmentEventHtml(appointment) {
    const status = appointment.status || "active";
    const time = appointment.time || "";
    const patient = appointment.patient_name || "Пациент";
    const doctor = appointment.doctor_specialization || appointment.doctor_name || "Врач";
    const service = appointment.service_name || "Услуга";

    return `
      <button class="event status-${escapeHtml(status)}" type="button" data-appointment-id="${escapeHtml(appointment.id)}" title="${escapeHtml(`${time} ${patient} — ${doctor} — ${service}`)}">
        ${escapeHtml(time)} ${escapeHtml(patient)} — ${escapeHtml(doctor)} — ${escapeHtml(service)}
      </button>
    `;
  }

  function createDay(day, dateStr, dayAppointments, otherMonth, isToday) {
    const dayEl = document.createElement("div");
    const visible = dayAppointments.slice(0, 3);
    const hiddenCount = dayAppointments.length - visible.length;

    dayEl.className = `calendar-day${otherMonth ? " other-month" : ""}${isToday ? " today" : ""}`;
    dayEl.tabIndex = 0;
    dayEl.role = "button";
    dayEl.innerHTML = `
      <div class="date">${day}</div>
      <div class="events">
        ${visible.map(appointmentEventHtml).join("")}
        ${hiddenCount > 0 ? `<div class="more-events">ещё ${hiddenCount}</div>` : ""}
      </div>
    `;

    dayEl.addEventListener("click", () => openCreateModal(dateStr));
    dayEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openCreateModal(dateStr);
      }
    });

    dayEl.querySelectorAll("[data-appointment-id]").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        window.location.href = `/appointment-details.html?id=${encodeURIComponent(button.dataset.appointmentId)}`;
      });
    });

    return dayEl;
  }

  function setEditControls(isEdit, status = "active") {
    document.querySelectorAll(".edit-only").forEach((node) => {
      node.hidden = !isEdit;
    });
    cancelAppointmentBtn.hidden = !isEdit || status === "cancelled";
    completeAppointmentBtn.hidden = !isEdit || status === "completed" || status === "cancelled";
  }

  function openBaseModal(dateStr) {
    dateLabel.textContent = displayDate(dateStr);
    message.textContent = "";
    modal.classList.remove("is-hidden");
  }

  function openCreateModal(dateStr) {
    editingAppointment = null;
    form.reset();
    modalTitle.textContent = "Новая запись";
    dateInput.value = dateStr;
    statusSelect.value = "active";
    fillPatientSelect();
    fillServiceSelect();
    resetDoctorSelect();
    resetSlotSelect();
    setEditControls(false);
    openBaseModal(dateStr);
    serviceSelect.focus();
  }

  async function openEditModal(appointment) {
    editingAppointment = appointment;
    form.reset();
    modalTitle.textContent = `Запись #${appointment.id}`;
    fillPatientSelect(appointment.patient_id);
    fillServiceSelect(appointment.service_id);
    dateInput.value = String(appointment.date || "").slice(0, 10);
    renderSlotButtons([String(appointment.time || "").slice(0, 5)], String(appointment.time || "").slice(0, 5));
    document.getElementById("appointmentComment").value = appointment.comment || "";
    statusSelect.value = appointment.status || "active";
    setEditControls(true, appointment.status || "active");
    openBaseModal(dateInput.value);
    await loadDoctorsForService(appointment.service_id, appointment.doctor_id);
    await loadAvailableSlots();
  }

  function closeModal() {
    modal.classList.add("is-hidden");
    editingAppointment = null;
  }

  async function refreshCalendar(successMessage) {
    await loadAppointments();
    renderCalendar(currentDate);
    if (successMessage) showToast(successMessage, "success");
  }

  prevBtn?.addEventListener("click", () => {
    currentDate.setMonth(currentDate.getMonth() - 1);
    renderCalendar(currentDate);
  });

  nextBtn?.addEventListener("click", () => {
    currentDate.setMonth(currentDate.getMonth() + 1);
    renderCalendar(currentDate);
  });

  const debouncedAppointmentSearch = window.MedData?.debounce?.(applyAppointmentFilters, 400) || applyAppointmentFilters;
  searchInput?.addEventListener("input", debouncedAppointmentSearch);
  statusFilter?.addEventListener("change", applyAppointmentFilters);
  doctorFilter?.addEventListener("change", applyAppointmentFilters);
  patientFilter?.addEventListener("change", applyAppointmentFilters);
  serviceFilter?.addEventListener("change", applyAppointmentFilters);
  paymentStatusFilter?.addEventListener("change", applyAppointmentFilters);
  applyFiltersBtn?.addEventListener("click", applyAppointmentFilters);
  resetFiltersBtn?.addEventListener("click", resetAppointmentFilters);
  filterChips?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-filter]");
    if (!button) return;
    const key = button.dataset.removeFilter;
    if (key === "search" && searchInput) searchInput.value = "";
    if (key === "date" && datePreset) {
      datePreset.value = "all";
      if (dateCustom) dateCustom.hidden = true;
      if (dateFrom) dateFrom.value = "";
      if (dateTo) dateTo.value = "";
    }
    if (key === "doctor" && doctorFilter) doctorFilter.value = "all";
    if (key === "patient" && patientFilter) patientFilter.value = "all";
    if (key === "service" && serviceFilter) serviceFilter.value = "all";
    if (key === "status" && statusFilter) statusFilter.value = "all";
    if (key === "payment" && paymentStatusFilter) paymentStatusFilter.value = "all";
    applyAppointmentFilters();
  });
  sortSelect?.addEventListener("change", (event) => {
    const [key, direction] = String(event.target.value || "date:asc").split(":");
    sortState = { key, direction };
    renderCalendar(currentDate);
  });
  datePreset?.addEventListener("change", () => {
    const preset = datePreset.value;
    if (dateCustom) dateCustom.hidden = preset !== "custom";
    applyAppointmentFilters();
  });
  dateFrom?.addEventListener("change", () => {
    applyAppointmentFilters();
  });
  dateTo?.addEventListener("change", applyAppointmentFilters);

  serviceSelect?.addEventListener("change", async () => {
    updateServiceMeta();
    resetSlotSelect();
    await loadDoctorsForService(serviceSelect.value);
  });
  doctorSelect?.addEventListener("change", loadAvailableSlots);
  dateInput?.addEventListener("change", loadAvailableSlots);

  closeModalBtn?.addEventListener("click", closeModal);
  modal?.addEventListener("click", (event) => {
    if (event.target === modal) closeModal();
  });

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();

    const submitButton = form.querySelector("button[type='submit']");
    const body = {
      patient_id: Number(patientSelect.value),
      service_id: Number(serviceSelect.value),
      doctor_id: Number(doctorSelect.value),
      date: dateInput.value,
      time: document.getElementById("appointmentTime").value,
      comment: document.getElementById("appointmentComment").value.trim()
    };

    if (editingAppointment) {
      body.status = statusSelect.value;
    }

    window.MedUI?.clearFormErrors?.(form);
    message.textContent = "";

    const errors = [];
    if (!body.patient_id) errors.push([patientSelect, "Выберите пациента"]);
    if (!body.service_id) errors.push([serviceSelect, "Выберите услугу"]);
    if (!body.doctor_id) errors.push([doctorSelect, "Выберите врача"]);
    if (!body.date) errors.push([dateInput, "Выберите дату"]);
    if (!body.time) errors.push([document.getElementById("appointmentTime"), "Выберите время"]);
    if (!editingAppointment && body.date < todayInput()) errors.push([dateInput, "Дата не может быть в прошлом"]);

    if (errors.length) {
      errors.forEach(([field, text]) => window.MedUI?.showFieldError?.(field, text));
      showToast("Проверьте поля формы", "warning");
      return;
    }

    window.MedUI?.setButtonLoading?.(submitButton, true, "Сохранение...");

    try {
      const wasEditing = Boolean(editingAppointment);

      if (wasEditing) {
        await api(`/appointments/${editingAppointment.id}`, {
          method: "PUT",
          body: JSON.stringify(body)
        });
      } else {
        await api("/appointments", {
          method: "POST",
          body: JSON.stringify(body)
        });
      }

      closeModal();
      await refreshCalendar(wasEditing ? "Запись обновлена" : "Запись создана");
    } catch (error) {
      console.error("SAVE APPOINTMENT ERROR:", error);
      message.textContent = error.message || "Не удалось сохранить запись";
      showToast(error.message || "Не удалось сохранить запись", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(submitButton, false);
    }
  });

  cancelAppointmentBtn?.addEventListener("click", async () => {
    if (!editingAppointment) return;
    message.textContent = "";

    const confirmed = await window.MedUI?.showConfirmModal?.({
      title: "Отменить запись?",
      description: "Запись будет отменена.",
      warning: "Пациент и врач увидят статус cancelled. Связанные ожидающие платежи могут быть отменены.",
      confirmText: "Отменить запись",
      cancelText: "Не отменять",
      details: [
        { label: "Пациент", value: editingAppointment.patient_name || "—" },
        { label: "Врач", value: editingAppointment.doctor_name || "—" },
        { label: "Дата", value: displayDate(editingAppointment.date) || "—" },
        { label: "Время", value: String(editingAppointment.time || "—").slice(0, 5) },
        { label: "Услуга", value: editingAppointment.service_name || "—" }
      ]
    });

    if (!confirmed) return;

    try {
      await api(`/appointments/${editingAppointment.id}/cancel`, { method: "PUT" });
      closeModal();
      await refreshCalendar("Запись отменена");
    } catch (error) {
      message.textContent = error.message || "Не удалось отменить запись";
      showToast(error.message || "Не удалось отменить запись", "error");
    }
  });

  completeAppointmentBtn?.addEventListener("click", async () => {
    if (!editingAppointment) return;
    message.textContent = "";

    try {
      await api(`/appointments/${editingAppointment.id}/complete`, { method: "PUT" });
      closeModal();
      await refreshCalendar("Запись завершена");
    } catch (error) {
      message.textContent = error.message || "Не удалось завершить запись";
    }
  });

  try {
    const shouldOpenCreate = new URLSearchParams(window.location.search).get("action") === "create";
    applyInitialFilters();
    window.MedUI?.showSkeleton?.(calendarEl, 6, "card");
    await loadDictionaries();
    await applyAppointmentFilters();
    if (shouldOpenCreate) {
      window.history.replaceState({}, "", window.location.pathname);
      openCreateModal(todayInput());
    }
  } catch (error) {
    console.error("CALENDAR INIT ERROR:", error);
    showToast(error.message || "Не удалось загрузить календарь", "error");
  }
});
