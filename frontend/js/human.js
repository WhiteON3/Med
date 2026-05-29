document.addEventListener("DOMContentLoaded", () => {
  if (!window.requireRole?.("admin")) return;

  const token = localStorage.getItem("token");

  if (!token) {
    window.location.href = "/login.html";
    return;
  }

  const payload = window.AuthGuard?.getUser?.();
  if (!payload || payload.role !== "admin") {
    logout();
    return;
  }

  const list = document.getElementById("patientsList");
  const emptyState = document.getElementById("emptyState");
  const searchInput = document.getElementById("search");
  const statusFilter = document.getElementById("statusFilter");
  const applyFiltersBtn = document.getElementById("applyPatientFilters");
  const resetFiltersBtn = document.getElementById("resetPatientFilters");
  const filterChips = document.getElementById("patientFilterChips");
  const addPatientBtn = document.getElementById("addPatientBtn");
  const userNameEl = document.getElementById("userName");
  const userEmailEl = document.getElementById("userEmail");
  const tableHeader = document.querySelector(".patients-page .table-header");

  let patients = [];
  let searchQuery = "";
  let selectedStatus = "all";
  let lastHadFilters = false;
  const sortState = { key: "name", direction: "asc" };
  let patientModal = null;
  let patientForm = null;
  let editingPatient = null;

  if (userNameEl) userNameEl.textContent = payload.name || "Администратор";
  if (userEmailEl) userEmailEl.textContent = payload.email || "";

  function logout() {
    if (window.AuthGuard) {
      window.AuthGuard.logout();
      return;
    }

    localStorage.removeItem("token");
    localStorage.removeItem("role");
    localStorage.removeItem("user");
    window.location.href = "/login.html";
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
        ...(options.headers || {})
      }
    });

    if (res.status === 401 || res.status === 403) {
      logout();
      return [];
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

  function setEmpty(title, description = "Здесь появится информация после добавления.", icon = "user-x") {
    if (!emptyState) return;

    window.MedUI?.showEmptyState?.(emptyState, {
      icon,
      title,
      description,
      actionLabel: patients.length ? "" : "Добавить пациента",
      onAction: openPatientForm
    });
  }

  function showLoading() {
    window.MedUI?.showSkeleton?.(list, 5);
    searchInput?.closest(".search")?.classList.add("is-searching");
    if (applyFiltersBtn) applyFiltersBtn.disabled = true;
    if (resetFiltersBtn) resetFiltersBtn.disabled = true;
  }

  function setLoaded() {
    searchInput?.closest(".search")?.classList.remove("is-searching");
    if (applyFiltersBtn) applyFiltersBtn.disabled = false;
    if (resetFiltersBtn) resetFiltersBtn.disabled = false;
  }

  function hasActiveFilters() {
    return Boolean(searchQuery || selectedStatus !== "all");
  }

  function syncUrl() {
    const params = new URLSearchParams(window.location.search);
    if (searchQuery) params.set("search", searchQuery);
    else params.delete("search");
    if (selectedStatus !== "all") params.set("status", selectedStatus);
    else params.delete("status");
    const query = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }

  function renderFilterChips() {
    if (!filterChips) return;

    const chips = [];
    if (searchQuery) chips.push(["search", `Поиск: ${searchQuery}`]);
    if (selectedStatus !== "all") {
      chips.push(["status", selectedStatus === "active" ? "Активен" : "Неактивен"]);
    }

    filterChips.innerHTML = chips.map(([key, label]) => `
      <span class="filter-chip">${escapeHtml(label)}<button type="button" data-remove-filter="${key}" aria-label="Удалить фильтр">×</button></span>
    `).join("");
  }

  async function loadPatients() {
    lastHadFilters = hasActiveFilters();
    syncUrl();
    renderFilterChips();
    showLoading();

    try {
      const params = new URLSearchParams({ limit: "200" });
      if (searchQuery) params.set("search", searchQuery);
      if (selectedStatus !== "all") params.set("status", selectedStatus);
      const data = await api(`/api/patients?${params.toString()}`);
      patients = Array.isArray(data) ? data : [];
      render();
    } catch (e) {
      console.error("LOAD PATIENTS ERROR", e);
      if (list) list.innerHTML = "";
      setEmpty("Ошибка загрузки пациентов", e.message || "Попробуйте обновить страницу.", "circle-alert");
      window.MedUI?.showToast?.(e.message || "Не удалось загрузить пациентов", "error");
    } finally {
      setLoaded();
    }
  }

  function getDisplayName(patient) {
    const name = (patient.name || patient.user_name || "").trim();
    if (name) return name;
    if (patient.email) return patient.email.split("@")[0];
    return "Без имени";
  }

  function getStatus(patient) {
    return patient.status === "inactive" ? "inactive" : "active";
  }

  function getFiltered() {
    const query = window.MedData?.normalizeText?.(searchQuery) || searchQuery.toLowerCase();

    const filtered = patients.filter((patient) => {
      const searchable = window.MedData?.normalizeText?.([
        getDisplayName(patient),
        patient.first_name,
        patient.last_name,
        patient.email,
        patient.phone,
        patient.diagnosis
      ].join(" ")) || "";
      const status = getStatus(patient);

      const matchesSearch = !query || searchable.includes(query);
      const matchesStatus = selectedStatus === "all" || status === selectedStatus;

      return matchesSearch && matchesStatus;
    });

    return window.MedData?.sortItems?.(filtered, sortState, {
      name: getDisplayName,
      email: (patient) => patient.email || "",
      age: (patient) => patient.age || 0,
      id: (patient) => patient.patient_id || patient.id || patient.user_id || 0,
      status: getStatus,
      date: (patient) => patient.created_at || ""
    }) || filtered;
  }

  function render() {
    if (!list) return;

    list.innerHTML = "";

    const data = getFiltered();

    if (!data.length) {
      setEmpty(
        lastHadFilters ? "Пациенты не найдены" : "Пациенты пока не добавлены",
        lastHadFilters ? "Измените поиск или фильтр статуса." : "Добавьте пациента, когда пользователь уже зарегистрирован как patient.",
        lastHadFilters ? "search-x" : "user-plus"
      );
      return;
    }

    if (emptyState) emptyState.style.display = "none";

    data.forEach((patient) => {
      const row = document.createElement("div");
      const status = getStatus(patient);
      const statusText = status === "inactive" ? "Неактивен" : "Активен";
      const patientId = patient.patient_id || patient.id || patient.user_id || "—";
      const detailsId = patient.patient_id || patient.id || patient.user_id;

      row.className = "table-row";
      row.classList.add("interactive");
      row.dataset.patientId = detailsId || "";
      row.innerHTML = `
        <div class="service-left">
          <div class="service-icon icon-blue">
            <i data-lucide="user"></i>
          </div>
          <div class="service-info">
            <b>${escapeHtml(getDisplayName(patient))}</b>
            <span>${escapeHtml(patient.email || "")}</span>
          </div>
        </div>
        <div class="email-cell">${escapeHtml(patient.email || "—")}</div>
        <div>${escapeHtml(patient.age || "—")}</div>
        <div>#${escapeHtml(patientId)}</div>
        <div class="status ${status}">${statusText}</div>
        <div class="actions">
          <button class="action-btn" type="button" data-action="details" data-id="${escapeHtml(detailsId || "")}" title="Открыть детали" aria-label="Открыть детали пациента">
            <i data-lucide="panel-right-open"></i>
          </button>
          <button class="action-btn edit" type="button" data-action="edit" data-id="${escapeHtml(patientId)}" title="Редактировать" aria-label="Редактировать пациента">
            <i data-lucide="edit-3"></i>
          </button>
          <button class="action-btn" data-href="/payments.html?patient_id=${encodeURIComponent(patientId)}" title="Создать платёж">
            <i data-lucide="receipt"></i>
          </button>
          <button class="action-btn delete" type="button" data-action="delete" data-id="${escapeHtml(patientId)}" ${patient.patient_id ? "" : "disabled"} title="Удалить" aria-label="Удалить пациента">
            <i data-lucide="trash-2"></i>
          </button>
        </div>
      `;

      row.addEventListener("click", () => {
        if (detailsId) window.location.href = `/patient-details.html?id=${encodeURIComponent(detailsId)}`;
      });

      row.querySelector("[data-action='details']")?.addEventListener("click", (event) => {
        event.stopPropagation();
        if (detailsId) window.location.href = `/patient-details.html?id=${encodeURIComponent(detailsId)}`;
      });

      row.querySelector("[data-action='edit']")?.addEventListener("click", (event) => {
        event.stopPropagation();
        openPatientForm(patient);
      });

      row.querySelector("[data-action='delete']")?.addEventListener("click", async (event) => {
        event.stopPropagation();
        await deletePatient(patient);
      });

      list.appendChild(row);
    });

    if (window.lucide) lucide.createIcons();
    window.MedData?.updateSortIndicators?.(tableHeader, sortState);
  }

  function setActiveSidebar() {
    const links = document.querySelectorAll(".menu-item");
    const currentPath = window.location.pathname;

    links.forEach((link) => {
      const href = link.getAttribute("href");
      if (!href || href === "#") return;

      const linkPath = new URL(link.href).pathname;
      link.classList.toggle("active", linkPath === currentPath);
    });
  }

  if (searchInput) {
    const runSearch = window.MedData?.debounce?.(() => loadPatients(), 380) || loadPatients;
    searchInput.addEventListener("input", (e) => {
      searchQuery = e.target.value.trim();
      runSearch();
    });
  }

  if (statusFilter) {
    statusFilter.addEventListener("change", (e) => {
      selectedStatus = e.target.value;
      loadPatients();
    });
  }

  applyFiltersBtn?.addEventListener("click", loadPatients);
  resetFiltersBtn?.addEventListener("click", () => {
    searchQuery = "";
    selectedStatus = "all";
    if (searchInput) searchInput.value = "";
    if (statusFilter) statusFilter.value = "all";
    loadPatients();
  });
  filterChips?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-filter]");
    if (!button) return;
    if (button.dataset.removeFilter === "search") {
      searchQuery = "";
      if (searchInput) searchInput.value = "";
    }
    if (button.dataset.removeFilter === "status") {
      selectedStatus = "all";
      if (statusFilter) statusFilter.value = "all";
    }
    loadPatients();
  });

  addPatientBtn?.addEventListener("click", () => openPatientForm());
  window.MedData?.bindSortHeaders?.(tableHeader, sortState, render);

  function ensurePatientModal() {
    if (patientModal) return;

    patientModal = document.createElement("div");
    patientModal.className = "modal-backdrop is-hidden";
    patientModal.id = "patientFormModal";
    patientModal.innerHTML = `
      <form class="card modal-card" id="patientForm" novalidate>
        <div class="modal-header">
          <div>
            <h3 id="patientFormTitle">Новый пациент</h3>
            <span id="patientFormSubtitle">Пациент должен уже иметь аккаунт с ролью patient.</span>
          </div>
          <button class="btn icon-btn" id="closePatientForm" type="button" title="Закрыть">
            <i data-lucide="x"></i>
          </button>
        </div>

        <label>
          Имя и фамилия
          <input id="patientNameInput" name="name" type="text" autocomplete="name" required>
        </label>
        <label>
          Email
          <input id="patientEmailInput" name="email" type="email" autocomplete="email" required>
        </label>
        <label>
          Возраст
          <input id="patientAgeInput" name="age" type="number" min="0" max="130">
        </label>
        <label>
          Диагноз
          <input id="patientDiagnosisInput" name="diagnosis" type="text">
        </label>
        <label>
          Заметки
          <textarea id="patientNotesInput" name="notes" rows="4"></textarea>
        </label>
        <label id="patientStatusField">
          Статус
          <select id="patientStatusInput" name="status">
            <option value="active">Активен</option>
            <option value="inactive">Неактивен</option>
          </select>
        </label>

        <div class="form-message" id="patientFormMessage"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" id="cancelPatientForm" type="button">Отмена</button>
          <button class="btn btn-primary" type="submit">
            <i data-lucide="save"></i>
            Сохранить
          </button>
        </div>
      </form>
    `;

    document.body.appendChild(patientModal);
    patientForm = document.getElementById("patientForm");
    document.getElementById("closePatientForm")?.addEventListener("click", closePatientForm);
    document.getElementById("cancelPatientForm")?.addEventListener("click", closePatientForm);
    patientModal.addEventListener("click", (event) => {
      if (event.target === patientModal) closePatientForm();
    });
    patientForm.addEventListener("submit", submitPatientForm);
  }

  function openPatientForm(patient = null) {
    ensurePatientModal();
    editingPatient = patient;
    patientForm.reset();
    window.MedUI?.clearFormErrors?.(patientForm);
    document.getElementById("patientFormMessage").textContent = "";
    document.getElementById("patientFormTitle").textContent = patient ? "Редактировать пациента" : "Новый пациент";
    document.getElementById("patientFormSubtitle").textContent = patient
      ? "Данные подставлены из карточки пациента."
      : "Укажите email уже зарегистрированного пациента.";
    document.getElementById("patientNameInput").value = patient ? getDisplayName(patient) : "";
    document.getElementById("patientEmailInput").value = patient?.email || "";
    document.getElementById("patientEmailInput").readOnly = Boolean(patient);
    document.getElementById("patientAgeInput").value = patient?.age || "";
    document.getElementById("patientDiagnosisInput").value = patient?.diagnosis || "";
    document.getElementById("patientNotesInput").value = patient?.notes || "";
    document.getElementById("patientStatusInput").value = getStatus(patient || {});
    document.getElementById("patientStatusField").hidden = !patient;
    patientModal.classList.remove("is-hidden");
    window.setTimeout(() => document.getElementById("patientNameInput")?.focus(), 30);
    if (window.lucide) lucide.createIcons();
  }

  function closePatientForm() {
    patientModal?.classList.add("is-hidden");
    editingPatient = null;
    window.MedUI?.clearFormErrors?.(patientForm);
  }

  function patientPayload() {
    return {
      name: document.getElementById("patientNameInput").value.trim(),
      email: document.getElementById("patientEmailInput").value.trim().toLowerCase(),
      age: document.getElementById("patientAgeInput").value ? Number(document.getElementById("patientAgeInput").value) : null,
      diagnosis: document.getElementById("patientDiagnosisInput").value.trim(),
      notes: document.getElementById("patientNotesInput").value.trim(),
      status: document.getElementById("patientStatusInput").value
    };
  }

  function validatePatient(payload) {
    const errors = [];
    const namePattern = /^[A-Za-zА-Яа-яЁё]+(?:[ -][A-Za-zА-Яа-яЁё]+)*$/u;
    if (!namePattern.test(payload.name)) {
      errors.push([document.getElementById("patientNameInput"), "Имя может содержать только буквы, пробел и дефис"]);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) errors.push([document.getElementById("patientEmailInput"), "Некорректный email"]);
    if (payload.age !== null && (!Number.isFinite(payload.age) || payload.age < 0 || payload.age > 130)) {
      errors.push([document.getElementById("patientAgeInput"), "Возраст должен быть числом"]);
    }
    return errors;
  }

  async function submitPatientForm(event) {
    event.preventDefault();

    const submit = patientForm.querySelector("button[type='submit']");
    const message = document.getElementById("patientFormMessage");
    const payload = patientPayload();
    const errors = validatePatient(payload);
    window.MedUI?.clearFormErrors?.(patientForm);
    message.textContent = "";

    if (errors.length) {
      errors.forEach(([field, text]) => window.MedUI?.showFieldError?.(field, text));
      window.MedUI?.showToast?.("Проверьте поля формы", "warning");
      return;
    }

    window.MedUI?.setButtonLoading?.(submit, true, "Сохранение...");

    try {
      const id = editingPatient?.patient_id || editingPatient?.id;
      const saved = await api(id ? `/api/patients/${id}` : "/api/patients", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify(payload)
      });

      if (id) {
        patients = patients.map((item) => {
          const itemId = item.patient_id || item.id;
          return String(itemId) === String(id) ? { ...item, ...saved, patient_id: saved.id || item.patient_id } : item;
        });
      } else {
        patients = [{ ...saved, patient_id: saved.id }, ...patients];
      }

      closePatientForm();
      render();
      window.MedUI?.showToast?.(id ? "Пациент сохранён" : "Пациент добавлен", "success");
    } catch (error) {
      console.error("SAVE PATIENT ERROR", error);
      message.textContent = error.message || "Не удалось сохранить пациента";
      window.MedUI?.showToast?.(error.message || "Не удалось сохранить пациента", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(submit, false);
    }
  }

  async function deletePatient(patient) {
    const id = patient.patient_id || patient.id;
    if (!id) {
      window.MedUI?.showToast?.("У пациента нет отдельной карточки для удаления", "warning");
      return;
    }

    const confirmed = await window.MedUI?.showConfirmModal?.({
      title: "Удалить пациента?",
      description: `Пациент ${getDisplayName(patient)} будет удалён из списка пациентов.`,
      warning: "Связанные записи могут потерять ссылку на пациента. Действие может быть необратимым.",
      confirmText: "Удалить",
      cancelText: "Отмена",
      details: [
        { label: "Пациент", value: getDisplayName(patient) },
        { label: "Email", value: patient.email || "—" }
      ]
    });

    if (!confirmed) return;

    try {
      await api(`/api/patients/${id}`, { method: "DELETE" });
      patients = patients.filter((item) => String(item.patient_id || item.id) !== String(id));
      render();
      window.MedUI?.showToast?.("Удалено", "success");
    } catch (error) {
      console.error("DELETE PATIENT ERROR", error);
      window.MedUI?.showToast?.(error.message || "Не удалось удалить пациента", "error");
    }
  }

  const logoutBtn = document.getElementById("logout");
  if (logoutBtn) logoutBtn.addEventListener("click", logout);

  if (window.lucide) lucide.createIcons();
  setActiveSidebar();
  const initialParams = new URLSearchParams(window.location.search);
  searchQuery = initialParams.get("search") || "";
  selectedStatus = initialParams.get("status") || "all";
  if (searchInput) searchInput.value = searchQuery;
  if (statusFilter) statusFilter.value = ["active", "inactive"].includes(selectedStatus) ? selectedStatus : "all";
  selectedStatus = statusFilter?.value || "all";
  loadPatients();

  if (new URLSearchParams(window.location.search).get("action") === "add") {
    window.setTimeout(() => openPatientForm(), 120);
  }
});
