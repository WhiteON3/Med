(function () {
  "use strict";

  const CATEGORY_ORDER = [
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
    sort: { key: "name", direction: "asc" },
    drawerService: null,
    bookingService: null
  };

  let els = {};

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.requirePatient?.()) return;

    cacheElements();
    setupShell();
    state.selectedCurrency = getInitialCurrency();
    applyInitialFilters();
    fillCurrencySelect();
    bindEvents();
    loadPage();
  });

  function cacheElements() {
    els = {
      search: document.getElementById("patientServiceSearch"),
      category: document.getElementById("patientServiceCategory"),
      sort: document.getElementById("patientServiceSort"),
      currency: document.getElementById("patientDisplayCurrency"),
      applyFilters: document.getElementById("applyPatientServiceFilters"),
      resetFilters: document.getElementById("resetPatientServiceFilters"),
      filterChips: document.getElementById("patientServiceFilterChips"),
      total: document.getElementById("patientServicesTotal"),
      categories: document.getElementById("patientServicesCategories"),
      doctors: document.getElementById("patientServicesDoctors"),
      loading: document.getElementById("patientServicesLoading"),
      error: document.getElementById("patientServicesError"),
      grid: document.getElementById("patientServicesGrid"),
      empty: document.getElementById("patientServicesEmpty"),
      toast: document.getElementById("patientServiceToast"),
      drawerBackdrop: document.getElementById("patientServiceDrawerBackdrop"),
      drawerTitle: document.getElementById("patientServiceDrawerTitle"),
      drawerCategory: document.getElementById("patientServiceDrawerCategory"),
      drawerContent: document.getElementById("patientServiceDrawerContent"),
      drawerActions: document.getElementById("patientServiceDrawerActions"),
      closeDrawer: document.getElementById("closePatientServiceDrawer"),
      bookingBackdrop: document.getElementById("patientBookingModal"),
      bookingForm: document.getElementById("patientBookingForm"),
      bookingTitle: document.getElementById("patientBookingTitle"),
      bookingSubtitle: document.getElementById("patientBookingSubtitle"),
      bookingService: document.getElementById("patientBookingService"),
      bookingDoctor: document.getElementById("patientBookingDoctor"),
      bookingDate: document.getElementById("patientBookingDate"),
      bookingTime: document.getElementById("patientBookingTime"),
      bookingSlots: document.getElementById("patientBookingSlots"),
      bookingComment: document.getElementById("patientBookingComment"),
      bookingMessage: document.getElementById("patientBookingMessage"),
      bookingSubmit: document.getElementById("patientBookingSubmit"),
      closeBooking: document.getElementById("closePatientBooking"),
      cancelBooking: document.getElementById("cancelPatientBooking")
    };
  }

  function setupShell() {
    const user = window.AuthGuard?.getUser?.() || {};
    const displayName = user.name || "Пациент";
    const email = user.email || "";

    setText("userName", displayName);
    setText("userEmail", email);
    setText("userInitials", initials(displayName));
    refreshIcons();
  }

  function bindEvents() {
    els.search?.addEventListener("input", debounce((event) => {
      state.search = event.target.value.trim();
      loadServices().then(render).catch((err) => showPageError(err.message || "Не удалось загрузить услуги"));
    }, 380));

    els.category?.addEventListener("change", (event) => {
      state.category = event.target.value;
      syncUrl();
      renderFilterChips();
      render();
    });

    els.sort?.addEventListener("change", (event) => {
      const [key, direction] = String(event.target.value || "name:asc").split(":");
      state.sort = { key, direction };
      render();
    });

    els.currency?.addEventListener("change", (event) => {
      state.selectedCurrency = event.target.value;
      localStorage.setItem(DISPLAY_CURRENCY_KEY, state.selectedCurrency);
      render();
      if (state.drawerService) renderDrawer(state.drawerService);
      showToast(`Валюта отображения: ${state.selectedCurrency}`);
    });

    els.applyFilters?.addEventListener("click", () => {
      loadServices().then(render).catch((err) => showPageError(err.message || "Не удалось загрузить услуги"));
    });
    els.resetFilters?.addEventListener("click", resetFilters);
    els.filterChips?.addEventListener("click", onFilterChipClick);
    els.grid?.addEventListener("click", onCardAction);
    els.closeDrawer?.addEventListener("click", closeDrawer);
    els.drawerBackdrop?.addEventListener("click", (event) => {
      if (event.target === els.drawerBackdrop) closeDrawer();
    });
    els.drawerActions?.addEventListener("click", onDrawerAction);

    els.closeBooking?.addEventListener("click", closeBooking);
    els.cancelBooking?.addEventListener("click", closeBooking);
    els.bookingBackdrop?.addEventListener("click", (event) => {
      if (event.target === els.bookingBackdrop) closeBooking();
    });
    els.bookingForm?.addEventListener("submit", submitBooking);
    els.bookingDoctor?.addEventListener("change", () => {
      els.bookingDate.value = "";
      resetSlotSelect("Выберите дату");
    });
    els.bookingDate?.addEventListener("change", loadBookingSlots);

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (!els.bookingBackdrop.hidden) closeBooking();
      if (!els.drawerBackdrop.hidden) closeDrawer();
    });
  }

  async function loadPage() {
    setLoading(true);

    try {
      await Promise.all([loadCurrencyRates(), loadServices()]);
      setLoading(false);
      render();
    } catch (err) {
      console.error("PATIENT SERVICES PAGE ERROR:", err);
      showPageError(err.message || "Не удалось загрузить услуги");
    }
  }

  async function loadServices() {
    syncUrl();
    renderFilterChips();
    const params = new URLSearchParams();
    if (state.search) params.set("search", state.search);
    const data = await patientFetch(`/patient/services${params.toString() ? `?${params.toString()}` : ""}`);
    state.services = Array.isArray(data) ? data.map(normalizeService) : [];
    fillCategorySelect();
  }

  function applyInitialFilters() {
    const params = new URLSearchParams(window.location.search);
    state.search = params.get("search") || "";
    state.category = params.get("category") || "";
    if (els.search) els.search.value = state.search;
  }

  function syncUrl() {
    const params = new URLSearchParams(window.location.search);
    if (state.search) params.set("search", state.search);
    else params.delete("search");
    if (state.category) params.set("category", state.category);
    else params.delete("category");
    const query = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }

  function renderFilterChips() {
    if (!els.filterChips) return;
    const chips = [];
    if (state.search) chips.push(["search", `Поиск: ${state.search}`]);
    if (state.category) chips.push(["category", state.category]);
    els.filterChips.innerHTML = chips.map(([key, label]) => `
      <span class="filter-chip">${escapeHtml(label)}<button type="button" data-remove-filter="${key}" aria-label="Удалить фильтр">×</button></span>
    `).join("");
  }

  function resetFilters() {
    state.search = "";
    state.category = "";
    if (els.search) els.search.value = "";
    if (els.category) els.category.value = "";
    loadServices().then(render).catch((err) => showPageError(err.message || "Не удалось загрузить услуги"));
  }

  function onFilterChipClick(event) {
    const button = event.target.closest("[data-remove-filter]");
    if (!button) return;
    if (button.dataset.removeFilter === "search") {
      state.search = "";
      if (els.search) els.search.value = "";
      loadServices().then(render).catch((err) => showPageError(err.message || "Не удалось загрузить услуги"));
      return;
    }
    if (button.dataset.removeFilter === "category") {
      state.category = "";
      if (els.category) els.category.value = "";
      syncUrl();
      renderFilterChips();
      render();
    }
  }

  async function loadCurrencyRates() {
    if (!RATE_URL) {
      const cached = readRatesCache();
      state.rates = cached?.rates || { ...FALLBACK_RATES };
      state.ratesSource = cached ? "кэш" : "fallback";
      return;
    }

    try {
      const response = await fetch(RATE_URL, { cache: "no-store" });
      if (!response.ok) throw new Error(`Currency API ${response.status}`);

      const payload = await response.json();
      const rates = normalizeRates(payload);
      const ratesDate = Array.isArray(payload) ? payload[0]?.date : payload.date;

      state.rates = rates;
      state.ratesSource = ratesDate ? `Frankfurter ${ratesDate}` : "Frankfurter";

      localStorage.setItem(RATE_CACHE_KEY, JSON.stringify({
        rates,
        source: state.ratesSource,
        fetchedAt: new Date().toISOString()
      }));
    } catch (err) {
      console.warn("PATIENT CURRENCY FALLBACK:", err.message);
      const cached = readRatesCache();
      if (cached) {
        state.rates = cached.rates;
        state.ratesSource = "кэш";
      } else {
        state.rates = { ...FALLBACK_RATES };
        state.ratesSource = "fallback";
      }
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

  function getInitialCurrency() {
    const saved = localStorage.getItem(DISPLAY_CURRENCY_KEY);
    if (CURRENCIES.includes(saved)) return saved;

    const settingsCurrency = window.MedSettings?.get?.().currency;
    return CURRENCIES.includes(settingsCurrency) ? settingsCurrency : "RUB";
  }

  function fillCurrencySelect() {
    fillSelect(els.currency, CURRENCIES.map((currency) => [currency, currency]));
    els.currency.value = state.selectedCurrency;
  }

  function fillCategorySelect() {
    const categories = serviceCategories();
    fillSelect(els.category, [["", "Все категории"], ...categories.map((category) => [category, category])]);
    els.category.value = categories.includes(state.category) ? state.category : "";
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

  function render() {
    const filtered = filteredServices();
    const allCategories = serviceCategories();
    const activeDoctorIds = new Set(
      state.services.flatMap((service) => service.doctors.map((doctor) => String(doctor.id)))
    );

    els.total.textContent = String(filtered.length);
    els.categories.textContent = String(allCategories.length);
    els.doctors.textContent = String(activeDoctorIds.size);

    els.grid.innerHTML = "";
    els.grid.hidden = filtered.length === 0;
    els.empty.hidden = filtered.length > 0;

    filtered.forEach((service) => {
      els.grid.appendChild(serviceCard(service));
    });

    refreshIcons();
  }

  function serviceCard(service) {
    const card = document.createElement("article");
    card.className = "patient-service-card";
    card.dataset.serviceId = service.id;

    const icon = categoryConfig(service.category);
    const convertedPrice = convertPrice(service.price, service.currency, state.selectedCurrency);
    const doctorsCount = service.doctors.length;
    const canBook = doctorsCount > 0;

    card.innerHTML = `
      <div class="service-card-top">
        <div class="service-card-title">
          <div class="service-card-icon ${icon.iconClass}">
            <i data-lucide="${icon.icon}"></i>
          </div>
          <h2>${escapeHtml(service.name)}</h2>
        </div>
        <span class="service-category-pill">${escapeHtml(service.category)}</span>
      </div>

      <div class="service-card-body">
        <p class="service-card-description">${escapeHtml(service.description)}</p>

        <div class="service-card-facts">
          <div class="service-card-fact">
            <span>Цена</span>
            <b>${escapeHtml(formatMoney(convertedPrice, state.selectedCurrency))}</b>
            <small>${escapeHtml(formatMoney(service.price, service.currency))} база</small>
          </div>
          <div class="service-card-fact">
            <span>Длительность</span>
            <b>${escapeHtml(formatDuration(service.duration))}</b>
            <small>приём</small>
          </div>
          <div class="service-card-fact">
            <span>Врачи</span>
            <b>${escapeHtml(canBook ? String(doctorsCount) : "Нет")}</b>
            <small>${escapeHtml(canBook ? pluralDoctors(doctorsCount) : "недоступно")}</small>
          </div>
        </div>
      </div>

      <div class="service-card-actions">
        <button class="btn btn-secondary" type="button" data-action="details" data-id="${escapeAttr(service.id)}">
          <i data-lucide="panel-right-open"></i>
          Подробнее
        </button>
        <button class="btn btn-primary" type="button" data-action="book" data-id="${escapeAttr(service.id)}" ${canBook ? "" : "disabled"}>
          <i data-lucide="calendar-plus"></i>
          Записаться
        </button>
      </div>
    `;

    return card;
  }

  function filteredServices() {
    const filtered = state.services.filter((service) => {
      const searchable = normalizeText([
        service.name,
        service.category,
        service.description,
        service.requirements,
        service.preparation,
        service.suitable_for,
        service.process_description,
        service.doctors.map((doctor) => `${doctor.name} ${doctor.specialization}`).join(" ")
      ].join(" "));

      const matchesSearch = state.search ? searchable.includes(normalizeText(state.search)) : true;
      const matchesCategory = state.category ? service.category === state.category : true;

      return matchesSearch && matchesCategory;
    });

    return window.MedData?.sortItems?.(filtered, state.sort, {
      name: (service) => service.name || "",
      category: (service) => service.category || "",
      price: (service) => service.price || 0,
      amount: (service) => service.price || 0,
      status: (service) => service.status || "",
      date: (service) => service.created_at || ""
    }) || filtered;
  }

  function serviceCategories() {
    const categories = Array.from(new Set(
      state.services.map((service) => service.category).filter(Boolean)
    ));

    return categories.sort((a, b) => {
      const aIndex = CATEGORY_ORDER.indexOf(a);
      const bIndex = CATEGORY_ORDER.indexOf(b);
      if (aIndex !== -1 || bIndex !== -1) {
        return (aIndex === -1 ? 999 : aIndex) - (bIndex === -1 ? 999 : bIndex);
      }
      return a.localeCompare(b, "ru");
    });
  }

  function onCardAction(event) {
    const button = event.target.closest("[data-action]");
    if (!button || button.disabled) return;

    const service = findService(button.dataset.id);
    if (!service) return;

    if (button.dataset.action === "details") openDrawer(service);
    if (button.dataset.action === "book") openBooking(service);
  }

  function openDrawer(service) {
    state.drawerService = service;
    els.drawerBackdrop.hidden = false;
    renderDrawer(service);
    updateDialogLock();
  }

  function renderDrawer(service) {
    const convertedPrice = convertPrice(service.price, service.currency, state.selectedCurrency);
    els.drawerTitle.textContent = service.name || "Услуга";
    els.drawerCategory.textContent = service.category || "Без категории";

    els.drawerContent.innerHTML = `
      <div class="drawer-summary-grid">
        <div class="drawer-summary-card">
          <span>Цена</span>
          <b>${escapeHtml(formatMoney(convertedPrice, state.selectedCurrency))}</b>
          <small>${escapeHtml(formatMoney(service.price, service.currency))} базовая цена</small>
        </div>
        <div class="drawer-summary-card">
          <span>Длительность</span>
          <b>${escapeHtml(formatDuration(service.duration))}</b>
          <small>Статус: доступна</small>
        </div>
      </div>

      ${detailBlock("Описание", service.description)}
      ${detailBlock("Для чего требуется", service.requirements)}
      ${detailBlock("Кому подходит", service.suitable_for)}
      ${detailBlock("Как проходит", service.process_description)}
      ${detailBlock("Подготовка", service.preparation)}

      <section class="patient-detail-section">
        <h3>Доступные врачи</h3>
        ${doctorsHtml(service.doctors)}
      </section>
    `;

    const canBook = service.doctors.length > 0;
    els.drawerActions.innerHTML = `
      <button class="btn btn-primary" type="button" data-drawer-action="book" ${canBook ? "" : "disabled"}>
        <i data-lucide="calendar-plus"></i>
        Записаться
      </button>
    `;
    refreshIcons();
  }

  function closeDrawer() {
    els.drawerBackdrop.hidden = true;
    state.drawerService = null;
    updateDialogLock();
  }

  function onDrawerAction(event) {
    const button = event.target.closest("[data-drawer-action]");
    if (!button || button.disabled || !state.drawerService) return;
    if (button.dataset.drawerAction === "book") openBooking(state.drawerService);
  }

  function detailBlock(title, text) {
    return `
      <section class="patient-detail-section">
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(text)}</p>
      </section>
    `;
  }

  function doctorsHtml(doctors) {
    if (!doctors.length) {
      return `
        <div class="patient-drawer-empty">
          <i data-lucide="user-round-x"></i>
          <p>Нет доступных врачей</p>
        </div>
      `;
    }

    return `
      <div class="patient-doctors-list">
        ${doctors.map((doctor) => `
          <div class="patient-doctor-item">
            <div>
              <b>${escapeHtml(doctor.name || "Врач")}</b>
              <span>${escapeHtml(doctor.specialization || "Специалист")}</span>
            </div>
            <i data-lucide="circle-check"></i>
          </div>
        `).join("")}
      </div>
    `;
  }

  function openBooking(service) {
    if (!service.doctors.length) {
      showToast("Для этой услуги нет доступных врачей");
      return;
    }

    closeDrawer();
    state.bookingService = service;

    const convertedPrice = convertPrice(service.price, service.currency, state.selectedCurrency);
    els.bookingTitle.textContent = "Записаться на услугу";
    els.bookingSubtitle.textContent = "Пациент определяется автоматически по токену.";
    els.bookingService.innerHTML = `
      <b>${escapeHtml(service.name)}</b>
      <span>${escapeHtml(service.category)} · ${escapeHtml(formatMoney(convertedPrice, state.selectedCurrency))} · ${escapeHtml(formatDuration(service.duration))}</span>
    `;

    fillSelect(
      els.bookingDoctor,
      [["", "Выберите врача"], ...service.doctors.map((doctor) => [
        String(doctor.id),
        `${doctor.name} · ${doctor.specialization || "Специалист"}`
      ])]
    );

    els.bookingDate.min = todayInput();
    els.bookingDate.value = "";
    resetSlotSelect();
    els.bookingComment.value = "";
    els.bookingMessage.textContent = "";
    els.bookingBackdrop.hidden = false;
    updateDialogLock();
    refreshIcons();
  }

  function closeBooking() {
    els.bookingBackdrop.hidden = true;
    els.bookingForm.reset();
    els.bookingMessage.textContent = "";
    resetSlotSelect();
    state.bookingService = null;
    updateDialogLock();
  }

  async function loadBookingSlots() {
    if (!state.bookingService || !els.bookingDoctor.value || !els.bookingDate.value) {
      resetSlotSelect();
      return;
    }

    resetSlotSelect("Загружаю свободное время...");
    els.bookingMessage.textContent = "";

    try {
      const params = new URLSearchParams({
        date: els.bookingDate.value,
        service_id: String(state.bookingService.id)
      });
      const slots = await patientFetch(`/doctors/${encodeURIComponent(els.bookingDoctor.value)}/available-slots?${params.toString()}`);

      if (!Array.isArray(slots) || !slots.length) {
        resetSlotSelect("На выбранную дату свободного времени нет");
        els.bookingMessage.textContent = "На выбранную дату свободного времени нет";
        return;
      }

      renderSlotButtons(slots);
    } catch (err) {
      console.error("PATIENT SERVICE SLOTS ERROR:", err);
      resetSlotSelect("Не удалось загрузить свободное время");
      els.bookingMessage.textContent = err.message || "Не удалось загрузить свободное время";
    }
  }

  function resetSlotSelect(text = "Сначала выберите врача и дату") {
    if (els.bookingTime) els.bookingTime.value = "";
    if (els.bookingSlots) {
      els.bookingSlots.innerHTML = `<span class="slot-empty">${escapeHtml(text)}</span>`;
    }
    setBookingSubmitEnabled();
  }

  function renderSlotButtons(slots, selected = "") {
    if (!els.bookingTime || !els.bookingSlots) return;

    els.bookingTime.value = selected && slots.includes(selected) ? selected : "";
    els.bookingSlots.innerHTML = slots.map((slot) => `
      <button class="slot-button${slot === els.bookingTime.value ? " is-selected" : ""}" type="button" data-slot="${escapeAttr(slot)}">
        ${escapeHtml(slot)}
      </button>
    `).join("");

    els.bookingSlots.querySelectorAll("[data-slot]").forEach((button) => {
      button.addEventListener("click", () => {
        els.bookingTime.value = button.dataset.slot || "";
        els.bookingSlots.querySelectorAll(".slot-button").forEach((node) => {
          node.classList.toggle("is-selected", node === button);
        });
        setBookingSubmitEnabled();
      });
    });

    setBookingSubmitEnabled();
  }

  function setBookingSubmitEnabled() {
    if (els.bookingSubmit) els.bookingSubmit.disabled = !els.bookingTime?.value;
  }

  async function submitBooking(event) {
    event.preventDefault();

    if (!state.bookingService) return;

    const submitButton = els.bookingForm.querySelector("button[type='submit']");
    const payload = {
      service_id: Number(state.bookingService.id),
      doctor_id: Number(els.bookingDoctor.value),
      date: els.bookingDate.value,
      time: els.bookingTime.value,
      comment: els.bookingComment.value.trim()
    };

    const errors = validateBooking(payload);
    window.MedUI?.clearFormErrors?.(els.bookingForm);
    if (errors.length) {
      errors.forEach(([field, text]) => window.MedUI?.showFieldError?.(field, text));
      els.bookingMessage.textContent = "Проверьте поля формы";
      showToast("Проверьте поля формы", "warning");
      return;
    }

    window.MedUI?.setButtonLoading?.(submitButton, true, "Сохранение...");
    els.bookingMessage.textContent = "";

    try {
      await patientFetch("/patient/appointments", {
        method: "POST",
        body: JSON.stringify(payload)
      });

      closeBooking();
      showToast("Запись создана. Она появится в разделе «Мои записи».", "success");
    } catch (err) {
      console.error("PATIENT SERVICE BOOKING ERROR:", err);
      els.bookingMessage.textContent = err.message || "Не удалось создать запись";
      showToast(err.message || "Не удалось создать запись", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(submitButton, false);
    }
  }

  function validateBooking(payload) {
    const errors = [];
    if (!payload.service_id) errors.push([els.bookingService, "Выберите услугу"]);
    if (!payload.doctor_id) errors.push([els.bookingDoctor, "Выберите врача"]);
    if (!payload.date) errors.push([els.bookingDate, "Выберите дату"]);
    if (payload.date && payload.date < todayInput()) errors.push([els.bookingDate, "Дата не может быть в прошлом"]);
    if (!payload.time) errors.push([els.bookingTime, "Выберите время"]);
    return errors;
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
    const payload = contentType.includes("application/json")
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const error = new Error(payload?.error || "Ошибка запроса");
      error.status = response.status;
      throw error;
    }

    return payload;
  }

  function normalizeService(service) {
    const doctors = Array.isArray(service.doctors)
      ? service.doctors.map((doctor) => ({
          id: doctor.id,
          name: doctor.name || "Врач",
          specialization: doctor.specialization || "Специалист"
        }))
      : [];

    return {
      id: service.id,
      name: service.name || "Медицинская услуга",
      category: service.category || "Процедуры",
      price: Number(service.price || 0),
      currency: CURRENCIES.includes(service.currency) ? service.currency : "RUB",
      duration: Number(service.duration || 30),
      description: service.description || "Медицинская услуга для оценки состояния и получения рекомендаций специалиста.",
      requirements: service.requirements || "Требуется при жалобах, профилактическом осмотре или контроле лечения.",
      suitable_for: service.suitable_for || "Подходит пациентам, которым нужна очная медицинская оценка.",
      process_description: service.process_description || "Врач проводит осмотр, объясняет результат и даёт рекомендации.",
      preparation: service.preparation || "Специальная подготовка не требуется.",
      status: service.status || "active",
      doctors
    };
  }

  function setLoading(isLoading) {
    els.loading.hidden = !isLoading;
    els.error.hidden = true;
    els.grid.hidden = isLoading;
    els.empty.hidden = true;
  }

  function showPageError(message) {
    els.loading.hidden = true;
    els.grid.hidden = true;
    els.empty.hidden = true;
    els.error.hidden = false;
    els.error.innerHTML = `<h3>${escapeHtml(message)}</h3><p>Проверьте сервер и обновите страницу.</p>`;
    refreshIcons();
  }

  function showToast(message, type = "info") {
    window.MedUI?.showToast?.(message, type);
  }

  function updateDialogLock() {
    document.body.classList.toggle(
      "patient-service-dialog-open",
      !els.drawerBackdrop.hidden || !els.bookingBackdrop.hidden
    );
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

  function pluralDoctors(count) {
    const value = Math.abs(Number(count || 0));
    const mod10 = value % 10;
    const mod100 = value % 100;
    if (mod10 === 1 && mod100 !== 11) return "врач";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "врача";
    return "врачей";
  }

  function categoryConfig(category) {
    const normalized = normalizeText(category);
    if (normalized.includes("стомат")) return { icon: "smile-plus", iconClass: "icon-orange" };
    if (normalized.includes("кардио")) return { icon: "heart-pulse", iconClass: "icon-red" };
    if (normalized.includes("анализ")) return { icon: "test-tube-2", iconClass: "icon-purple" };
    if (normalized.includes("диагност")) return { icon: "scan-heart", iconClass: "icon-blue" };
    if (normalized.includes("хирург")) return { icon: "scissors", iconClass: "icon-blue" };
    if (normalized.includes("педиатр")) return { icon: "baby", iconClass: "icon-green" };
    if (normalized.includes("процед")) return { icon: "activity", iconClass: "icon-purple" };
    return { icon: "stethoscope", iconClass: "icon-green" };
  }

  function findService(id) {
    return state.services.find((service) => String(service.id) === String(id));
  }

  function todayInput() {
    const date = new Date();
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 10);
  }

  function tomorrowInput() {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 10);
  }

  function initials(name) {
    const parts = String(name || "Пациент").trim().split(/\s+/).filter(Boolean);
    return parts.slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "П";
  }

  function setText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  }

  function normalizeText(value) {
    return String(value || "")
      .toLowerCase()
      .replaceAll("ё", "е")
      .replace(/[^a-zа-я0-9]+/g, " ")
      .trim();
  }

  function debounce(fn, wait) {
    let timer = null;
    return (...args) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fn(...args), wait);
    };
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
