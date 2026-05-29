document.addEventListener("DOMContentLoaded", () => {
  if (!window.requireRole?.("admin")) return;

  const token = localStorage.getItem("token");
  if (!token) {
    window.location.href = "/login.html";
    return;
  }

  const statusLabels = {
    pending: "Ожидает оплаты",
    paid: "Оплачено",
    cancelled: "Отменено",
    failed: "Ошибка",
    refunded: "Возврат"
  };

  const methodLabels = {
    cash: "Наличные",
    card: "Карта",
    online: "Онлайн",
    balance: "Баланс"
  };

  const els = {
    form: document.getElementById("paymentForm"),
    patientSelect: document.getElementById("patientSelect"),
    serviceSelect: document.getElementById("serviceSelect"),
    amountInput: document.getElementById("amountInput"),
    methodSelect: document.getElementById("methodSelect"),
    statusSelect: document.getElementById("paymentStatus"),
    commentInput: document.getElementById("commentInput"),
    list: document.getElementById("paymentsList"),
    emptyState: document.getElementById("emptyState"),
    search: document.getElementById("paymentSearch"),
    statusFilter: document.getElementById("statusFilter"),
    methodFilter: document.getElementById("methodFilter"),
    datePreset: document.getElementById("paymentDatePreset"),
    patientFilter: document.getElementById("patientFilter"),
    serviceFilter: document.getElementById("serviceFilter"),
    dateFromFilter: document.getElementById("dateFromFilter"),
    dateToFilter: document.getElementById("dateToFilter"),
    minAmountFilter: document.getElementById("minAmountFilter"),
    maxAmountFilter: document.getElementById("maxAmountFilter"),
    applyFilters: document.getElementById("applyPaymentFilters"),
    resetFilters: document.getElementById("resetPaymentFilters"),
    filterChips: document.getElementById("paymentFilterChips"),
    drawerBackdrop: document.getElementById("paymentDrawerBackdrop"),
    drawerTitle: document.getElementById("drawerPaymentTitle"),
    drawerSubtitle: document.getElementById("drawerPaymentSubtitle"),
    drawerContent: document.getElementById("paymentDrawerContent"),
    drawerStatus: document.getElementById("drawerStatusSelect"),
    drawerMethod: document.getElementById("drawerMethodSelect"),
    drawerComment: document.getElementById("drawerCommentInput"),
    saveStatus: document.getElementById("savePaymentStatus"),
    closeDrawer: document.getElementById("closePaymentDrawer"),
    toast: document.getElementById("toast"),
    tableHeader: document.querySelector(".payment-table .table-header")
  };

  const state = {
    patients: [],
    services: [],
    payments: [],
    summary: null,
    drawerPayment: null,
    history: [],
    sort: { key: "created", direction: "desc" }
  };

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#039;"
    }[char]));
  }

  function money(value, currency = "RUB") {
    return Number(value || 0).toLocaleString("ru-RU", {
      style: "currency",
      currency: currency || "RUB",
      maximumFractionDigits: currency === "RUB" ? 0 : 2
    });
  }

  function formatDate(value, withTime = false) {
    if (!value) return "—";
    const raw = String(value);
    const date = new Date(raw.includes("T") ? raw : `${raw.slice(0, 10)}T00:00:00`);
    if (Number.isNaN(date.getTime())) return raw;

    return date.toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {})
    });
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
      window.AuthGuard?.logout?.();
      return null;
    }

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json") ? await response.json() : await response.text();

    if (!response.ok) {
      const error = new Error(payload?.error || "Ошибка запроса");
      error.status = response.status;
      throw error;
    }

    return payload;
  }

  function showToast(message, type = "info") {
    window.MedUI?.showToast?.(message, type);
  }

  function showLoading() {
    els.list.innerHTML = "";

    for (let i = 0; i < 5; i++) {
      els.list.innerHTML += `
        <div class="skeleton-row">
          <div class="skeleton skel-text"></div>
          <div class="skeleton skel-text"></div>
          <div class="skeleton skel-text"></div>
          <div class="skeleton skel-pill"></div>
          <div class="skeleton skel-pill"></div>
          <div class="skeleton skel-pill"></div>
          <div class="skeleton skel-text"></div>
          <div class="skeleton skel-text"></div>
          <div class="actions">
            <div class="skeleton skel-btn"></div>
            <div class="skeleton skel-btn"></div>
          </div>
        </div>
      `;
    }
  }

  async function loadAll() {
    syncFiltersToUrl();
    renderFilterChips();
    showLoading();

    try {
      const paymentParams = paymentFilterParams();
      const hasFilters = Array.from(paymentParams.keys()).some((key) => key !== "limit");
      const [patientsData, servicesData, paymentsData, summaryData] = await Promise.all([
        api("/api/patients"),
        api("/api/services"),
        api(`/api/payments?${paymentParams.toString()}`),
        api("/api/payments/summary")
      ]);

      state.patients = Array.isArray(patientsData) ? patientsData : [];
      state.services = Array.isArray(servicesData) ? servicesData : [];
      state.payments = Array.isArray(paymentsData) ? paymentsData : [];
      state.summary = hasFilters ? null : summaryData || null;

      fillSelects();
      updateAmountPreview();
      render();
    } catch (err) {
      console.error("PAYMENTS LOAD ERROR", err);
      els.list.innerHTML = "";
      els.emptyState.hidden = false;
      els.emptyState.innerHTML = `<i data-lucide="receipt"></i><h3>Ошибка загрузки платежей</h3><p>${escapeHtml(err.message || "Попробуйте обновить страницу.")}</p>`;
      showToast(err.message || "Не удалось загрузить платежи", "error");
    } finally {
      if (window.lucide) lucide.createIcons();
    }
  }

  function fillSelects() {
    const patientOptions = state.patients
      .map((patient) => {
        const id = patient.patient_id || patient.id;
        const name = patient.name || patient.email || "Пациент";
        return id ? `<option value="${escapeHtml(id)}" data-name="${escapeHtml(name)}">${escapeHtml(name)}</option>` : "";
      })
      .join("");

    const serviceOptions = state.services
      .map((service) => `
        <option
          value="${escapeHtml(service.id)}"
          data-name="${escapeHtml(service.name)}"
          data-price="${escapeHtml(service.price)}"
          data-currency="${escapeHtml(service.currency || "RUB")}"
        >
          ${escapeHtml(service.name)} · ${escapeHtml(money(service.price, service.currency || "RUB"))}
        </option>
      `)
      .join("");

    els.patientSelect.innerHTML = `<option value="">Выберите пациента</option>${patientOptions}`;
    els.serviceSelect.innerHTML = `<option value="">Выберите услугу</option>${serviceOptions}`;
    els.patientFilter.innerHTML = `<option value="all">Все пациенты</option>${patientOptions}`;
    els.serviceFilter.innerHTML = `<option value="all">Все услуги</option>${serviceOptions}`;

    applyUrlSelection();
    const submit = els.form.querySelector("button[type='submit']");
    if (submit) {
      submit.disabled = !state.patients.length || !state.services.length;
      submit.title = !state.patients.length
        ? "Нет доступных пациентов"
        : !state.services.length
          ? "Нет доступных услуг"
          : "";
    }
  }

  function applyUrlSelection() {
    const params = new URLSearchParams(window.location.search);
    const patientId = params.get("patient_id");
    const serviceId = params.get("service_id");

    if (patientId && [...els.patientSelect.options].some((option) => option.value === patientId)) {
      els.patientSelect.value = patientId;
    }

    if (patientId && [...els.patientFilter.options].some((option) => option.value === patientId)) {
      els.patientFilter.value = patientId;
    }

    if (serviceId && [...els.serviceSelect.options].some((option) => option.value === serviceId)) {
      els.serviceSelect.value = serviceId;
    }

    if (serviceId && [...els.serviceFilter.options].some((option) => option.value === serviceId)) {
      els.serviceFilter.value = serviceId;
    }
  }

  function applyInitialFilters() {
    const params = new URLSearchParams(window.location.search);
    if (els.search) els.search.value = params.get("search") || "";
    if (els.statusFilter && params.get("status")) els.statusFilter.value = params.get("status");
    if (els.methodFilter && params.get("payment_method")) els.methodFilter.value = params.get("payment_method");
    if (els.minAmountFilter) els.minAmountFilter.value = params.get("min_amount") || "";
    if (els.maxAmountFilter) els.maxAmountFilter.value = params.get("max_amount") || "";
    if (params.get("date_from") || params.get("date_to")) {
      if (els.datePreset) els.datePreset.value = "custom";
      if (els.dateFromFilter) els.dateFromFilter.value = params.get("date_from") || "";
      if (els.dateToFilter) els.dateToFilter.value = params.get("date_to") || "";
    }
  }

  function paymentFilterParams() {
    const params = new URLSearchParams({ limit: "300" });
    const currentUrl = new URLSearchParams(window.location.search);
    const range = window.MedData?.rangeForPreset?.(
      els.datePreset?.value || "all",
      els.dateFromFilter?.value,
      els.dateToFilter?.value
    ) || { from: "", to: "" };

    if (els.search?.value.trim()) params.set("search", els.search.value.trim());
    if (els.statusFilter?.value && els.statusFilter.value !== "all") params.set("status", els.statusFilter.value);
    if (els.methodFilter?.value && els.methodFilter.value !== "all") params.set("payment_method", els.methodFilter.value);
    const patientValue = els.patientFilter?.value && els.patientFilter.value !== "all"
      ? els.patientFilter.value
      : currentUrl.get("patient_id");
    const serviceValue = els.serviceFilter?.value && els.serviceFilter.value !== "all"
      ? els.serviceFilter.value
      : currentUrl.get("service_id");
    if (patientValue) params.set("patient_id", patientValue);
    if (serviceValue) params.set("service_id", serviceValue);
    if (range.from) params.set("date_from", range.from);
    if (range.to) params.set("date_to", range.to);
    if (els.minAmountFilter?.value) params.set("min_amount", els.minAmountFilter.value);
    if (els.maxAmountFilter?.value) params.set("max_amount", els.maxAmountFilter.value);
    return params;
  }

  function syncFiltersToUrl() {
    const params = paymentFilterParams();
    params.delete("limit");
    const query = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }

  function renderFilterChips() {
    if (!els.filterChips) return;
    const chips = [];
    const statusMap = statusLabels;
    const methodMap = methodLabels;
    if (els.search?.value.trim()) chips.push(["search", `Поиск: ${els.search.value.trim()}`]);
    if (els.statusFilter?.value && els.statusFilter.value !== "all") chips.push(["status", statusMap[els.statusFilter.value] || els.statusFilter.value]);
    if (els.methodFilter?.value && els.methodFilter.value !== "all") chips.push(["method", methodMap[els.methodFilter.value] || els.methodFilter.value]);
    if (els.patientFilter?.value && els.patientFilter.value !== "all") chips.push(["patient", els.patientFilter.selectedOptions[0]?.textContent || "Пациент"]);
    if (els.serviceFilter?.value && els.serviceFilter.value !== "all") chips.push(["service", els.serviceFilter.selectedOptions[0]?.textContent || "Услуга"]);
    if (els.datePreset?.value && els.datePreset.value !== "all") chips.push(["date", els.datePreset.selectedOptions[0]?.textContent || "Период"]);
    if (els.minAmountFilter?.value) chips.push(["min", `От ${els.minAmountFilter.value}`]);
    if (els.maxAmountFilter?.value) chips.push(["max", `До ${els.maxAmountFilter.value}`]);
    els.filterChips.innerHTML = chips.map(([key, label]) => `
      <span class="filter-chip">${escapeHtml(label)}<button type="button" data-remove-filter="${key}" aria-label="Удалить фильтр">×</button></span>
    `).join("");
  }

  function resetFilters() {
    [els.search, els.dateFromFilter, els.dateToFilter, els.minAmountFilter, els.maxAmountFilter].forEach((input) => {
      if (input) input.value = "";
    });
    [els.statusFilter, els.methodFilter, els.patientFilter, els.serviceFilter, els.datePreset].forEach((select) => {
      if (select) select.value = "all";
    });
    loadAll();
  }

  function updateAmountPreview() {
    const option = els.serviceSelect.selectedOptions[0];
    if (!option?.dataset.price) {
      els.amountInput.value = "";
      return;
    }

    els.amountInput.value = money(option.dataset.price, option.dataset.currency || "RUB");
  }

  function updateMetrics() {
    const summary = state.summary;
    const paid = summary ? Number(summary.paid_amount || 0) : totalByStatus("paid");
    const pending = summary ? Number(summary.pending_amount || 0) : totalByStatus("pending");
    const today = summary ? Number(summary.today_amount || 0) : todayPaidTotal();
    const count = summary ? Number(summary.total_count || 0) : state.payments.length;

    document.getElementById("paidTotal").textContent = money(paid);
    document.getElementById("pendingTotal").textContent = money(pending);
    document.getElementById("paymentsCount").textContent = String(count);
    document.getElementById("todayTotal").textContent = money(today);
  }

  function totalByStatus(status) {
    return state.payments
      .filter((payment) => payment.status === status)
      .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  }

  function todayPaidTotal() {
    const today = new Date().toISOString().slice(0, 10);
    return state.payments
      .filter((payment) => payment.status === "paid" && String(payment.paid_at || "").startsWith(today))
      .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  }

  function filteredPayments() {
    const query = els.search.value.trim().toLowerCase();
    const status = els.statusFilter.value;
    const method = els.methodFilter.value;
    const patient = els.patientFilter.value;
    const service = els.serviceFilter.value;
    const dateFrom = els.dateFromFilter.value;
    const dateTo = els.dateToFilter.value;

    const filtered = state.payments.filter((payment) => {
      const haystack = [
        payment.id,
        payment.patient_name,
        payment.patient_email,
        payment.service_name,
        payment.appointment_id
      ].join(" ").toLowerCase();
      const createdDate = String(payment.created_at || payment.payment_date || "").slice(0, 10);

      return (!query || haystack.includes(query))
        && (status === "all" || payment.status === status)
        && (method === "all" || payment.payment_method === method || payment.method === method)
        && (patient === "all" || String(payment.patient_id) === patient)
        && (service === "all" || String(payment.service_id) === service)
        && (!dateFrom || createdDate >= dateFrom)
        && (!dateTo || createdDate <= dateTo);
    });

    return window.MedData?.sortItems?.(filtered, state.sort, {
      patient: (payment) => payment.patient_name || "",
      service: (payment) => payment.service_name || "",
      appointment: (payment) => payment.appointment_id || 0,
      amount: (payment) => payment.amount || 0,
      method: (payment) => payment.payment_method || payment.method || "",
      status: (payment) => payment.status || "",
      created: (payment) => payment.created_at || payment.payment_date || "",
      paid: (payment) => payment.paid_at || ""
    }) || filtered;
  }

  function render() {
    updateMetrics();

    const items = filteredPayments();
    els.list.innerHTML = "";

    if (!items.length) {
      window.MedUI?.showEmptyState?.(els.emptyState, {
        icon: "receipt",
        title: state.payments.length ? "Ничего не найдено" : "Платежей пока нет",
        description: state.payments.length ? "Измените фильтры платежей." : "Создайте платёж для пациента или дождитесь записи."
      });
      if (window.lucide) lucide.createIcons();
      return;
    }

    els.emptyState.hidden = true;
    els.list.innerHTML = items.map(paymentRow).join("");

    if (window.lucide) lucide.createIcons();
    window.MedData?.updateSortIndicators?.(els.tableHeader, state.sort);
  }

  function paymentRow(payment) {
    const status = payment.status || "pending";
    const method = payment.payment_method || payment.method || "cash";
    const appointment = payment.appointment_id
      ? `<span class="payment-appointment-link">#${escapeHtml(payment.appointment_id)}</span><span class="payment-row-note">${escapeHtml(formatAppointment(payment))}</span>`
      : `<span>—</span>`;

    return `
      <div class="table-row interactive" data-payment-id="${escapeHtml(payment.id)}">
        <div class="cell-main">
          <b>${escapeHtml(payment.patient_name || "Пациент")}</b>
          <span>${escapeHtml(payment.patient_email || `patient_id ${payment.patient_id || "—"}`)}</span>
        </div>
        <div class="cell-main">
          <b>${escapeHtml(payment.service_name || "Услуга")}</b>
          <span>#${escapeHtml(payment.service_id || "—")}</span>
        </div>
        <div>${appointment}</div>
        <div><b>${escapeHtml(money(payment.amount, payment.currency))}</b></div>
        <div>${escapeHtml(methodLabels[method] || method || "—")}</div>
        <div><button class="status ${escapeHtml(status)}" type="button" data-action="drawer" data-id="${escapeHtml(payment.id)}">${escapeHtml(statusLabels[status] || status)}</button></div>
        <div>${escapeHtml(formatDate(payment.created_at || payment.payment_date))}</div>
        <div>${escapeHtml(formatDate(payment.paid_at))}</div>
        <div class="payment-actions">
          <button class="action-btn" type="button" data-action="details" data-id="${escapeHtml(payment.id)}" title="Подробнее" aria-label="Подробнее">
            <i data-lucide="panel-right-open"></i>
          </button>
          ${status === "pending" ? `
            <button class="action-btn" type="button" data-action="mark-paid" data-id="${escapeHtml(payment.id)}" title="Отметить оплаченным" aria-label="Отметить оплаченным">
              <i data-lucide="check"></i>
            </button>
            <button class="action-btn delete" type="button" data-action="cancel" data-id="${escapeHtml(payment.id)}" title="Отменить" aria-label="Отменить">
              <i data-lucide="ban"></i>
            </button>
          ` : ""}
        </div>
      </div>
    `;
  }

  function formatAppointment(payment) {
    if (!payment.appointment_date) return "запись";
    return `${formatDate(payment.appointment_date)} ${payment.appointment_time || ""}`.trim();
  }

  async function openDrawer(paymentId) {
    const payment = state.payments.find((item) => String(item.id) === String(paymentId));
    if (!payment) return;

    state.drawerPayment = payment;
    state.history = [];
    els.drawerBackdrop.hidden = false;
    els.drawerTitle.textContent = `Платёж #${payment.id}`;
    els.drawerSubtitle.textContent = `${payment.patient_name || "Пациент"} · ${payment.service_name || "Услуга"}`;
    els.drawerStatus.value = payment.status || "pending";
    els.drawerMethod.value = payment.payment_method || payment.method || "cash";
    els.drawerComment.value = "";
    els.drawerContent.innerHTML = `<div class="loading">Загружаю историю...</div>`;

    try {
      state.history = await api(`/api/payments/${payment.id}/history`) || [];
    } catch (err) {
      console.error("PAYMENT HISTORY ERROR", err);
      state.history = [];
    }

    renderDrawer();
  }

  function renderDrawer() {
    const payment = state.drawerPayment;
    if (!payment) return;

    const status = payment.status || "pending";
    const method = payment.payment_method || payment.method || "cash";

    els.drawerContent.innerHTML = `
      <div class="payment-detail-grid">
        ${detailCard("Пациент", payment.patient_name || "Пациент")}
        ${detailCard("Email", payment.patient_email || "—")}
        ${detailCard("Услуга", payment.service_name || "Услуга")}
        ${detailCard("Запись", payment.appointment_id ? `#${payment.appointment_id} · ${formatAppointment(payment)}` : "—")}
        ${detailCard("Сумма", money(payment.amount, payment.currency))}
        ${detailCard("Статус", statusLabels[status] || status)}
        ${detailCard("Способ оплаты", methodLabels[method] || method || "—")}
        ${detailCard("Дата оплаты", formatDate(payment.paid_at, true))}
        ${detailCard("Создан", formatDate(payment.created_at, true))}
        ${detailCard("Комментарий", payment.comment || "—")}
      </div>

      <section class="payment-history">
        <h3 class="payment-history-title">История статусов</h3>
        ${state.history.length ? state.history.map(historyItem).join("") : `
          <div class="payment-history-item">
            <span>История пока пустая</span>
            <b>Изменений не найдено</b>
          </div>
        `}
      </section>
    `;

    if (window.lucide) lucide.createIcons();
  }

  function detailCard(label, value) {
    return `<div class="payment-detail-card"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`;
  }

  function historyItem(item) {
    const from = item.old_status ? statusLabels[item.old_status] || item.old_status : "Создание";
    const to = item.new_status ? statusLabels[item.new_status] || item.new_status : "—";
    return `
      <div class="payment-history-item">
        <span>${escapeHtml(formatDate(item.changed_at, true))}</span>
        <b>${escapeHtml(from)} → ${escapeHtml(to)}</b>
        <small>${escapeHtml(item.comment || item.changed_by_name || "Без комментария")}</small>
      </div>
    `;
  }

  function closeDrawer() {
    state.drawerPayment = null;
    state.history = [];
    els.drawerBackdrop.hidden = true;
  }

  async function changeStatus(paymentId, status, method, comment = "") {
    const updated = await api(`/api/payments/${paymentId}/status`, {
      method: "PUT",
      body: JSON.stringify({
        status,
        payment_method: method,
        comment
      })
    });

    state.payments = state.payments.map((item) => item.id === updated.id ? updated : item);
    state.summary = await api("/api/payments/summary");
    render();

    if (state.drawerPayment?.id === updated.id) {
      state.drawerPayment = updated;
      state.history = await api(`/api/payments/${updated.id}/history`) || [];
      renderDrawer();
    }

    return updated;
  }

  async function cancelPayment(paymentId) {
    const payment = state.payments.find((item) => String(item.id) === String(paymentId));
    const confirmed = await window.MedUI?.showConfirmModal?.({
      title: "Отменить платёж?",
      description: "Платёж получит статус «Отменено».",
      warning: "Действие может повлиять на отчёты и историю оплат.",
      confirmText: "Отменить платёж",
      cancelText: "Не отменять",
      details: [
        { label: "Пациент", value: payment?.patient_name || "—" },
        { label: "Услуга", value: payment?.service_name || "—" },
        { label: "Сумма", value: payment ? money(payment.amount, payment.currency) : "—" }
      ]
    });

    if (!confirmed) return;

    try {
      await changeStatus(paymentId, "cancelled", "cash", "Платёж отменён администратором");
      showToast("Платёж отменён", "success");
    } catch (err) {
      console.error("CANCEL PAYMENT ERROR", err);
      showToast(err.message || "Не удалось отменить платёж", "error");
    }
  }

  async function markPaid(paymentId) {
    try {
      const payment = state.payments.find((item) => String(item.id) === String(paymentId));
      await changeStatus(
        paymentId,
        "paid",
        payment?.payment_method && payment.payment_method !== "online" ? payment.payment_method : "card",
        "Платёж отмечен оплаченным администратором"
      );
      showToast("Платёж отмечен как оплаченный", "success");
    } catch (err) {
      console.error("MARK PAYMENT PAID ERROR", err);
      showToast(err.message || "Не удалось изменить статус", "error");
    }
  }

  function bindEvents() {
    els.serviceSelect.addEventListener("change", updateAmountPreview);

    [
      els.search,
      els.statusFilter,
      els.methodFilter,
      els.patientFilter,
      els.serviceFilter,
      els.datePreset,
      els.dateFromFilter,
      els.dateToFilter,
      els.minAmountFilter,
      els.maxAmountFilter
    ].forEach((control) => {
      const eventName = control === els.search ? "input" : "change";
      const handler = control === els.search
        ? (window.MedData?.debounce?.(loadAll, 400) || loadAll)
        : loadAll;
      control?.addEventListener(eventName, handler);
    });

    els.applyFilters?.addEventListener("click", loadAll);
    els.resetFilters?.addEventListener("click", resetFilters);
    els.filterChips?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-filter]");
      if (!button) return;
      const key = button.dataset.removeFilter;
      if (key === "search" && els.search) els.search.value = "";
      if (key === "status" && els.statusFilter) els.statusFilter.value = "all";
      if (key === "method" && els.methodFilter) els.methodFilter.value = "all";
      if (key === "patient" && els.patientFilter) els.patientFilter.value = "all";
      if (key === "service" && els.serviceFilter) els.serviceFilter.value = "all";
      if (key === "date") {
        if (els.datePreset) els.datePreset.value = "all";
        if (els.dateFromFilter) els.dateFromFilter.value = "";
        if (els.dateToFilter) els.dateToFilter.value = "";
      }
      if (key === "min" && els.minAmountFilter) els.minAmountFilter.value = "";
      if (key === "max" && els.maxAmountFilter) els.maxAmountFilter.value = "";
      loadAll();
    });

    els.list.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-action]");
      const row = event.target.closest("[data-payment-id]");
      if (!button && row) {
        window.location.href = `/payment-details.html?id=${encodeURIComponent(row.dataset.paymentId)}`;
        return;
      }
      if (!button) return;

      const id = button.dataset.id || button.closest("[data-payment-id]")?.dataset.paymentId;
      const action = button.dataset.action;

      if (action === "details") {
        window.location.href = `/payment-details.html?id=${encodeURIComponent(id)}`;
        return;
      }
      if (action === "drawer") {
        openDrawer(id);
        return;
      }
      if (action === "mark-paid") {
        await markPaid(id);
        return;
      }
      if (action === "cancel") await cancelPayment(id);
    });

    els.closeDrawer.addEventListener("click", closeDrawer);
    els.drawerBackdrop.addEventListener("click", (event) => {
      if (event.target === els.drawerBackdrop) closeDrawer();
    });

    els.saveStatus.addEventListener("click", async () => {
      if (!state.drawerPayment) return;

      window.MedUI?.setButtonLoading?.(els.saveStatus, true, "Сохранение...");
      try {
        await changeStatus(
          state.drawerPayment.id,
          els.drawerStatus.value,
          els.drawerMethod.value,
          els.drawerComment.value.trim()
        );
        els.drawerComment.value = "";
        showToast("Статус платежа обновлён", "success");
      } catch (err) {
        console.error("SAVE PAYMENT STATUS ERROR", err);
        showToast(err.message || "Не удалось сохранить статус", "error");
      } finally {
        window.MedUI?.setButtonLoading?.(els.saveStatus, false);
      }
    });

    els.form.addEventListener("submit", async (event) => {
      event.preventDefault();

      const patientId = Number(els.patientSelect.value);
      const serviceId = Number(els.serviceSelect.value);
      window.MedUI?.clearFormErrors?.(els.form);
      if (!patientId || !serviceId) {
        if (!patientId) window.MedUI?.showFieldError?.(els.patientSelect, "Выберите пациента");
        if (!serviceId) window.MedUI?.showFieldError?.(els.serviceSelect, "Выберите услугу");
        showToast("Проверьте поля формы", "warning");
        return;
      }

      const submitButton = els.form.querySelector("button[type='submit']");
      window.MedUI?.setButtonLoading?.(submitButton, true, "Сохранение...");

      try {
        const created = await api("/api/payments", {
          method: "POST",
          body: JSON.stringify({
            patient_id: patientId,
            service_id: serviceId,
            payment_method: els.methodSelect.value,
            status: els.statusSelect.value,
            comment: els.commentInput.value.trim()
          })
        });

        state.payments.unshift(created);
        state.summary = await api("/api/payments/summary");
        els.form.reset();
        updateAmountPreview();
        render();
        showToast("Платёж создан", "success");
      } catch (err) {
        console.error("CREATE PAYMENT ERROR", err);
        showToast(err.message || "Не удалось создать платёж", "error");
      } finally {
        window.MedUI?.setButtonLoading?.(submitButton, false);
      }
    });

    window.addEventListener("medsecure:settings", render);
    window.MedData?.bindSortHeaders?.(els.tableHeader, state.sort, render);
  }

  bindEvents();
  applyInitialFilters();
  loadAll();
});
