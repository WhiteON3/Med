const list = document.getElementById("doctorsList");
const searchInput = document.getElementById("search");
const specializationFilter = document.getElementById("specializationFilter");
const statusFilter = document.getElementById("doctorStatusFilter");
const applyFiltersBtn = document.getElementById("applyDoctorFilters");
const resetFiltersBtn = document.getElementById("resetDoctorFilters");
const filterChips = document.getElementById("doctorFilterChips");
const emptyState = document.getElementById("emptyState");
const tableHeader = document.querySelector(".doctors-page .table-header");

let doctors = [];
let services = [];
let searchQuery = "";
let selectedSpecialization = "all";
let selectedStatus = "all";
let lastHadFilters = false;
const sortState = { key: "name", direction: "asc" };
let doctorModal = null;
let doctorForm = null;
let editingDoctor = null;
let availabilityModal = null;
let availabilityForm = null;
let editingAvailabilityDoctor = null;

const token = localStorage.getItem("token");

async function api(url, options = {}) {
  if (!window.requireRole?.("admin")) return null;

  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(options.headers || {})
    }
  });

  if (res.status === 401 || res.status === 403) {
    window.AuthGuard?.logout?.();
    return null;
  }

  if (!res.ok) {
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    throw new Error(data?.error || `Ошибка API ${res.status}`);
  }

  return res.json();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function money(value) {
  return window.MedSettings
    ? window.MedSettings.formatCurrency(value)
    : `${Number(value || 0).toLocaleString("ru-RU")} ₽`;
}

function showSkeleton() {
  searchInput?.closest(".search")?.classList.add("is-searching");
  if (applyFiltersBtn) applyFiltersBtn.disabled = true;
  if (resetFiltersBtn) resetFiltersBtn.disabled = true;
  list.innerHTML = "";

  for (let i = 0; i < 6; i++) {
    list.innerHTML += `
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
        <div class="skeleton skel-text small"></div>
        <div class="skeleton skel-pill"></div>
        <div class="actions">
          <div class="skeleton skel-btn"></div>
          <div class="skeleton skel-btn"></div>
        </div>
      </div>
    `;
  }
}

function setLoaded() {
  searchInput?.closest(".search")?.classList.remove("is-searching");
  if (applyFiltersBtn) applyFiltersBtn.disabled = false;
  if (resetFiltersBtn) resetFiltersBtn.disabled = false;
}

function hasActiveFilters() {
  return Boolean(searchQuery || selectedSpecialization !== "all" || selectedStatus !== "all");
}

function syncUrl() {
  const params = new URLSearchParams(window.location.search);
  if (searchQuery) params.set("search", searchQuery);
  else params.delete("search");
  if (selectedSpecialization !== "all") params.set("specialization", selectedSpecialization);
  else params.delete("specialization");
  if (selectedStatus !== "all") params.set("status", selectedStatus);
  else params.delete("status");
  const query = params.toString();
  window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
}

function renderFilterChips() {
  if (!filterChips) return;
  const chips = [];
  if (searchQuery) chips.push(["search", `Поиск: ${searchQuery}`]);
  if (selectedSpecialization !== "all") chips.push(["specialization", selectedSpecialization]);
  if (selectedStatus !== "all") chips.push(["status", selectedStatus === "active" ? "Активен" : "Неактивен"]);
  filterChips.innerHTML = chips.map(([key, label]) => `
    <span class="filter-chip">${escapeHtml(label)}<button type="button" data-remove-filter="${key}" aria-label="Удалить фильтр">×</button></span>
  `).join("");
}

async function loadDoctors() {
  lastHadFilters = hasActiveFilters();
  syncUrl();
  renderFilterChips();
  showSkeleton();

  try {
    const params = new URLSearchParams({ limit: "200" });
    if (searchQuery) params.set("search", searchQuery);
    if (selectedStatus !== "all") params.set("status", selectedStatus);
    const [doctorsData, servicesData] = await Promise.all([
      api(`/api/doctors?${params.toString()}`),
      api("/services")
    ]);
    doctors = Array.isArray(doctorsData) ? doctorsData : [];
    services = Array.isArray(servicesData) ? servicesData : [];
    refreshSpecializationFilter();
    render();
  } catch (e) {
    console.error("LOAD DOCTORS ERROR", e);

    // если ошибка — убираем скелетон и показываем пустое состояние
    list.innerHTML = "";
    if (emptyState) {
      window.MedUI?.showEmptyState?.(emptyState, {
        icon: "circle-alert",
        title: "Ошибка загрузки врачей",
        description: "Попробуйте обновить страницу."
      });
    }
    showToast("Не удалось загрузить врачей", "error");
  } finally {
    setLoaded();
  }
}

function getFiltered() {
  const query = window.MedData?.normalizeText?.(searchQuery) || searchQuery.toLowerCase();
  const filtered = doctors.filter((doctor) => {
    const availability = availabilityText(doctor);
    const searchable = window.MedData?.normalizeText?.([
      doctor.name,
      doctor.first_name,
      doctor.last_name,
      doctor.email,
      doctor.user_email,
      doctor.specialization,
      doctor.status,
      doctor.availability_status,
      availability,
      doctor.services
    ].join(" ")) || "";
    const matchesSearch = !query || searchable.includes(query);
    const matchesSpec = selectedSpecialization === "all" || String(doctor.specialization || "") === selectedSpecialization;
    const matchesStatus = selectedStatus === "all" || availabilityClass(doctor) === selectedStatus || (doctor.status || "active") === selectedStatus;
    return matchesSearch && matchesSpec && matchesStatus;
  });

  return window.MedData?.sortItems?.(filtered, sortState, {
    name: (doctor) => doctor.name || "",
    specialization: (doctor) => doctor.specialization || "",
    services: (doctor) => doctor.services || "",
    experience: (doctor) => doctor.experience || 0,
    salary: (doctor) => doctor.salary || 0,
    status: availabilityText,
    date: (doctor) => doctor.created_at || ""
  }) || filtered;
}

function refreshSpecializationFilter() {
  if (!specializationFilter) return;
  const current = selectedSpecialization || specializationFilter.value || "all";
  const specializations = Array.from(new Set(
    doctors.map((doctor) => String(doctor.specialization || "").trim()).filter(Boolean)
  )).sort((a, b) => a.localeCompare(b, "ru"));

  specializationFilter.innerHTML = '<option value="all">Все специализации</option>';
  specializations.forEach((specialization) => {
    const option = document.createElement("option");
    option.value = specialization;
    option.textContent = specialization;
    specializationFilter.appendChild(option);
  });

  specializationFilter.value = specializations.includes(current) ? current : "all";
  selectedSpecialization = specializationFilter.value;
}

function availabilityText(doctor) {
  if (doctor.availability_label) return doctor.availability_label;
  if ((doctor.status || "active") !== "active") return "Не работает";
  return doctor.is_active === false ? "Не работает" : "Работает";
}

function availabilityClass(doctor) {
  return (doctor.status || "active") === "active" &&
    doctor.is_active !== false &&
    (doctor.availability_status || "active") === "active"
    ? "active"
    : "inactive";
}

function serviceIdsFromInput(value) {
  return String(value || "")
    .split(",")
    .map((item) => Number(item.trim()))
    .filter((item) => Number.isInteger(item) && item > 0);
}

function showToast(message, type = "info") {
  window.MedUI?.showToast?.(message, type);
}

async function editAvailability(doctor) {
  const body = await openAvailabilityForm(doctor);
  if (!body) return;

  try {
    const updated = await api(`/api/doctors/${doctor.id}/availability`, {
      method: "PUT",
      body: JSON.stringify(body)
    });
    doctors = doctors.map((item) => item.id === updated.id ? { ...item, ...updated } : item);
    render();
    showToast("Доступность врача обновлена", "success");
  } catch (err) {
    console.error("UPDATE DOCTOR AVAILABILITY ERROR", err);
    showToast(err.message || "Ошибка при обновлении доступности врача", "error");
  }
}

function ensureAvailabilityModal() {
  if (availabilityModal) return;

  availabilityModal = document.createElement("div");
  availabilityModal.className = "modal-backdrop is-hidden";
  availabilityModal.id = "doctorAvailabilityModal";
  availabilityModal.innerHTML = `
    <form class="card modal-card" id="doctorAvailabilityForm" novalidate>
      <div class="modal-header">
        <div>
          <h3 id="availabilityTitle">Доступность врача</h3>
          <span>Статус влияет на запись пациентов к врачу.</span>
        </div>
        <button class="btn icon-btn" id="closeAvailabilityForm" type="button" title="Закрыть">
          <i data-lucide="x"></i>
        </button>
      </div>
      <label>
        Статус
        <select id="availabilityStatusInput" required>
          <option value="active">Работает</option>
          <option value="inactive">Не работает</option>
          <option value="vacation">Отпуск</option>
          <option value="sick_leave">Больничный</option>
        </select>
      </label>
      <label>
        Недоступен до
        <input id="availabilityUntilInput" type="date">
      </label>
      <label>
        Причина
        <textarea id="availabilityReasonInput" rows="3"></textarea>
      </label>
      <div class="form-message" id="availabilityMessage"></div>
      <div class="modal-actions">
        <button class="btn btn-secondary" id="cancelAvailabilityForm" type="button">Отмена</button>
        <button class="btn btn-primary" type="submit">
          <i data-lucide="save"></i>
          Сохранить
        </button>
      </div>
    </form>
  `;

  document.body.appendChild(availabilityModal);
  availabilityForm = document.getElementById("doctorAvailabilityForm");
  document.getElementById("closeAvailabilityForm")?.addEventListener("click", () => closeAvailabilityForm(null));
  document.getElementById("cancelAvailabilityForm")?.addEventListener("click", () => closeAvailabilityForm(null));
  availabilityModal.addEventListener("click", (event) => {
    if (event.target === availabilityModal) closeAvailabilityForm(null);
  });
}

function openAvailabilityForm(doctor) {
  ensureAvailabilityModal();
  editingAvailabilityDoctor = doctor;
  availabilityForm.reset();
  window.MedUI?.clearFormErrors?.(availabilityForm);
  document.getElementById("availabilityMessage").textContent = "";
  document.getElementById("availabilityTitle").textContent = `Доступность: ${doctor.name || "Врач"}`;
  document.getElementById("availabilityStatusInput").value = doctor.availability_status || doctor.status || "active";
  document.getElementById("availabilityUntilInput").value = doctor.inactive_until || "";
  document.getElementById("availabilityReasonInput").value = doctor.inactive_reason || "";
  availabilityModal.classList.remove("is-hidden");
  if (window.lucide) lucide.createIcons();

  return new Promise((resolve) => {
    availabilityForm.onsubmit = (event) => {
      event.preventDefault();
      const status = document.getElementById("availabilityStatusInput").value;
      const inactiveUntil = document.getElementById("availabilityUntilInput").value;
      const reason = document.getElementById("availabilityReasonInput").value.trim();
      const payload = {
        availability_status: status,
        is_active: status === "active",
        inactive_until: status === "active" ? "" : inactiveUntil,
        inactive_reason: status === "active" ? "" : reason
      };

      closeAvailabilityForm(payload);
      resolve(payload);
    };

    availabilityModal._resolveAvailability = resolve;
  });
}

function closeAvailabilityForm(value) {
  availabilityModal?.classList.add("is-hidden");
  editingAvailabilityDoctor = null;
  window.MedUI?.clearFormErrors?.(availabilityForm);
  const resolve = availabilityModal?._resolveAvailability;
  availabilityModal._resolveAvailability = null;
  if (value === null && resolve) resolve(null);
}

function render() {
  list.innerHTML = "";

  const data = getFiltered();

  if (!data.length) {
    window.MedUI?.showEmptyState?.(emptyState, {
      icon: searchQuery ? "search-x" : "user-round-plus",
      title: lastHadFilters ? "Врачи не найдены" : "Врачи пока не добавлены",
      description: lastHadFilters ? "Измените поиск или фильтры." : "Добавьте врача и привяжите услуги.",
      actionLabel: lastHadFilters ? "" : "Добавить врача",
      onAction: () => openDoctorForm()
    });
    return;
  }

  if (emptyState) emptyState.style.display = "none";

  data.forEach(d => {
    const row = document.createElement("div");
    row.className = "table-row";
    row.classList.add("interactive");
    row.dataset.doctorId = d.id;

    row.innerHTML = `
      <div class="service-left">
        <div class="service-icon icon-blue">
          <i data-lucide="user"></i>
        </div>

        <div class="service-info">
          <b>${escapeHtml(d.name)}</b>
          <span>${escapeHtml(d.email || "")}</span>
        </div>
      </div>

      <div class="category cat-blue">${escapeHtml(d.specialization || "—")}</div>

      <div class="services-cell" title="${escapeHtml(d.services || "Услуги не привязаны")}">
        ${escapeHtml(d.services || "Не привязаны")}
      </div>

      <div>${d.experience || 0} лет</div>

      <div>${money(d.salary)}</div>

      <div class="status ${availabilityClass(d)}">
        ${escapeHtml(availabilityText(d))}
      </div>

      <div class="actions">
        <button class="action-btn details" title="Детали">
          <i data-lucide="panel-right-open"></i>
        </button>
        <button class="action-btn edit" title="Редактировать">
          <i data-lucide="edit"></i>
        </button>
        <button class="action-btn availability" title="Доступность">
          <i data-lucide="calendar-off"></i>
        </button>
        <button class="action-btn delete" title="Удалить">
          <i data-lucide="trash"></i>
        </button>
      </div>
    `;

    row.addEventListener("click", () => {
      window.location.href = `/doctor-details.html?id=${encodeURIComponent(d.id)}`;
    });

    row.querySelector(".details").onclick = (e) => {
      e.stopPropagation();
      window.location.href = `/doctor-details.html?id=${encodeURIComponent(d.id)}`;
    };

    row.querySelector(".edit").onclick = async (e) => {
      e.stopPropagation();
      openDoctorForm(d);
    };

    row.querySelector(".availability").onclick = async (e) => {
      e.stopPropagation();
      await editAvailability(d);
    };

    row.querySelector(".delete").onclick = async (e) => {
      e.stopPropagation();

      const confirmed = await window.MedUI?.showConfirmModal?.({
        title: "Удалить врача?",
        description: `Врач ${d.name || "без имени"} будет удалён из справочника клиники.`,
        warning: "Связанные записи могут потерять врача. Действие может быть необратимым.",
        confirmText: "Удалить",
        cancelText: "Отмена",
        details: [
          { label: "Врач", value: d.name || "—" },
          { label: "Email", value: d.email || "—" },
          { label: "Специализация", value: d.specialization || "—" }
        ]
      });

      if (!confirmed) return;

      try {
        await api(`/api/doctors/${d.id}`, { method: "DELETE" });
        doctors = doctors.filter(item => item.id !== d.id);
        render();
        showToast("Удалено", "success");
      } catch (err) {
        console.error("DELETE DOCTOR ERROR", err);
        showToast(err.message || "Ошибка при удалении врача", "error");
      }
    };

    list.appendChild(row);
  });

  if (window.lucide && typeof lucide.createIcons === "function") {
    lucide.createIcons();
  }
  window.MedData?.updateSortIndicators?.(tableHeader, sortState);
}

// ===== ADD DOCTOR =====
function ensureDoctorModal() {
  if (doctorModal) return;

  doctorModal = document.createElement("div");
  doctorModal.className = "modal-backdrop is-hidden";
  doctorModal.id = "doctorFormModal";
  doctorModal.innerHTML = `
    <form class="card modal-card" id="doctorForm" novalidate>
      <div class="modal-header">
        <div>
          <h3 id="doctorFormTitle">Новый врач</h3>
          <span id="doctorFormSubtitle">Заполните профиль и привяжите услуги.</span>
        </div>
        <button class="btn icon-btn" id="closeDoctorForm" type="button" title="Закрыть">
          <i data-lucide="x"></i>
        </button>
      </div>

      <label>
        Имя и фамилия
        <input id="doctorNameInput" name="name" type="text" autocomplete="name" required>
      </label>
      <label>
        Email
        <input id="doctorEmailInput" name="email" type="email" autocomplete="email" required>
      </label>
      <label id="doctorPasswordField">
        Временный пароль
        <input id="doctorPasswordInput" name="password" type="text" autocomplete="new-password" value="doctor123">
      </label>
      <label>
        Специализация
        <input id="doctorSpecializationInput" name="specialization" type="text" required>
      </label>
      <label>
        Стаж, лет
        <input id="doctorExperienceInput" name="experience" type="number" min="0" max="80">
      </label>
      <label>
        Ставка
        <input id="doctorSalaryInput" name="salary" type="number" min="0" step="1">
      </label>
      <label>
        Статус
        <select id="doctorStatusInput" name="status">
          <option value="active">Активен</option>
          <option value="inactive">Неактивен</option>
        </select>
      </label>

      <fieldset class="settings-fieldset">
        <legend>Услуги врача</legend>
        <div class="checkbox-grid" id="doctorServicesGroup"></div>
      </fieldset>

      <div class="form-message" id="doctorFormMessage"></div>
      <div class="modal-actions">
        <button class="btn btn-secondary" id="cancelDoctorForm" type="button">Отмена</button>
        <button class="btn btn-primary" type="submit">
          <i data-lucide="save"></i>
          Сохранить
        </button>
      </div>
    </form>
  `;

  document.body.appendChild(doctorModal);
  doctorForm = document.getElementById("doctorForm");
  document.getElementById("closeDoctorForm")?.addEventListener("click", closeDoctorForm);
  document.getElementById("cancelDoctorForm")?.addEventListener("click", closeDoctorForm);
  doctorModal.addEventListener("click", (event) => {
    if (event.target === doctorModal) closeDoctorForm();
  });
  doctorForm.addEventListener("submit", submitDoctorForm);
}

function renderServiceCheckboxes(selected = []) {
  const selectedIds = new Set((selected || []).map((item) => String(item)));
  const group = document.getElementById("doctorServicesGroup");
  if (!group) return;

  if (!services.length) {
    group.innerHTML = '<span class="muted">Услуги пока не добавлены</span>';
    return;
  }

  group.innerHTML = services.map((service) => `
    <label>
      <input type="checkbox" value="${escapeHtml(service.id)}" ${selectedIds.has(String(service.id)) ? "checked" : ""}>
      ${escapeHtml(service.name || "Услуга")}
    </label>
  `).join("");
}

function openDoctorForm(doctor = null) {
  ensureDoctorModal();
  editingDoctor = doctor;
  doctorForm.reset();
  window.MedUI?.clearFormErrors?.(doctorForm);
  document.getElementById("doctorFormMessage").textContent = "";
  document.getElementById("doctorFormTitle").textContent = doctor ? "Редактировать врача" : "Новый врач";
  document.getElementById("doctorFormSubtitle").textContent = doctor
    ? "Данные врача подставлены автоматически."
    : "Создайте врача и временный пароль для входа.";
  document.getElementById("doctorNameInput").value = doctor?.name || "";
  document.getElementById("doctorEmailInput").value = doctor?.email || "";
  document.getElementById("doctorPasswordField").hidden = Boolean(doctor);
  document.getElementById("doctorPasswordInput").value = "doctor123";
  document.getElementById("doctorSpecializationInput").value = doctor?.specialization || "";
  document.getElementById("doctorExperienceInput").value = doctor?.experience ?? "";
  document.getElementById("doctorSalaryInput").value = doctor?.salary ?? "";
  document.getElementById("doctorStatusInput").value = doctor?.status || "active";
  renderServiceCheckboxes(doctor?.service_ids || []);
  doctorModal.classList.remove("is-hidden");
  window.setTimeout(() => document.getElementById("doctorNameInput")?.focus(), 30);
  if (window.lucide) lucide.createIcons();
}

function closeDoctorForm() {
  doctorModal?.classList.add("is-hidden");
  editingDoctor = null;
  window.MedUI?.clearFormErrors?.(doctorForm);
}

function doctorPayload() {
  const selectedServices = Array.from(document.querySelectorAll("#doctorServicesGroup input:checked"))
    .map((input) => Number(input.value))
    .filter((id) => Number.isInteger(id) && id > 0);

  return {
    name: document.getElementById("doctorNameInput").value.trim(),
    email: document.getElementById("doctorEmailInput").value.trim().toLowerCase(),
    password: document.getElementById("doctorPasswordInput").value.trim() || "doctor123",
    specialization: document.getElementById("doctorSpecializationInput").value.trim(),
    experience: Number(document.getElementById("doctorExperienceInput").value) || 0,
    salary: Number(document.getElementById("doctorSalaryInput").value) || 0,
    status: document.getElementById("doctorStatusInput").value,
    service_ids: selectedServices
  };
}

function validateDoctor(payload) {
  const errors = [];
  const namePattern = /^[A-Za-zА-Яа-яЁё]+(?:[ -][A-Za-zА-Яа-яЁё]+)*$/u;
  if (!namePattern.test(payload.name)) errors.push([document.getElementById("doctorNameInput"), "Имя может содержать только буквы, пробел и дефис"]);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) errors.push([document.getElementById("doctorEmailInput"), "Некорректный email"]);
  if (!editingDoctor) {
    const passwordError = passwordValidationError(payload.password);
    if (passwordError) errors.push([document.getElementById("doctorPasswordInput"), passwordError]);
  }
  if (!payload.specialization) errors.push([document.getElementById("doctorSpecializationInput"), "Введите специализацию"]);
  if (payload.experience < 0) errors.push([document.getElementById("doctorExperienceInput"), "Стаж должен быть числом"]);
  if (payload.salary < 0) errors.push([document.getElementById("doctorSalaryInput"), "Ставка должна быть числом"]);
  return errors;
}

function passwordValidationError(value) {
  if (!value) return "Пароль врача не может быть пустым";
  if (value.length < 6) return "Пароль врача минимум 6 символов";
  if (!/[A-Za-zА-Яа-яЁё]/u.test(value) || !/\d/.test(value)) {
    return "Пароль врача должен содержать букву и цифру";
  }
  return "";
}

async function submitDoctorForm(event) {
  event.preventDefault();

  const submit = doctorForm.querySelector("button[type='submit']");
  const message = document.getElementById("doctorFormMessage");
  const payload = doctorPayload();
  const errors = validateDoctor(payload);
  window.MedUI?.clearFormErrors?.(doctorForm);
  message.textContent = "";

  if (errors.length) {
    errors.forEach(([field, text]) => window.MedUI?.showFieldError?.(field, text));
    showToast("Проверьте поля формы", "warning");
    return;
  }

  window.MedUI?.setButtonLoading?.(submit, true, "Сохранение...");

  try {
    const wasEditing = Boolean(editingDoctor);
    const saved = await api(wasEditing ? `/api/doctors/${editingDoctor.id}` : "/api/doctors", {
      method: wasEditing ? "PUT" : "POST",
      body: JSON.stringify(payload)
    });

    doctors = wasEditing
      ? doctors.map((item) => item.id === saved.id ? saved : item)
      : [saved, ...doctors];

    closeDoctorForm();
    render();
    showToast(wasEditing ? "Врач сохранён" : "Врач добавлен", "success");
  } catch (error) {
    console.error("SAVE DOCTOR ERROR", error);
    message.textContent = error.message || "Не удалось сохранить врача";
    showToast(error.message || "Не удалось сохранить врача", "error");
  } finally {
    window.MedUI?.setButtonLoading?.(submit, false);
  }
}

function addDoctor() {
  openDoctorForm();
}

window.addDoctor = addDoctor;

const addDoctorBtn = document.getElementById("addDoctorBtn");
if (addDoctorBtn) addDoctorBtn.addEventListener("click", addDoctor);

if (searchInput) {
  const runSearch = window.MedData?.debounce?.(() => loadDoctors(), 380) || loadDoctors;
  searchInput.addEventListener("input", e => {
    searchQuery = e.target.value.trim();
    runSearch();
  });
}

specializationFilter?.addEventListener("change", (event) => {
  selectedSpecialization = event.target.value;
  renderFilterChips();
  render();
});

statusFilter?.addEventListener("change", (event) => {
  selectedStatus = event.target.value;
  loadDoctors();
});

applyFiltersBtn?.addEventListener("click", loadDoctors);
resetFiltersBtn?.addEventListener("click", () => {
  searchQuery = "";
  selectedSpecialization = "all";
  selectedStatus = "all";
  if (searchInput) searchInput.value = "";
  if (specializationFilter) specializationFilter.value = "all";
  if (statusFilter) statusFilter.value = "all";
  loadDoctors();
});
filterChips?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-filter]");
  if (!button) return;
  if (button.dataset.removeFilter === "search") {
    searchQuery = "";
    if (searchInput) searchInput.value = "";
  }
  if (button.dataset.removeFilter === "specialization") {
    selectedSpecialization = "all";
    if (specializationFilter) specializationFilter.value = "all";
  }
  if (button.dataset.removeFilter === "status") {
    selectedStatus = "all";
    if (statusFilter) statusFilter.value = "all";
  }
  loadDoctors();
});

window.MedData?.bindSortHeaders?.(tableHeader, sortState, render);

window.addEventListener("medsecure:settings", render);
const initialParams = new URLSearchParams(window.location.search);
searchQuery = initialParams.get("search") || "";
selectedSpecialization = initialParams.get("specialization") || "all";
selectedStatus = initialParams.get("status") || "all";
if (searchInput) searchInput.value = searchQuery;
if (statusFilter) statusFilter.value = ["active", "inactive"].includes(selectedStatus) ? selectedStatus : "all";
selectedStatus = statusFilter?.value || "all";
loadDoctors();

if (new URLSearchParams(window.location.search).get("action") === "add") {
  window.setTimeout(() => openDoctorForm(), 220);
}
