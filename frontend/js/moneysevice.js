(function () {
  "use strict";

  const DEFAULT_CATEGORIES = [
    "Консультации",
    "Диагностика",
    "Анализы",
    "Стоматология",
    "Кардиология",
    "Неврология",
    "Хирургия",
    "Офтальмология",
    "ЛОР",
    "Дерматология",
    "Эндокринология",
    "Гастроэнтерология",
    "Терапия",
    "Педиатрия",
    "Процедуры",
    "Документы"
  ];

  const CURRENCIES = ["RUB", "USD", "EUR"];
  const STATUS_OPTIONS = [
    ["active", "Активна"],
    ["inactive", "Неактивна"]
  ];
  const FALLBACK_RATES = { EUR: 1, RUB: 100, USD: 1.08 };
  const RATE_CACHE_KEY = "medsecure.serviceRates.v1";
  const DISPLAY_CURRENCY_KEY = "medsecure.services.displayCurrency";
  const RATE_URL = "";

  const state = {
    services: [],
    rates: { ...FALLBACK_RATES },
    ratesSource: "fallback",
    selectedCurrency: "RUB",
    search: "",
    category: "",
    status: "",
    page: 1,
    perPage: 7,
    sort: { key: "name", direction: "asc" },
    editingService: null,
    drawerService: null
  };

  let els = {};

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.requireRole?.("admin")) return;

    cacheElements();
    state.selectedCurrency = getInitialCurrency();
    applyInitialFilters();
    fillStaticSelects();
    bindEvents();
    loadPage();
  });

  function cacheElements() {
    els = {
      list: document.getElementById("servicesList"),
      empty: document.getElementById("emptyState"),
      search: document.getElementById("searchService"),
      categoryFilter: document.getElementById("categoryFilter"),
      statusFilter: document.getElementById("statusFilter"),
      displayCurrency: document.getElementById("displayCurrency"),
      addBtn: document.getElementById("addServiceBtn"),
      pagination: document.getElementById("pagination"),
      total: document.getElementById("servicesTotal"),
      active: document.getElementById("servicesActive"),
      ratesStatus: document.getElementById("ratesStatus"),
      toast: document.getElementById("serviceToast"),
      applyFilters: document.getElementById("applyServiceFilters"),
      resetFilters: document.getElementById("resetServiceFilters"),
      filterChips: document.getElementById("serviceFilterChips"),
      formModal: document.getElementById("serviceFormModal"),
      form: document.getElementById("serviceForm"),
      formTitle: document.getElementById("serviceFormTitle"),
      formSubtitle: document.getElementById("serviceFormSubtitle"),
      formError: document.getElementById("serviceFormError"),
      closeForm: document.getElementById("closeServiceFormBtn"),
      cancelForm: document.getElementById("cancelServiceFormBtn"),
      serviceId: document.getElementById("serviceId"),
      serviceName: document.getElementById("serviceName"),
      serviceCategory: document.getElementById("serviceCategory"),
      serviceDescription: document.getElementById("serviceDescription"),
      serviceRequirements: document.getElementById("serviceRequirements"),
      serviceSuitableFor: document.getElementById("serviceSuitableFor"),
      serviceProcess: document.getElementById("serviceProcess"),
      servicePreparation: document.getElementById("servicePreparation"),
      servicePrice: document.getElementById("servicePrice"),
      serviceCurrency: document.getElementById("serviceCurrency"),
      serviceDuration: document.getElementById("serviceDuration"),
      serviceStatus: document.getElementById("serviceStatus"),
      drawerBackdrop: document.getElementById("serviceDrawerBackdrop"),
      drawer: document.getElementById("serviceDrawer"),
      drawerTitle: document.getElementById("drawerServiceTitle"),
      drawerCategory: document.getElementById("drawerServiceCategory"),
      drawerContent: document.getElementById("serviceDrawerContent"),
      drawerActions: document.getElementById("serviceDrawerActions"),
      closeDrawer: document.getElementById("closeServiceDrawerBtn"),
      tableHeader: document.querySelector(".services-page .table-header")
    };
  }

  function getInitialCurrency() {
    const saved = localStorage.getItem(DISPLAY_CURRENCY_KEY);
    if (CURRENCIES.includes(saved)) return saved;

    const settingsCurrency = window.MedSettings?.get?.().currency;
    return CURRENCIES.includes(settingsCurrency) ? settingsCurrency : "RUB";
  }

  function fillStaticSelects() {
    fillSelect(els.displayCurrency, CURRENCIES.map((currency) => [currency, currency]));
    els.displayCurrency.value = state.selectedCurrency;

    fillSelect(els.statusFilter, [["", "Все статусы"], ...STATUS_OPTIONS]);
    fillSelect(els.serviceCurrency, CURRENCIES.map((currency) => [currency, currency]));
    fillSelect(els.serviceStatus, STATUS_OPTIONS);
    refreshCategoryOptions();
    if (els.search) els.search.value = state.search;
    if (els.statusFilter) els.statusFilter.value = state.status || "";
  }

  function applyInitialFilters() {
    const params = new URLSearchParams(window.location.search);
    state.search = params.get("search") || "";
    state.category = params.get("category") || "";
    state.status = params.get("status") || "";
  }

  function refreshCategoryOptions() {
    const dbCategories = Array.from(new Set(
      state.services.map((service) => service.category).filter(Boolean)
    )).sort(categorySort);
    const formCategories = Array.from(new Set([...DEFAULT_CATEGORIES, ...dbCategories])).sort(categorySort);

    fillSelect(els.categoryFilter, [["", "Все категории"], ...dbCategories.map((category) => [category, category])]);
    els.categoryFilter.value = dbCategories.includes(state.category) ? state.category : "";

    fillSelect(els.serviceCategory, formCategories.map((category) => [category, category]));
  }

  function categorySort(a, b) {
    const aIndex = DEFAULT_CATEGORIES.indexOf(a);
    const bIndex = DEFAULT_CATEGORIES.indexOf(b);
    if (aIndex !== -1 || bIndex !== -1) {
      return (aIndex === -1 ? 999 : aIndex) - (bIndex === -1 ? 999 : bIndex);
    }
    return String(a).localeCompare(String(b), "ru");
  }

  function fillSelect(select, options) {
    if (!select) return;
    select.innerHTML = "";
    options.forEach(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.appendChild(option);
    });
  }

  function bindEvents() {
    els.search?.addEventListener("input", debounce((event) => {
      state.search = event.target.value.trim();
      state.page = 1;
      loadServices();
    }, 380));

    els.categoryFilter?.addEventListener("change", (event) => {
      state.category = event.target.value;
      state.page = 1;
      loadServices();
    });

    els.statusFilter?.addEventListener("change", (event) => {
      state.status = event.target.value;
      state.page = 1;
      loadServices();
    });

    els.displayCurrency?.addEventListener("change", (event) => {
      state.selectedCurrency = event.target.value;
      localStorage.setItem(DISPLAY_CURRENCY_KEY, state.selectedCurrency);
      render();
      showToast(`Валюта отображения: ${state.selectedCurrency}`);
    });

    els.addBtn?.addEventListener("click", () => openForm());
    els.applyFilters?.addEventListener("click", loadServices);
    els.resetFilters?.addEventListener("click", resetFilters);
    els.filterChips?.addEventListener("click", onFilterChipClick);
    els.closeForm?.addEventListener("click", closeForm);
    els.cancelForm?.addEventListener("click", closeForm);
    els.formModal?.addEventListener("click", (event) => {
      if (event.target === els.formModal) closeForm();
    });
    els.form?.addEventListener("submit", submitForm);

    els.list?.addEventListener("click", onServiceAction);
    els.pagination?.addEventListener("click", onPagination);

    els.closeDrawer?.addEventListener("click", closeDrawer);
    els.drawerBackdrop?.addEventListener("click", (event) => {
      if (event.target === els.drawerBackdrop) closeDrawer();
    });
    els.drawerActions?.addEventListener("click", onDrawerAction);
    window.MedData?.bindSortHeaders?.(els.tableHeader, state.sort, render);

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (!els.formModal.hidden) closeForm();
      if (!els.drawerBackdrop.hidden) closeDrawer();
    });
  }

  async function loadPage() {
    showSkeleton();
    await loadCurrencyRates();
    await loadServices();
  }

  async function loadServices() {
    syncUrl();
    renderFilterChips();
    setFilterLoading(true);
    try {
      const params = new URLSearchParams({ limit: "300" });
      if (state.search) params.set("search", state.search);
      if (state.category) params.set("category", state.category);
      if (state.status) params.set("status", state.status);
      const data = await api(`/services?${params.toString()}`);
      state.services = Array.isArray(data) ? data : [];
      refreshCategoryOptions();
      render();
      if (new URLSearchParams(window.location.search).get("action") === "add") {
        window.history.replaceState({}, "", window.location.pathname);
        window.setTimeout(() => openForm(), 80);
      }
    } catch (err) {
      console.error("LOAD SERVICES ERROR:", err);
      state.services = [];
      renderError("Не удалось загрузить услуги");
    } finally {
      setFilterLoading(false);
    }
  }

  function setFilterLoading(loading) {
    els.search?.closest(".search")?.classList.toggle("is-searching", loading);
    if (els.applyFilters) els.applyFilters.disabled = loading;
    if (els.resetFilters) els.resetFilters.disabled = loading;
  }

  function syncUrl() {
    const params = new URLSearchParams(window.location.search);
    if (state.search) params.set("search", state.search);
    else params.delete("search");
    if (state.category) params.set("category", state.category);
    else params.delete("category");
    if (state.status) params.set("status", state.status);
    else params.delete("status");
    const query = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }

  function renderFilterChips() {
    if (!els.filterChips) return;
    const chips = [];
    if (state.search) chips.push(["search", `Поиск: ${state.search}`]);
    if (state.category) chips.push(["category", state.category]);
    if (state.status) chips.push(["status", statusLabel(state.status)]);
    els.filterChips.innerHTML = chips.map(([key, label]) => `
      <span class="filter-chip">${escapeHtml(label)}<button type="button" data-remove-filter="${key}" aria-label="Удалить фильтр">×</button></span>
    `).join("");
  }

  function resetFilters() {
    state.search = "";
    state.category = "";
    state.status = "";
    state.page = 1;
    if (els.search) els.search.value = "";
    if (els.categoryFilter) els.categoryFilter.value = "";
    if (els.statusFilter) els.statusFilter.value = "";
    loadServices();
  }

  function onFilterChipClick(event) {
    const button = event.target.closest("[data-remove-filter]");
    if (!button) return;
    if (button.dataset.removeFilter === "search") {
      state.search = "";
      if (els.search) els.search.value = "";
    }
    if (button.dataset.removeFilter === "category") {
      state.category = "";
      if (els.categoryFilter) els.categoryFilter.value = "";
    }
    if (button.dataset.removeFilter === "status") {
      state.status = "";
      if (els.statusFilter) els.statusFilter.value = "";
    }
    state.page = 1;
    loadServices();
  }

  async function loadCurrencyRates() {
    if (!RATE_URL) {
      const cached = readRatesCache();
      state.rates = cached?.rates || { ...FALLBACK_RATES };
      state.ratesSource = cached ? "кэш" : "fallback";
      updateRatesStatus();
      return;
    }

    try {
      const response = await fetch(RATE_URL, { cache: "no-store" });
      if (!response.ok) throw new Error(`Currency API ${response.status}`);

      const payload = await response.json();
      const rates = normalizeRates(payload);
      state.rates = rates;
      const ratesDate = Array.isArray(payload) ? payload[0]?.date : payload.date;
      state.ratesSource = ratesDate ? `Frankfurter ${ratesDate}` : "Frankfurter";

      localStorage.setItem(RATE_CACHE_KEY, JSON.stringify({
        rates,
        source: state.ratesSource,
        fetchedAt: new Date().toISOString()
      }));
    } catch (err) {
      console.warn("CURRENCY RATES FALLBACK:", err.message);
      const cached = readRatesCache();
      if (cached) {
        state.rates = cached.rates;
        state.ratesSource = "кэш";
        showToast("Курсы валют недоступны, использую сохранённые");
      } else {
        state.rates = { ...FALLBACK_RATES };
        state.ratesSource = "fallback";
        showToast("Курсы валют недоступны, использую fallback");
      }
    } finally {
      updateRatesStatus();
    }
  }

  function normalizeRates(payload) {
    if (Array.isArray(payload)) {
      const rates = payload.reduce((acc, item) => {
        if (item?.quote && Number.isFinite(Number(item.rate))) {
          acc[item.quote] = Number(item.rate);
        }
        return acc;
      }, { EUR: 1 });

      if (!Number.isFinite(rates.RUB) || !Number.isFinite(rates.USD)) {
        throw new Error("Currency API returned incomplete rates");
      }

      return rates;
    }

    const rates = {
      EUR: 1,
      RUB: Number(payload?.rates?.RUB),
      USD: Number(payload?.rates?.USD)
    };

    if (!Number.isFinite(rates.RUB) || !Number.isFinite(rates.USD)) {
      throw new Error("Currency API returned incomplete rates");
    }

    return rates;
  }

  function readRatesCache() {
    try {
      const cached = JSON.parse(localStorage.getItem(RATE_CACHE_KEY) || "null");
      if (!cached?.rates) return null;
      const hasRates = CURRENCIES.every((currency) => Number.isFinite(Number(cached.rates[currency])));
      return hasRates ? cached : null;
    } catch {
      return null;
    }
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

    if (response.status === 401 || response.status === 403) {
      window.AuthGuard?.logout?.();
      return null;
    }

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json")
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      throw new Error(payload?.error || "Ошибка запроса");
    }

    return payload;
  }

  function render() {
    const filtered = getFilteredServices();
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.perPage));
    if (state.page > totalPages) state.page = totalPages;

    const start = (state.page - 1) * state.perPage;
    const visible = filtered.slice(start, start + state.perPage);

    renderStats(filtered);
    renderList(visible, filtered.length);
    renderPagination(totalPages, filtered.length);
    updateRatesStatus();
    refreshIcons();
    window.MedData?.updateSortIndicators?.(els.tableHeader, state.sort);
  }

  function getFilteredServices() {
    const filtered = state.services.filter((service) => {
      const searchable = normalizeText([
        service.name,
        service.category,
        service.description,
        service.requirements,
        service.preparation,
        service.suitable_for,
        service.process,
        service.process_description
      ].join(" "));

      const matchesSearch = state.search ? searchable.includes(normalizeText(state.search)) : true;
      const matchesCategory = state.category ? service.category === state.category : true;
      const matchesStatus = state.status ? service.status === state.status : true;

      return matchesSearch && matchesCategory && matchesStatus;
    });

    return window.MedData?.sortItems?.(filtered, state.sort, {
      name: (service) => service.name || "",
      category: (service) => service.category || "",
      price: (service) => service.price || 0,
      amount: (service) => service.price || 0,
      duration: (service) => service.duration || 0,
      status: (service) => service.status || "",
      date: (service) => service.created_at || ""
    }) || filtered;
  }

  function renderStats(filtered) {
    if (els.total) els.total.textContent = String(filtered.length);
    if (els.active) {
      els.active.textContent = String(state.services.filter((service) => service.status === "active").length);
    }
  }

  function updateRatesStatus() {
    if (els.ratesStatus) els.ratesStatus.textContent = state.ratesSource;
  }

  function renderList(services, totalCount) {
    if (!els.list) return;
    els.list.innerHTML = "";

    const hasRows = services.length > 0;
    els.empty?.classList.toggle("is-hidden", hasRows);
    if (!hasRows) {
      window.MedUI?.showEmptyState?.(els.empty, {
        icon: state.search ? "search-x" : "inbox",
        title: state.search ? "Ничего не найдено" : "Услуги пока не добавлены",
        description: state.search ? "Измените поиск или фильтры." : "Добавьте услугу, чтобы пациенты могли записываться.",
        actionLabel: state.search ? "" : "Добавить услугу",
        onAction: () => openForm()
      });
      return;
    }

    services.forEach((service) => {
      const row = document.createElement("div");
      row.className = "table-row";
      row.dataset.serviceId = service.id;

      const category = categoryConfig(service.category);
      const convertedPrice = convertPrice(service.price, service.currency, state.selectedCurrency);
      const adminActions = `
        <button class="action-btn" type="button" data-action="edit" data-id="${escapeAttr(service.id)}" title="Редактировать" aria-label="Редактировать услугу">
          <i data-lucide="edit-3"></i>
        </button>
        <button class="action-btn" type="button" data-action="toggle" data-id="${escapeAttr(service.id)}" title="${service.status === "active" ? "Выключить" : "Включить"}" aria-label="${service.status === "active" ? "Выключить услугу" : "Включить услугу"}">
          <i data-lucide="${service.status === "active" ? "toggle-right" : "toggle-left"}"></i>
        </button>
        <button class="action-btn delete" type="button" data-action="delete" data-id="${escapeAttr(service.id)}" title="Удалить" aria-label="Удалить услугу">
          <i data-lucide="trash-2"></i>
        </button>
      `;

      row.innerHTML = `
        <div class="service-left">
          <div class="service-icon ${category.iconClass}">
            <i data-lucide="${category.icon}"></i>
          </div>
          <div class="service-info">
            <b>${escapeHtml(service.name)}</b>
            <span>${escapeHtml(service.requirements || service.description || "Подробности доступны в карточке")}</span>
          </div>
        </div>

        <div class="category ${category.badgeClass}">${escapeHtml(service.category || "Без категории")}</div>

        <div class="service-price">
          <b>${escapeHtml(formatMoney(convertedPrice, state.selectedCurrency))}</b>
          <span>${escapeHtml(formatMoney(service.price, service.currency))} база</span>
        </div>

        <div class="service-duration">
          <i data-lucide="clock-3"></i>
          <span>${escapeHtml(formatDuration(service.duration))}</span>
        </div>

        <button class="status ${escapeAttr(service.status)}" type="button" data-action="toggle" data-id="${escapeAttr(service.id)}" title="Сменить статус">
          ${escapeHtml(statusLabel(service.status))}
        </button>

        <div class="service-description">${escapeHtml(shortText(service.description || service.process_description || service.process || "Подробности доступны в карточке"))}</div>

        <div class="actions">
          <button class="action-btn" type="button" data-action="details" data-id="${escapeAttr(service.id)}" title="Подробнее" aria-label="Открыть карточку услуги">
            <i data-lucide="panel-right-open"></i>
          </button>
          ${adminActions}
        </div>
      `;

      els.list.appendChild(row);
    });

    if (!totalCount) els.empty?.classList.remove("is-hidden");
  }

  function renderPagination(totalPages, totalCount) {
    if (!els.pagination) return;
    els.pagination.innerHTML = "";
    if (totalCount <= state.perPage) return;

    const prev = document.createElement("button");
    prev.className = "page-btn";
    prev.type = "button";
    prev.dataset.page = String(Math.max(1, state.page - 1));
    prev.disabled = state.page === 1;
    prev.innerHTML = '<i data-lucide="chevron-left"></i>';
    els.pagination.appendChild(prev);

    for (let page = 1; page <= totalPages; page += 1) {
      const button = document.createElement("button");
      button.className = `page-btn${page === state.page ? " active" : ""}`;
      button.type = "button";
      button.dataset.page = String(page);
      button.textContent = String(page);
      els.pagination.appendChild(button);
    }

    const next = document.createElement("button");
    next.className = "page-btn";
    next.type = "button";
    next.dataset.page = String(Math.min(totalPages, state.page + 1));
    next.disabled = state.page === totalPages;
    next.innerHTML = '<i data-lucide="chevron-right"></i>';
    els.pagination.appendChild(next);
  }

  function showSkeleton() {
    if (!els.list) return;
    els.list.innerHTML = "";
    for (let i = 0; i < 6; i += 1) {
      const row = document.createElement("div");
      row.className = "skeleton-row";
      row.innerHTML = `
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
        <div class="skeleton skel-text"></div>
        <div class="actions">
          <div class="skeleton skel-btn"></div>
          <div class="skeleton skel-btn"></div>
          <div class="skeleton skel-btn"></div>
        </div>
      `;
      els.list.appendChild(row);
    }
  }

  function renderError(message) {
    if (els.list) els.list.innerHTML = "";
    if (els.empty) {
      els.empty.classList.remove("is-hidden");
      els.empty.innerHTML = `
        <i data-lucide="circle-alert"></i>
        <h3>${escapeHtml(message)}</h3>
        <p>Проверьте сервер и попробуйте обновить страницу.</p>
      `;
    }
    refreshIcons();
  }

  async function onServiceAction(event) {
    const button = event.target.closest("[data-action]");
    if (!button) return;

    const id = Number(button.dataset.id);
    const service = state.services.find((item) => Number(item.id) === id);
    if (!service) return;

    const action = button.dataset.action;
    if (action === "details") return openDrawer(id);
    if (action === "edit") return openForm(service);
    if (action === "toggle") return toggleService(service);
    if (action === "delete") return deleteService(service);
  }

  function onPagination(event) {
    const button = event.target.closest("[data-page]");
    if (!button || button.disabled) return;
    state.page = Number(button.dataset.page) || 1;
    render();
  }

  function openForm(service = null) {
    state.editingService = service;
    els.form.reset();
    els.formError.textContent = "";
    window.MedUI?.clearFormErrors?.(els.form);
    refreshCategoryOptions();

    els.formTitle.textContent = service ? "Редактировать услугу" : "Новая услуга";
    els.formSubtitle.textContent = service ? "Обновите параметры услуги" : "Заполните параметры услуги";
    els.serviceId.value = service?.id || "";
    els.serviceName.value = service?.name || "";
    els.serviceCategory.value = service?.category || DEFAULT_CATEGORIES[0];
    els.serviceDescription.value = service?.description || "";
    els.serviceRequirements.value = service?.requirements || "";
    els.serviceSuitableFor.value = service?.suitable_for || "";
    els.serviceProcess.value = service?.process_description || service?.process || "";
    els.servicePreparation.value = service?.preparation || "";
    els.servicePrice.value = service?.price ?? "";
    els.serviceCurrency.value = service?.currency || "RUB";
    els.serviceDuration.value = service?.duration || 30;
    els.serviceStatus.value = service?.status || "active";

    els.formModal.hidden = false;
    updateDialogLock();
    window.setTimeout(() => els.serviceName.focus(), 40);
    refreshIcons();
  }

  function closeForm() {
    els.formModal.hidden = true;
    updateDialogLock();
    state.editingService = null;
    els.formError.textContent = "";
  }

  async function submitForm(event) {
    event.preventDefault();

    const submitButton = els.form.querySelector("button[type='submit']");
    const { payload, errors } = collectFormPayload();
    window.MedUI?.clearFormErrors?.(els.form);

    if (errors.length) {
      errors.forEach(([field, text]) => window.MedUI?.showFieldError?.(field, text));
      els.formError.textContent = "Проверьте поля формы";
      showToast("Проверьте поля формы", "warning");
      return;
    }

    window.MedUI?.setButtonLoading?.(submitButton, true, "Сохранение...");
    els.formError.textContent = "";

    try {
      const editingId = state.editingService?.id;
      const saved = await api(editingId ? `/services/${editingId}` : "/services", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify(payload)
      });

      if (editingId) {
        state.services = state.services.map((service) => service.id === saved.id ? saved : service);
        showToast("Услуга обновлена", "success");
      } else {
        state.services = [saved, ...state.services];
        showToast("Услуга добавлена", "success");
      }

      closeForm();
      refreshCategoryOptions();
      render();
    } catch (err) {
      console.error("SAVE SERVICE ERROR:", err);
      els.formError.textContent = err.message || "Не удалось сохранить услугу";
      showToast(err.message || "Не удалось сохранить услугу", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(submitButton, false);
    }
  }

  function collectFormPayload() {
    const payload = {
      name: els.serviceName.value.trim(),
      category: els.serviceCategory.value,
      description: els.serviceDescription.value.trim(),
      requirements: els.serviceRequirements.value.trim(),
      suitable_for: els.serviceSuitableFor.value.trim(),
      process: els.serviceProcess.value.trim(),
      process_description: els.serviceProcess.value.trim(),
      preparation: els.servicePreparation.value.trim(),
      price: Number(els.servicePrice.value),
      currency: els.serviceCurrency.value,
      duration: Number(els.serviceDuration.value),
      status: els.serviceStatus.value
    };

    const errors = [];
    if (!payload.name) errors.push([els.serviceName, "Введите название услуги"]);
    if (!Number.isFinite(payload.price) || payload.price < 0) errors.push([els.servicePrice, "Цена должна быть числом"]);
    if (!Number.isInteger(payload.duration) || payload.duration <= 0) errors.push([els.serviceDuration, "Выберите длительность"]);
    if (!CURRENCIES.includes(payload.currency)) errors.push([els.serviceCurrency, "Выберите валюту"]);
    if (!STATUS_OPTIONS.some(([status]) => status === payload.status)) errors.push([els.serviceStatus, "Некорректный статус"]);

    return { payload, errors };
  }

  async function toggleService(service) {
    const nextStatus = service.status === "active" ? "inactive" : "active";

    try {
      const updated = await api(`/services/${service.id}`, {
        method: "PUT",
        body: JSON.stringify({ status: nextStatus })
      });

      state.services = state.services.map((item) => item.id === updated.id ? updated : item);
      if (state.drawerService?.id === updated.id) state.drawerService = updated;
      render();
      if (state.drawerService?.id === updated.id) renderDrawer(updated);
      showToast(nextStatus === "active" ? "Услуга включена" : "Услуга выключена", "success");
    } catch (err) {
      console.error("TOGGLE SERVICE ERROR:", err);
      showToast(err.message || "Не удалось изменить статус", "error");
    }
  }

  async function deleteService(service) {
    const confirmed = await window.MedUI?.showConfirmModal?.({
      title: "Удалить услугу?",
      description: `Услуга ${service.name || "без названия"} будет удалена или выключена, если уже используется в записях.`,
      warning: "Удаление важных данных может быть необратимым.",
      confirmText: "Удалить",
      cancelText: "Отмена",
      details: [
        { label: "Услуга", value: service.name || "—" },
        { label: "Категория", value: service.category || "—" },
        { label: "Цена", value: formatMoney(service.price, service.currency || "RUB") }
      ]
    });

    if (!confirmed) return;

    try {
      const result = await api(`/services/${service.id}`, { method: "DELETE" });
      if (result.softDeleted && result.service) {
        state.services = state.services.map((item) => item.id === result.service.id ? result.service : item);
        showToast("Услуга используется в записях и выключена", "warning");
      } else {
        state.services = state.services.filter((item) => item.id !== service.id);
        showToast("Удалено", "success");
      }

      if (state.drawerService?.id === service.id) closeDrawer();
      refreshCategoryOptions();
      render();
    } catch (err) {
      console.error("DELETE SERVICE ERROR:", err);
      showToast(err.message || "Не удалось удалить услугу", "error");
    }
  }

  async function openDrawer(id) {
    els.drawerBackdrop.hidden = false;
    updateDialogLock();
    els.drawerTitle.textContent = "Загрузка...";
    els.drawerCategory.textContent = "";
    els.drawerContent.innerHTML = '<div class="drawer-loading">Загружаю карточку услуги...</div>';
    els.drawerActions.innerHTML = "";
    refreshIcons();

    try {
      const service = await api(`/services/${id}`);
      state.drawerService = service;
      renderDrawer(service);
    } catch (err) {
      console.error("OPEN SERVICE DRAWER ERROR:", err);
      els.drawerTitle.textContent = "Карточка недоступна";
      els.drawerContent.innerHTML = `
        <div class="drawer-empty">
          <i data-lucide="circle-alert"></i>
          <p>${escapeHtml(err.message || "Не удалось загрузить услугу")}</p>
        </div>
      `;
      refreshIcons();
    }
  }

  function renderDrawer(service) {
    const convertedPrice = convertPrice(service.price, service.currency, state.selectedCurrency);
    els.drawerTitle.textContent = service.name || "Услуга";
    els.drawerCategory.textContent = service.category || "Без категории";

    els.drawerContent.innerHTML = `
      <div class="drawer-price-line">
        <div>
          <span>Цена</span>
          <b>${escapeHtml(formatMoney(convertedPrice, state.selectedCurrency))}</b>
          <small>${escapeHtml(formatMoney(service.price, service.currency))} базовая цена</small>
        </div>
        <div>
          <span>Длительность</span>
          <b>${escapeHtml(formatDuration(service.duration))}</b>
          <small>${escapeHtml(statusLabel(service.status))}</small>
        </div>
      </div>

      ${detailBlock("Краткое описание", service.description || "Описание пока не заполнено")}
      ${detailBlock("Для чего требуется", service.requirements || "Показания пока не заполнены")}
      ${detailBlock("Кому подходит", service.suitable_for || "Информация пока не заполнена")}
      ${detailBlock("Как проходит", service.process_description || service.process || "Описание процесса пока не заполнено")}
      ${detailBlock("Подготовка", service.preparation || "Специальная подготовка не указана")}

      <section class="drawer-section">
        <h3>Доступные врачи</h3>
        ${doctorsHtml(service.doctors || [])}
      </section>
    `;

    const patientAction = `
      <button class="btn btn-primary" type="button" data-drawer-action="book">
        <i data-lucide="calendar-plus"></i>
        Записаться
      </button>
    `;
    const adminActions = `
      <button class="btn btn-secondary" type="button" data-drawer-action="edit">
        <i data-lucide="edit-3"></i>
        Редактировать
      </button>
      <button class="btn btn-secondary" type="button" data-drawer-action="toggle">
        <i data-lucide="${service.status === "active" ? "toggle-right" : "toggle-left"}"></i>
        ${service.status === "active" ? "Выключить" : "Включить"}
      </button>
    `;

    const role = window.AuthGuard?.getUser?.()?.role || localStorage.getItem("role") || "admin";
    els.drawerActions.innerHTML = role === "patient" ? patientAction : adminActions;
    refreshIcons();
  }

  function doctorsHtml(doctors) {
    if (!doctors.length) {
      return `
        <div class="drawer-empty">
          <i data-lucide="user-round-x"></i>
          <p>Активные врачи для этой услуги пока не привязаны.</p>
        </div>
      `;
    }

    return `
      <div class="drawer-doctors">
        ${doctors.map((doctor) => `
          <div class="drawer-doctor">
            <b>${escapeHtml(doctor.name || "Врач")}</b>
            <span>${escapeHtml(doctor.specialization || "Специалист")}</span>
          </div>
        `).join("")}
      </div>
    `;
  }

  function detailBlock(title, text) {
    return `
      <section class="drawer-section">
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(text)}</p>
      </section>
    `;
  }

  function closeDrawer() {
    els.drawerBackdrop.hidden = true;
    updateDialogLock();
    state.drawerService = null;
  }

  function updateDialogLock() {
    document.body.classList.toggle(
      "service-dialog-open",
      !els.formModal.hidden || !els.drawerBackdrop.hidden
    );
  }

  function onDrawerAction(event) {
    const button = event.target.closest("[data-drawer-action]");
    if (!button || !state.drawerService) return;

    const action = button.dataset.drawerAction;
    if (action === "edit") {
      const service = state.services.find((item) => item.id === state.drawerService.id) || state.drawerService;
      openForm(service);
    }
    if (action === "toggle") toggleService(state.drawerService);
    if (action === "book") {
      window.location.href = `/patient-appointments.html?service_id=${encodeURIComponent(state.drawerService.id)}`;
    }
  }

  function convertPrice(amount, fromCurrency, toCurrency) {
    const from = CURRENCIES.includes(fromCurrency) ? fromCurrency : "RUB";
    const to = CURRENCIES.includes(toCurrency) ? toCurrency : "RUB";
    const value = Number(amount || 0);
    if (from === to) return value;

    const fromRate = Number(state.rates[from]);
    const toRate = Number(state.rates[to]);
    if (!Number.isFinite(fromRate) || !Number.isFinite(toRate) || fromRate <= 0) {
      return value;
    }

    return (value / fromRate) * toRate;
  }

  function formatMoney(value, currency) {
    const fractionDigits = currency === "RUB" ? 0 : 2;
    return Number(value || 0).toLocaleString("ru-RU", {
      style: "currency",
      currency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits
    });
  }

  function formatDuration(value) {
    return `${Number(value || 0)} мин`;
  }

  function statusLabel(status) {
    return status === "inactive" ? "Неактивна" : "Активна";
  }

  function shortText(value) {
    const text = String(value || "").trim();
    return text.length > 120 ? `${text.slice(0, 117)}...` : text;
  }

  function categoryConfig(category) {
    const normalized = normalizeText(category);
    if (normalized.includes("стомат")) return { icon: "smile-plus", iconClass: "icon-orange", badgeClass: "cat-orange" };
    if (normalized.includes("кардио")) return { icon: "heart-pulse", iconClass: "icon-red", badgeClass: "cat-red" };
    if (normalized.includes("анализ")) return { icon: "test-tube-2", iconClass: "icon-purple", badgeClass: "cat-purple" };
    if (normalized.includes("диагност")) return { icon: "scan-heart", iconClass: "icon-blue", badgeClass: "cat-blue" };
    if (normalized.includes("хирург")) return { icon: "scissors", iconClass: "icon-teal", badgeClass: "cat-teal" };
    if (normalized.includes("педиатр")) return { icon: "baby", iconClass: "icon-green", badgeClass: "cat-green" };
    if (normalized.includes("документ")) return { icon: "file-text", iconClass: "icon-gray", badgeClass: "cat-gray" };
    return { icon: "stethoscope", iconClass: "icon-green", badgeClass: "cat-green" };
  }

  function showToast(message, type = "info") {
    window.MedUI?.showToast?.(message, type);
  }

  function debounce(fn, wait) {
    let timer = null;
    return (...args) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fn(...args), wait);
    };
  }

  function normalizeText(value) {
    return String(value || "")
      .toLowerCase()
      .replaceAll("ё", "е")
      .replace(/[^a-zа-я0-9]+/g, " ")
      .trim();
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

  function escapeAttr(value) {
    return escapeHtml(value);
  }

  function refreshIcons() {
    if (window.lucide) window.lucide.createIcons();
  }
})();
