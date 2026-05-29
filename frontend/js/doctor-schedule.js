function canUseDoctorPage() {
  return window.AuthGuard?.requireDoctor?.() === true;
}

document.addEventListener("DOMContentLoaded", () => {
  if (!canUseDoctorPage()) return;

  const DAYS = [
    [1, "Понедельник"],
    [2, "Вторник"],
    [3, "Среда"],
    [4, "Четверг"],
    [5, "Пятница"],
    [6, "Суббота"],
    [7, "Воскресенье"]
  ];
  const ABSENCE_LABELS = {
    vacation: "Отпуск",
    sick_leave: "Больничный",
    personal: "Личные обстоятельства",
    training: "Обучение",
    unavailable: "Недоступен"
  };

  const token = localStorage.getItem("token");
  const schedule = document.getElementById("doctorSchedule");
  const settingsPanel = document.getElementById("doctorScheduleSettings");
  const modal = document.getElementById("doctorAppointmentModal");
  const form = document.getElementById("doctorAppointmentForm");
  const modalTitle = document.getElementById("doctorAppointmentModalTitle");
  const patientSelect = document.getElementById("doctorAppointmentPatient");
  const serviceSelect = document.getElementById("doctorAppointmentService");
  const dateInput = document.getElementById("doctorAppointmentDate");
  const timeInput = document.getElementById("doctorAppointmentTime");
  const slotsContainer = document.getElementById("doctorAppointmentSlots");
  const commentInput = document.getElementById("doctorAppointmentComment");
  const statusSelect = document.getElementById("doctorAppointmentStatus");
  const message = document.getElementById("doctorAppointmentMessage");
  const cancelAppointmentBtn = document.getElementById("doctorCancelAppointmentBtn");
  const completeAppointmentBtn = document.getElementById("doctorCompleteAppointmentBtn");
  const appointmentSubmitBtn = document.getElementById("doctorAppointmentSubmitBtn");

  let appointments = [];
  let patients = [];
  let services = [];
  let editingAppointment = null;
  let scheduleSettings = null;
  let currentDoctorId = null;
  let sortState = { key: "date", direction: "asc" };

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function money(value, currency = "RUB") {
    return Number(value || 0).toLocaleString("ru-RU", {
      style: "currency",
      currency: currency || "RUB",
      maximumFractionDigits: currency === "RUB" ? 0 : 2
    });
  }

  function statusText(status) {
    const labels = {
      active: "Активна",
      completed: "Завершена",
      cancelled: "Отменена"
    };

    return labels[status] || status || "—";
  }

  function dateRu(value) {
    if (!value) return "Без даты";
    return new Date(`${value}T00:00:00`).toLocaleDateString("ru-RU", {
      weekday: "long",
      day: "2-digit",
      month: "long",
      year: "numeric"
    });
  }

  function todayInput() {
    const date = new Date();
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 10);
  }

  function showToast(text, type = "info") {
    window.MedUI?.showToast?.(text, type);
  }

  async function api(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(options.headers || {})
      }
    });

    if (response.status === 401 || response.status === 403) {
      window.location.href = "/login.html";
      return null;
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const error = new Error(data.error || "Ошибка запроса");
      error.status = response.status;
      throw error;
    }

    return data;
  }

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

  function groupByDate(items) {
    return items.reduce((groups, item) => {
      const key = item.date || "";
      if (!groups[key]) groups[key] = [];
      groups[key].push(item);
      return groups;
    }, {});
  }

  function appointmentRow(item) {
    const status = item.status || "active";
    const canAct = status !== "completed" && status !== "cancelled";

    return `
      <article class="table-row schedule-row" data-appointment-id="${escapeHtml(item.id)}">
        <div class="schedule-time">${escapeHtml(item.time || "—")}</div>
        <div class="schedule-cell">
          <b>${escapeHtml(item.patient_name || "Пациент")}</b>
          <span>${escapeHtml(item.patient_email || "")}</span>
        </div>
        <div class="schedule-cell">
          <b>${escapeHtml(item.service_name || "Услуга не указана")}</b>
          <span>ID записи: ${escapeHtml(item.id)}</span>
        </div>
        <span class="status-badge ${escapeHtml(status)}">${statusText(status)}</span>
        <div class="schedule-comment">${escapeHtml(item.comment || "Без комментария")}</div>
        <div class="schedule-action">
          <button class="btn btn-secondary edit-appointment" type="button" data-id="${escapeHtml(item.id)}">Изменить</button>
          ${
            canAct
              ? `<button class="btn btn-primary complete-appointment" type="button" data-id="${escapeHtml(item.id)}">Завершить</button>
                 <button class="btn btn-secondary cancel-appointment" type="button" data-id="${escapeHtml(item.id)}">Отменить</button>`
              : ""
          }
        </div>
      </article>
    `;
  }

  function renderAppointments(items) {
    const statusFilter = document.getElementById("doctorScheduleStatusFilter")?.value || "all";
    const query = window.MedData?.normalizeText?.(document.getElementById("doctorScheduleSearch")?.value || "") || "";
    const range = window.MedData?.rangeForPreset?.(
      document.getElementById("doctorScheduleDatePreset")?.value || "all",
      document.getElementById("doctorScheduleDateFrom")?.value,
      document.getElementById("doctorScheduleDateTo")?.value
    ) || { from: "", to: "" };
    const filteredItems = (window.MedData?.sortItems?.(
      items
        .filter((item) => {
          if (!query) return true;
          const searchable = window.MedData?.normalizeText?.([
            item.id,
            item.patient_name,
            item.patient_email,
            item.service_name,
            item.comment
          ].join(" ")) || "";
          return searchable.includes(query);
        })
        .filter((item) => statusFilter === "all" || item.status === statusFilter)
        .filter((item) => !range.from && !range.to ? true : window.MedData?.isInDateRange?.(item.date, range)),
      sortState,
      {
        date: (item) => `${item.date || ""} ${item.time || ""}`,
        patient: (item) => item.patient_name || "",
        service: (item) => item.service_name || "",
        status: (item) => item.status || ""
      }
    ) || items);

    if (!filteredItems.length) {
      schedule.innerHTML = '<div class="empty-state"><i data-lucide="calendar-x"></i><h3>Нет записей</h3><p>Здесь появятся приёмы после добавления.</p></div>';
      window.MedData?.updateSortIndicators?.(document.querySelector(".schedule-header"), sortState);
      return;
    }

    const groups = groupByDate(filteredItems);

    schedule.innerHTML = Object.keys(groups)
      .sort()
      .map((date) => `
        <section class="schedule-date-group">
          <h2 class="schedule-date-title">${escapeHtml(dateRu(date))}</h2>
          ${groups[date].map(appointmentRow).join("")}
        </section>
      `)
      .join("");

    if (window.lucide) window.lucide.createIcons();
    window.MedData?.updateSortIndicators?.(document.querySelector(".schedule-header"), sortState);
  }

  async function loadAppointments() {
    try {
      const params = doctorScheduleFilterParams();
      syncDoctorScheduleUrl(params);
      renderDoctorScheduleChips();
      schedule.innerHTML = '<div class="skeleton skeleton-card"></div>';
      appointments = await api(`/doctor/appointments${params.toString() ? `?${params.toString()}` : ""}`) || [];
      renderAppointments(Array.isArray(appointments) ? appointments : []);
    } catch (error) {
      console.error("DOCTOR SCHEDULE ERROR:", error);
      schedule.innerHTML = `<div class="error-state">${escapeHtml(error.message)}</div>`;
      showToast("Не удалось загрузить расписание");
    }
  }

  function doctorScheduleFilterParams() {
    const params = new URLSearchParams({ limit: "500" });
    const search = document.getElementById("doctorScheduleSearch")?.value.trim();
    const status = document.getElementById("doctorScheduleStatusFilter")?.value || "all";
    const range = window.MedData?.rangeForPreset?.(
      document.getElementById("doctorScheduleDatePreset")?.value || "all",
      document.getElementById("doctorScheduleDateFrom")?.value,
      document.getElementById("doctorScheduleDateTo")?.value
    ) || { from: "", to: "" };
    if (search) params.set("search", search);
    if (status !== "all") params.set("status", status);
    if (range.from) params.set("date_from", range.from);
    if (range.to) params.set("date_to", range.to);
    return params;
  }

  function syncDoctorScheduleUrl(params) {
    const next = new URLSearchParams(params);
    next.delete("limit");
    const query = next.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }

  function renderDoctorScheduleChips() {
    const host = document.getElementById("doctorScheduleFilterChips");
    if (!host) return;
    const chips = [];
    const search = document.getElementById("doctorScheduleSearch")?.value.trim();
    const preset = document.getElementById("doctorScheduleDatePreset");
    const status = document.getElementById("doctorScheduleStatusFilter");
    const statusMap = { active: "Активные", completed: "Завершённые", cancelled: "Отменённые" };
    if (search) chips.push(["search", `Поиск: ${search}`]);
    if (preset?.value && preset.value !== "all") chips.push(["date", preset.selectedOptions[0]?.textContent || "Период"]);
    if (status?.value && status.value !== "all") chips.push(["status", statusMap[status.value] || status.value]);
    host.innerHTML = chips.map(([key, label]) => `
      <span class="filter-chip">${escapeHtml(label)}<button type="button" data-remove-filter="${key}" aria-label="Удалить фильтр">×</button></span>
    `).join("");
  }

  function resetDoctorScheduleFilters() {
    const search = document.getElementById("doctorScheduleSearch");
    const preset = document.getElementById("doctorScheduleDatePreset");
    if (search) search.value = "";
    if (preset) preset.value = "all";
    document.querySelector("[data-date-custom]")?.setAttribute("hidden", "");
    const from = document.getElementById("doctorScheduleDateFrom");
    const to = document.getElementById("doctorScheduleDateTo");
    if (from) from.value = "";
    if (to) to.value = "";
    const status = document.getElementById("doctorScheduleStatusFilter");
    if (status) status.value = "all";
    loadAppointments();
  }

  function applyInitialScheduleFilters() {
    const params = new URLSearchParams(window.location.search);
    const search = document.getElementById("doctorScheduleSearch");
    if (search) search.value = params.get("search") || "";
    const status = document.getElementById("doctorScheduleStatusFilter");
    if (status && params.get("status")) status.value = params.get("status");
    if (params.get("date_from") || params.get("date_to")) {
      const preset = document.getElementById("doctorScheduleDatePreset");
      if (preset) preset.value = "custom";
      const custom = document.querySelector("[data-date-custom]");
      if (custom) custom.hidden = false;
      const from = document.getElementById("doctorScheduleDateFrom");
      const to = document.getElementById("doctorScheduleDateTo");
      if (from) from.value = params.get("date_from") || "";
      if (to) to.value = params.get("date_to") || "";
    }
  }

  async function loadScheduleSettings() {
    if (!settingsPanel) return;

    try {
      settingsPanel.innerHTML = '<div class="loading">Загрузка настроек расписания...</div>';
      scheduleSettings = await api("/doctor/schedule-settings");
      currentDoctorId = scheduleSettings?.doctor?.id || null;
      renderScheduleSettings(scheduleSettings || {});
    } catch (error) {
      console.error("DOCTOR SCHEDULE SETTINGS ERROR:", error);
      settingsPanel.innerHTML = `<div class="error-state">${escapeHtml(error.message || "Не удалось загрузить настройки расписания")}</div>`;
    }
  }

  function renderScheduleSettings(data) {
    if (!settingsPanel) return;
    const doctor = data.doctor || {};
    settingsPanel.innerHTML = `
      <div class="settings-heading">
        <div>
          <h2>Настройки расписания</h2>
          <p>Рабочие дни, перерывы, отпуск, больничный и будущие записи.</p>
        </div>
        <span class="status-badge ${doctor.is_active === false || doctor.availability_status !== "active" ? "inactive" : "active"}">
          ${escapeHtml(statusAvailabilityText(doctor.availability_status, doctor.is_active))}
        </span>
      </div>

      <form class="doctor-schedule-settings-form" data-doctor-settings-form>
        <label>
          Доступность
          <select name="availability_status">
            ${selectOption("active", "Работает", doctor.availability_status || "active")}
            ${selectOption("inactive", "Не работает", doctor.availability_status)}
            ${selectOption("vacation", "В отпуске", doctor.availability_status)}
            ${selectOption("sick_leave", "Больничный", doctor.availability_status)}
          </select>
        </label>
        <label>
          Недоступен до
          <input name="inactive_until" type="date" value="${escapeHtml(doctor.inactive_until || "")}">
        </label>
        <label>
          Причина
          <input name="inactive_reason" value="${escapeHtml(doctor.inactive_reason || "")}" placeholder="Причина недоступности">
        </label>

        <div class="doctor-week-grid">
          ${(data.working_hours || []).map(doctorWeekdayHtml).join("")}
        </div>

        <div class="settings-actions">
          <button class="btn btn-primary" type="submit">
            <i data-lucide="save"></i>
            Сохранить
          </button>
        </div>
      </form>

      ${settingsConflictsHtml(data.conflicts || [])}

      <div class="doctor-settings-grid">
        <section class="doctor-settings-card">
          <h3>Перерывы</h3>
          <form class="doctor-inline-form" data-doctor-break-form>
            ${doctorDaySelect("day_of_week")}
            <input name="start_time" type="time" required value="13:00" aria-label="Начало перерыва">
            <input name="end_time" type="time" required value="14:00" aria-label="Конец перерыва">
            <input name="title" placeholder="Обед" aria-label="Название">
            <button class="btn btn-secondary" type="submit">Добавить</button>
          </form>
          <div class="doctor-chip-list">${doctorBreaksHtml(data.breaks || [])}</div>
        </section>

        <section class="doctor-settings-card">
          <h3>Отпуск и больничный</h3>
          <form class="doctor-inline-form" data-doctor-absence-form>
            <select name="type" aria-label="Тип отсутствия">
              ${Object.entries(ABSENCE_LABELS).map(([value, label]) => `<option value="${value}">${escapeHtml(label)}</option>`).join("")}
            </select>
            <input name="start_date" type="date" required aria-label="Дата начала">
            <input name="end_date" type="date" required aria-label="Дата окончания">
            <input name="reason" placeholder="Причина" aria-label="Причина">
            <button class="btn btn-secondary" type="submit">Добавить</button>
          </form>
          <div class="doctor-chip-list">${doctorAbsencesHtml(data.absences || [])}</div>
        </section>

        <section class="doctor-settings-card">
          <h3>Будущие записи</h3>
          <div class="doctor-chip-list">${doctorFutureHtml(data.future_appointments || [])}</div>
        </section>
      </div>
    `;

    bindScheduleSettingsPanel();
    updateDoctorWeekInputs();
    if (window.lucide) window.lucide.createIcons();
  }

  function bindScheduleSettingsPanel() {
    if (!settingsPanel || settingsPanel.dataset.bound === "true") return;
    settingsPanel.dataset.bound = "true";
    settingsPanel.addEventListener("submit", onSettingsSubmit);
    settingsPanel.addEventListener("click", onSettingsClick);
    settingsPanel.addEventListener("change", (event) => {
      if (event.target.matches(".doctor-week-working")) updateDoctorWeekInputs();
    });
  }

  async function onSettingsSubmit(event) {
    const formElement = event.target;
    if (!(formElement instanceof HTMLFormElement)) return;

    event.preventDefault();
    const submit = formElement.querySelector('button[type="submit"]');
    window.MedUI?.setButtonLoading?.(submit, true, "Сохранение...");

    try {
      let nextSettings = null;
      if (formElement.matches("[data-doctor-settings-form]")) {
        const status = formElement.querySelector('[name="availability_status"]')?.value || "active";
        nextSettings = await api("/doctor/schedule-settings", {
          method: "PUT",
          body: JSON.stringify({
            availability_status: status,
            is_active: status === "active",
            inactive_until: formElement.querySelector('[name="inactive_until"]')?.value || null,
            inactive_reason: formElement.querySelector('[name="inactive_reason"]')?.value || "",
            working_hours: collectDoctorWorkingHours(formElement)
          })
        });
      } else if (formElement.matches("[data-doctor-break-form]")) {
        nextSettings = await api("/doctor/breaks", {
          method: "POST",
          body: JSON.stringify(Object.fromEntries(new FormData(formElement).entries()))
        });
      } else if (formElement.matches("[data-doctor-absence-form]")) {
        nextSettings = await api("/doctor/absences", {
          method: "POST",
          body: JSON.stringify(Object.fromEntries(new FormData(formElement).entries()))
        });
      }

      if (nextSettings) {
        scheduleSettings = nextSettings;
        renderScheduleSettings(nextSettings);
        showSettingsResult(nextSettings);
        await loadAppointments();
      }
    } catch (error) {
      showToast(error.message || "Не удалось сохранить настройки", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(submit, false);
    }
  }

  async function onSettingsClick(event) {
    const button = event.target.closest("[data-settings-action]");
    if (!button) return;
    event.preventDefault();

    const type = button.dataset.settingsAction;
    const id = button.dataset.id;
    const urls = {
      break: `/doctor/breaks/${encodeURIComponent(id)}`,
      absence: `/doctor/absences/${encodeURIComponent(id)}`
    };

    try {
      window.MedUI?.setButtonLoading?.(button, true, "Удаление...");
      scheduleSettings = await api(urls[type], { method: "DELETE" });
      renderScheduleSettings(scheduleSettings);
      showToast("Удалено", "success");
      await loadAppointments();
    } catch (error) {
      showToast(error.message || "Не удалось удалить", "error");
    }
  }

  function collectDoctorWorkingHours(formElement) {
    return Array.from(formElement.querySelectorAll("[data-doctor-weekday]")).map((row) => ({
      day_of_week: Number(row.dataset.day),
      is_working: Boolean(row.querySelector('[name="is_working"]')?.checked),
      start_time: row.querySelector('[name="start_time"]')?.value || null,
      end_time: row.querySelector('[name="end_time"]')?.value || null
    }));
  }

  function updateDoctorWeekInputs() {
    settingsPanel?.querySelectorAll("[data-doctor-weekday]").forEach((row) => {
      const enabled = row.querySelector('[name="is_working"]')?.checked;
      row.querySelectorAll('input[type="time"]').forEach((input) => {
        input.disabled = !enabled;
        input.required = Boolean(enabled);
      });
    });
  }

  function doctorWeekdayHtml(item) {
    const day = Number(item.day_of_week);
    const isWorking = item.is_working !== false;
    return `
      <div class="doctor-week-row" data-doctor-weekday data-day="${day}">
        <label class="doctor-check">
          <input class="doctor-week-working" name="is_working" type="checkbox" ${isWorking ? "checked" : ""}>
          ${escapeHtml(item.day_name || DAYS.find(([value]) => value === day)?.[1] || "")}
        </label>
        <input name="start_time" type="time" value="${escapeHtml(item.start_time || "09:00")}">
        <input name="end_time" type="time" value="${escapeHtml(item.end_time || "18:00")}">
      </div>
    `;
  }

  function doctorBreaksHtml(items) {
    if (!items.length) return `<div class="doctor-empty-mini">Перерывы не добавлены</div>`;
    return items.map((item) => `
      <article class="doctor-chip">
        <span>${escapeHtml(item.day_name || "")}</span>
        <b>${escapeHtml(item.start_time)}-${escapeHtml(item.end_time)}</b>
        <small>${escapeHtml(item.title || "Перерыв")}</small>
        <button class="btn icon-btn" type="button" data-settings-action="break" data-id="${escapeHtml(item.id)}" aria-label="Удалить перерыв">
          <i data-lucide="trash-2"></i>
        </button>
      </article>
    `).join("");
  }

  function doctorAbsencesHtml(items) {
    if (!items.length) return `<div class="doctor-empty-mini">Отсутствия не запланированы</div>`;
    return items.map((item) => `
      <article class="doctor-chip">
        <span>${escapeHtml(ABSENCE_LABELS[item.type] || item.type)}</span>
        <b>${escapeHtml(formatDateShort(item.start_date))} - ${escapeHtml(formatDateShort(item.end_date))}</b>
        <small>${escapeHtml(item.reason || "Без причины")}</small>
        <button class="btn icon-btn" type="button" data-settings-action="absence" data-id="${escapeHtml(item.id)}" aria-label="Удалить отсутствие">
          <i data-lucide="trash-2"></i>
        </button>
      </article>
    `).join("");
  }

  function doctorFutureHtml(items) {
    if (!items.length) return `<div class="doctor-empty-mini">Будущих записей нет</div>`;
    return items.slice(0, 6).map((item) => `
      <article class="doctor-chip doctor-chip-link" data-appointment-id="${escapeHtml(item.id)}">
        <span>${escapeHtml(formatDateShort(item.date))} · ${escapeHtml(item.time)}</span>
        <b>${escapeHtml(item.patient_name || "Пациент")}</b>
        <small>${escapeHtml(item.service_name || "Услуга")}</small>
      </article>
    `).join("");
  }

  function settingsConflictsHtml(items) {
    if (!items.length) return "";
    return `
      <div class="doctor-settings-conflicts">
        <b>Есть конфликты с будущими записями</b>
        ${items.slice(0, 4).map((item) => `
          <span>${escapeHtml(formatDateShort(item.date))} ${escapeHtml(item.time)} · ${escapeHtml(item.patient_name || "Пациент")} · ${escapeHtml(item.reason || "Конфликт")}</span>
        `).join("")}
      </div>
    `;
  }

  function doctorDaySelect(name) {
    return `
      <select name="${name}" aria-label="День недели">
        ${DAYS.map(([value, label]) => `<option value="${value}">${escapeHtml(label)}</option>`).join("")}
      </select>
    `;
  }

  function selectOption(value, label, selected) {
    return `<option value="${value}" ${String(selected || "active") === value ? "selected" : ""}>${escapeHtml(label)}</option>`;
  }

  function statusAvailabilityText(status, isActive) {
    if (isActive === false) return "Не работает";
    return {
      active: "Работает",
      inactive: "Не работает",
      vacation: "В отпуске",
      sick_leave: "Больничный"
    }[status] || "Работает";
  }

  function showSettingsResult(data) {
    if (data.conflicts?.length) {
      showToast("Настройки сохранены, но есть конфликтующие будущие записи", "warning");
      return;
    }
    showToast("Настройки расписания сохранены", "success");
  }

  async function loadFormOptions() {
    if (patients.length && services.length) return;

    const [patientsData, servicesData] = await Promise.all([
      api("/doctor/patients"),
      api("/doctor/services")
    ]);

    patients = Array.isArray(patientsData) ? patientsData : [];
    services = Array.isArray(servicesData) ? servicesData : [];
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

  function setEditControls(isEdit, status = "active") {
    document.querySelectorAll(".doctor-edit-only").forEach((node) => {
      node.hidden = !isEdit;
    });
    cancelAppointmentBtn.hidden = !isEdit || status === "cancelled";
    completeAppointmentBtn.hidden = !isEdit || status === "completed" || status === "cancelled";
  }

  async function openCreateModal() {
    editingAppointment = null;
    form.reset();
    modalTitle.textContent = "Новая запись";
    message.textContent = "";
    dateInput.min = todayInput();
    dateInput.value = todayInput();
    resetDoctorSlotSelect();
    patientSelect.disabled = false;
    setEditControls(false);
    modal.hidden = false;

    try {
      await loadFormOptions();
      populateSelect(patientSelect, patients, "Выберите пациента", (patient) => patient.name || patient.email || "Пациент");
      populateSelect(serviceSelect, services, "Выберите услугу", (service) => `${service.name} · ${money(service.price, service.currency)}`);
      if (!patients.length) message.textContent = "Нет пациентов, уже связанных с вашим расписанием";
      if (!services.length) message.textContent = "Нет услуг, привязанных к вашему профилю";
    } catch (error) {
      console.error("DOCTOR FORM OPTIONS ERROR:", error);
      message.textContent = error.message || "Не удалось загрузить данные формы";
    }
  }

  async function openEditModal(appointment) {
    editingAppointment = appointment;
    form.reset();
    modalTitle.textContent = `Запись #${appointment.id}`;
    message.textContent = "";
    dateInput.min = todayInput();
    dateInput.value = String(appointment.date || "").slice(0, 10);
    setDoctorSlotOptions([String(appointment.time || "").slice(0, 5)], String(appointment.time || "").slice(0, 5));
    commentInput.value = appointment.comment || "";
    statusSelect.value = appointment.status || "active";
    patientSelect.disabled = true;
    setEditControls(true, appointment.status || "active");
    modal.hidden = false;

    try {
      await loadFormOptions();
      populateSelect(patientSelect, patients, "Выберите пациента", (patient) => patient.name || patient.email || "Пациент");
      populateSelect(serviceSelect, services, "Выберите услугу", (service) => `${service.name} · ${money(service.price, service.currency)}`);
      patientSelect.value = String(appointment.patient_id || "");
      serviceSelect.value = String(appointment.service_id || "");
      setDoctorSlotOptions([String(appointment.time || "").slice(0, 5)], String(appointment.time || "").slice(0, 5));
    } catch (error) {
      console.error("DOCTOR EDIT OPTIONS ERROR:", error);
      message.textContent = error.message || "Не удалось загрузить данные записи";
    }
  }

  function closeModal() {
    modal.hidden = true;
    editingAppointment = null;
    message.textContent = "";
  }

  async function submitForm(event) {
    event.preventDefault();

    const submit = form.querySelector("button[type='submit']");
    const wasEditing = Boolean(editingAppointment);
    const payload = {
      patient_id: Number(patientSelect.value),
      service_id: Number(serviceSelect.value),
      date: dateInput.value,
      time: timeInput.value,
      comment: commentInput.value.trim()
    };

    if (wasEditing) {
      payload.status = statusSelect.value;
    }

    window.MedUI?.clearFormErrors?.(form);
    message.textContent = "";

    const errors = [];
    if (!payload.patient_id) errors.push([patientSelect, "Выберите пациента"]);
    if (!payload.service_id) errors.push([serviceSelect, "Выберите услугу"]);
    if (!payload.date) errors.push([dateInput, "Выберите дату"]);
    if (!wasEditing && payload.date < todayInput()) errors.push([dateInput, "Дата не может быть в прошлом"]);
    if (!payload.time) errors.push([timeInput, "Выберите время"]);

    if (errors.length) {
      errors.forEach(([field, text]) => window.MedUI?.showFieldError?.(field, text));
      showToast("Проверьте поля формы", "warning");
      return;
    }

    window.MedUI?.setButtonLoading?.(submit, true, "Сохранение...");

    try {
      if (wasEditing) {
        await api(`/doctor/appointments/${editingAppointment.id}`, {
          method: "PUT",
          body: JSON.stringify(payload)
        });
      } else {
        await api("/doctor/appointments", {
          method: "POST",
          body: JSON.stringify(payload)
        });
      }

      closeModal();
      showToast(wasEditing ? "Запись обновлена" : "Запись создана", "success");
      await loadAppointments();
    } catch (error) {
      console.error("DOCTOR SAVE APPOINTMENT ERROR:", error);
      message.textContent = error.message || "Не удалось сохранить запись";
      showToast(error.message || "Не удалось сохранить запись", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(submit, false);
    }
  }

  async function loadDoctorAvailableSlots() {
    if (!currentDoctorId || !serviceSelect.value || !dateInput.value) {
      resetDoctorSlotSelect();
      return;
    }

    resetDoctorSlotSelect("Загружаю свободное время...");
    message.textContent = "";

    try {
      const params = new URLSearchParams({
        date: dateInput.value,
        service_id: serviceSelect.value
      });
      const slots = await api(`/doctors/${encodeURIComponent(currentDoctorId)}/available-slots?${params.toString()}`);
      const slotList = Array.isArray(slots) ? slots : [];
      const currentTime = editingAppointment ? String(editingAppointment.time || "").slice(0, 5) : "";
      const mergedSlots = currentTime && !slotList.includes(currentTime)
        ? [currentTime, ...slotList].sort()
        : slotList;

      if (!Array.isArray(mergedSlots) || !mergedSlots.length) {
        resetDoctorSlotSelect("На выбранную дату свободного времени нет");
        message.textContent = "На выбранную дату свободного времени нет";
        return;
      }

      setDoctorSlotOptions(mergedSlots, currentTime);
    } catch (error) {
      console.error("DOCTOR AVAILABLE SLOTS ERROR:", error);
      resetDoctorSlotSelect("Не удалось загрузить свободное время");
      message.textContent = error.message || "Не удалось загрузить свободное время";
    }
  }

  function setDoctorSlotOptions(slots, selected = "") {
    if (!timeInput || !slotsContainer) return;

    const slotList = slots.filter(Boolean);
    timeInput.value = selected && slotList.includes(selected) ? selected : "";
    slotsContainer.innerHTML = slotList.map((slot) => `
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
        setDoctorSubmitEnabled();
      });
    });

    setDoctorSubmitEnabled();
  }

  function resetDoctorSlotSelect(text = "Сначала выберите дату и услугу") {
    if (timeInput) timeInput.value = "";
    if (slotsContainer) {
      slotsContainer.innerHTML = `<span class="slot-empty">${escapeHtml(text)}</span>`;
    }
    setDoctorSubmitEnabled();
  }

  function setDoctorSubmitEnabled() {
    if (appointmentSubmitBtn) appointmentSubmitBtn.disabled = !timeInput?.value;
  }

  async function completeAppointment(id) {
    const appointment = appointments.find((item) => String(item.id) === String(id)) || editingAppointment;

    try {
      await api(`/doctor/appointments/${id}/complete`, { method: "PUT" });
    } catch (error) {
      if (error.status === 400 && /медицинск/i.test(error.message || "") && appointment?.patient_id) {
        const saved = await window.MedicalCardUI?.openRecordModal?.({
          patientId: appointment.patient_id,
          appointmentId: id,
          appointments: [{
            appointment_id: id,
            date: appointment.date,
            time: appointment.time,
            service_name: appointment.service_name
          }]
        });

        if (!saved) return false;
        await api(`/doctor/appointments/${id}/complete`, { method: "PUT" });
      } else {
        throw error;
      }
    }

    showToast("Приём завершён", "success");
    await loadAppointments();
    return true;
  }

  async function cancelAppointment(id) {
    const appointment = appointments.find((item) => String(item.id) === String(id)) || editingAppointment;
    const confirmed = await window.MedUI?.showConfirmModal?.({
      title: "Отменить запись?",
      description: "Запись будет отменена.",
      warning: "Запись будет отменена для пациента и врача.",
      confirmText: "Отменить запись",
      cancelText: "Не отменять",
      details: [
        { label: "Пациент", value: appointment?.patient_name || "—" },
        { label: "Врач", value: "Ваш профиль" },
        { label: "Дата", value: appointment?.date || "—" },
        { label: "Время", value: appointment?.time || "—" },
        { label: "Услуга", value: appointment?.service_name || "—" }
      ]
    });

    if (!confirmed) return false;
    await api(`/doctor/appointments/${id}/cancel`, { method: "PUT" });
    showToast("Запись отменена", "success");
    await loadAppointments();
    return true;
  }

  schedule.addEventListener("click", async (event) => {
    const editButton = event.target.closest(".edit-appointment");
    const completeButton = event.target.closest(".complete-appointment");
    const cancelButton = event.target.closest(".cancel-appointment");
    const row = event.target.closest("[data-appointment-id]");

    try {
      if (editButton) {
        const appointment = appointments.find((item) => String(item.id) === editButton.dataset.id);
        if (appointment) await openEditModal(appointment);
        return;
      }

      if (completeButton) {
        window.MedUI?.setButtonLoading?.(completeButton, true, "Завершаю...");
        const didComplete = await completeAppointment(completeButton.dataset.id);
        if (!didComplete) window.MedUI?.setButtonLoading?.(completeButton, false);
        return;
      }

      if (cancelButton) {
        window.MedUI?.setButtonLoading?.(cancelButton, true, "Отменяю...");
        const didCancel = await cancelAppointment(cancelButton.dataset.id);
        if (!didCancel) window.MedUI?.setButtonLoading?.(cancelButton, false);
        return;
      }

      if (row) {
        window.location.href = `/appointment-details.html?id=${encodeURIComponent(row.dataset.appointmentId)}`;
      }
    } catch (error) {
      console.error("DOCTOR APPOINTMENT ACTION ERROR:", error);
      showToast(error.message || "Не удалось выполнить действие", "error");
      await loadAppointments();
    }
  });

  document.getElementById("openDoctorAppointmentBtn")?.addEventListener("click", openCreateModal);
  serviceSelect?.addEventListener("change", loadDoctorAvailableSlots);
  dateInput?.addEventListener("change", loadDoctorAvailableSlots);
  const debouncedScheduleSearch = window.MedData?.debounce?.(loadAppointments, 400) || loadAppointments;
  document.getElementById("doctorScheduleSearch")?.addEventListener("input", debouncedScheduleSearch);
  document.getElementById("doctorScheduleStatusFilter")?.addEventListener("change", loadAppointments);
  document.getElementById("applyDoctorScheduleFilters")?.addEventListener("click", loadAppointments);
  document.getElementById("resetDoctorScheduleFilters")?.addEventListener("click", resetDoctorScheduleFilters);
  document.getElementById("doctorScheduleFilterChips")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-filter]");
    if (!button) return;
    const key = button.dataset.removeFilter;
    if (key === "search") {
      const search = document.getElementById("doctorScheduleSearch");
      if (search) search.value = "";
    }
    if (key === "date") {
      const preset = document.getElementById("doctorScheduleDatePreset");
      if (preset) preset.value = "all";
      document.querySelector("[data-date-custom]")?.setAttribute("hidden", "");
      const from = document.getElementById("doctorScheduleDateFrom");
      const to = document.getElementById("doctorScheduleDateTo");
      if (from) from.value = "";
      if (to) to.value = "";
    }
    if (key === "status") {
      const status = document.getElementById("doctorScheduleStatusFilter");
      if (status) status.value = "all";
    }
    loadAppointments();
  });
  document.getElementById("doctorScheduleDatePreset")?.addEventListener("change", (event) => {
    const custom = document.querySelector("[data-date-custom]");
    if (custom) custom.hidden = event.target.value !== "custom";
    loadAppointments();
  });
  document.getElementById("doctorScheduleDateFrom")?.addEventListener("change", loadAppointments);
  document.getElementById("doctorScheduleDateTo")?.addEventListener("change", loadAppointments);
  document.getElementById("doctorScheduleSort")?.addEventListener("change", (event) => {
    const [key, direction] = String(event.target.value || "date:asc").split(":");
    sortState = { key, direction };
    renderAppointments(appointments);
  });
  window.MedData?.bindSortHeaders?.(document.querySelector(".schedule-header"), sortState, () => renderAppointments(appointments));
  document.getElementById("closeDoctorAppointmentBtn")?.addEventListener("click", closeModal);
  modal?.addEventListener("click", (event) => {
    if (event.target === modal) closeModal();
  });
  form?.addEventListener("submit", submitForm);
  cancelAppointmentBtn?.addEventListener("click", async () => {
    if (!editingAppointment) return;
    try {
      const didCancel = await cancelAppointment(editingAppointment.id);
      if (didCancel) closeModal();
    } catch (error) {
      message.textContent = error.message || "Не удалось отменить запись";
    }
  });
  completeAppointmentBtn?.addEventListener("click", async () => {
    if (!editingAppointment) return;
    try {
      const didComplete = await completeAppointment(editingAppointment.id);
      if (didComplete) closeModal();
    } catch (error) {
      message.textContent = error.message || "Не удалось завершить запись";
    }
  });

  setInitialsFromUser();
  applyInitialScheduleFilters();
  loadScheduleSettings();
  loadAppointments();
});
