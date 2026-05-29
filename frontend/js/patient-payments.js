(function () {
  "use strict";

  const statusLabels = {
    paid: "Оплачено",
    pending: "Ожидает оплаты",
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

  let payments = [];
  let selectedPayment = null;
  let sortState = { key: "created", direction: "desc" };

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.requirePatient?.()) return;

    setupShell();
    bindNavigation();
    bindDetails();
    bindPayModal();
    applyInitialFilters();
    const debouncedSearch = window.MedData?.debounce?.(loadPayments, 400) || loadPayments;
    document.getElementById("patientPaymentSearch")?.addEventListener("input", debouncedSearch);
    document.getElementById("patientPaymentStatusFilter")?.addEventListener("change", loadPayments);
    document.getElementById("patientPaymentMethodFilter")?.addEventListener("change", loadPayments);
    document.getElementById("patientPaymentDatePreset")?.addEventListener("change", (event) => {
      const custom = document.querySelector("[data-payment-date-custom]");
      if (custom) custom.hidden = event.target.value !== "custom";
      loadPayments();
    });
    document.getElementById("patientPaymentDateFrom")?.addEventListener("change", loadPayments);
    document.getElementById("patientPaymentDateTo")?.addEventListener("change", loadPayments);
    document.getElementById("patientPaymentMinAmount")?.addEventListener("change", loadPayments);
    document.getElementById("patientPaymentMaxAmount")?.addEventListener("change", loadPayments);
    document.getElementById("applyPatientPaymentFilters")?.addEventListener("click", loadPayments);
    document.getElementById("resetPatientPaymentFilters")?.addEventListener("click", resetFilters);
    document.getElementById("patientPaymentFilterChips")?.addEventListener("click", onFilterChipClick);
    document.getElementById("patientPaymentSort")?.addEventListener("change", (event) => {
      const [key, direction] = String(event.target.value || "created:desc").split(":");
      sortState = { key, direction };
      renderPayments();
    });
    loadPayments();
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
      logoutBtn.addEventListener("click", () => window.AuthGuard?.logout?.());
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

  function bindDetails() {
    const modal = document.getElementById("paymentDetailsModal");
    document.getElementById("closePaymentDetailsBtn")?.addEventListener("click", closeDetails);
    modal?.addEventListener("click", (event) => {
      if (event.target === modal) closeDetails();
    });

    document.getElementById("paymentsList")?.addEventListener("click", (event) => {
      const payButton = event.target.closest("[data-pay-payment]");
      if (payButton) {
        event.preventDefault();
        event.stopPropagation();
        const payment = payments.find((item) => String(item.id) === payButton.dataset.payPayment);
        if (payment) openPayModal(payment);
        return;
      }

      const row = event.target.closest("[data-payment-id]");
      if (!row) return;
      window.location.href = `/payment-details.html?id=${encodeURIComponent(row.dataset.paymentId)}`;
    });
  }

  function bindPayModal() {
    const modal = document.getElementById("paymentPayModal");
    document.getElementById("closePaymentPayBtn")?.addEventListener("click", closePayModal);
    document.getElementById("cancelPaymentPayBtn")?.addEventListener("click", closePayModal);
    document.getElementById("confirmPaymentPayBtn")?.addEventListener("click", confirmPayment);
    modal?.addEventListener("click", (event) => {
      if (event.target === modal) closePayModal();
    });
  }

  async function loadPayments() {
    const loading = document.getElementById("paymentsLoading");
    const error = document.getElementById("paymentsError");
    const content = document.getElementById("paymentsContent");

    loading.hidden = false;
    error.hidden = true;
    content.hidden = true;

    try {
      const params = paymentFilterParams();
      syncFiltersToUrl(params);
      renderFilterChips();
      payments = await patientFetch(`/patient/payments${params.toString() ? `?${params.toString()}` : ""}`) || [];
      renderSummary();
      renderPayments();
      loading.hidden = true;
      content.hidden = false;
    } catch (err) {
      console.error("PATIENT PAYMENTS LOAD ERROR:", err);
      showError(error, "Не удалось загрузить платежи пациента");
      loading.hidden = true;
    } finally {
      if (window.lucide) window.lucide.createIcons();
    }
  }

  function renderSummary() {
    const total = payments.reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const paid = payments
      .filter((item) => item.status === "paid")
      .reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const pending = payments
      .filter((item) => (item.status || "pending") === "pending")
      .reduce((sum, item) => sum + Number(item.amount || 0), 0);

    document.getElementById("paymentsTotal").textContent = money(total);
    document.getElementById("paymentsPaid").textContent = money(paid);
    document.getElementById("paymentsPending").textContent = money(pending);
  }

  function renderPayments() {
    const container = document.getElementById("paymentsList");
    const items = filteredPayments();

    container.innerHTML = items.length
      ? items.map(paymentHtml).join("")
      : `
        <div class="empty-state">
          <i data-lucide="receipt"></i>
          <h3>${escapeHtml(payments.length ? "Платежей с таким статусом нет" : "У вас пока нет платежей")}</h3>
          <p>${escapeHtml(payments.length ? "Выберите другой статус." : "После записи на услугу платёж появится здесь.")}</p>
        </div>
      `;
  }

  function filteredPayments() {
    const status = document.getElementById("patientPaymentStatusFilter")?.value || "all";
    const method = document.getElementById("patientPaymentMethodFilter")?.value || "all";
    const query = window.MedData?.normalizeText?.(document.getElementById("patientPaymentSearch")?.value || "") || "";
    const filtered = payments
      .filter((payment) => {
        if (!query) return true;
        const searchable = window.MedData?.normalizeText?.([
          payment.id,
          payment.appointment_id,
          payment.service_name,
          payment.doctor_name
        ].join(" ")) || "";
        return searchable.includes(query);
      })
      .filter((payment) => status === "all" || payment.status === status)
      .filter((payment) => method === "all" || payment.payment_method === method || payment.method === method);

    return window.MedData?.sortItems?.(filtered, sortState, {
      created: (payment) => payment.created_at || payment.payment_date || payment.appointment_date || "",
      amount: (payment) => payment.amount || 0,
      status: (payment) => payment.status || "",
      service: (payment) => payment.service_name || ""
    }) || filtered;
  }

  function paymentFilterParams() {
    const params = new URLSearchParams({ limit: "300" });
    const search = document.getElementById("patientPaymentSearch")?.value.trim();
    const status = document.getElementById("patientPaymentStatusFilter")?.value || "all";
    const method = document.getElementById("patientPaymentMethodFilter")?.value || "all";
    const range = window.MedData?.rangeForPreset?.(
      document.getElementById("patientPaymentDatePreset")?.value || "all",
      document.getElementById("patientPaymentDateFrom")?.value,
      document.getElementById("patientPaymentDateTo")?.value
    ) || { from: "", to: "" };
    const min = document.getElementById("patientPaymentMinAmount")?.value;
    const max = document.getElementById("patientPaymentMaxAmount")?.value;
    if (search) params.set("search", search);
    if (status !== "all") params.set("status", status);
    if (method !== "all") params.set("payment_method", method);
    if (range.from) params.set("date_from", range.from);
    if (range.to) params.set("date_to", range.to);
    if (min) params.set("min_amount", min);
    if (max) params.set("max_amount", max);
    return params;
  }

  function syncFiltersToUrl(params) {
    const next = new URLSearchParams(params);
    next.delete("limit");
    const query = next.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }

  function renderFilterChips() {
    const host = document.getElementById("patientPaymentFilterChips");
    if (!host) return;
    const chips = [];
    const search = document.getElementById("patientPaymentSearch")?.value.trim();
    const status = document.getElementById("patientPaymentStatusFilter");
    const method = document.getElementById("patientPaymentMethodFilter");
    const preset = document.getElementById("patientPaymentDatePreset");
    const min = document.getElementById("patientPaymentMinAmount")?.value;
    const max = document.getElementById("patientPaymentMaxAmount")?.value;
    if (search) chips.push(["search", `Поиск: ${search}`]);
    if (status?.value && status.value !== "all") chips.push(["status", statusLabels[status.value] || status.value]);
    if (method?.value && method.value !== "all") chips.push(["method", methodLabels[method.value] || method.value]);
    if (preset?.value && preset.value !== "all") chips.push(["date", preset.selectedOptions[0]?.textContent || "Период"]);
    if (min) chips.push(["min", `От ${min}`]);
    if (max) chips.push(["max", `До ${max}`]);
    host.innerHTML = chips.map(([key, label]) => `
      <span class="filter-chip">${escapeHtml(label)}<button type="button" data-remove-filter="${key}" aria-label="Удалить фильтр">×</button></span>
    `).join("");
  }

  function resetFilters() {
    ["patientPaymentSearch", "patientPaymentDateFrom", "patientPaymentDateTo", "patientPaymentMinAmount", "patientPaymentMaxAmount"].forEach((id) => {
      const node = document.getElementById(id);
      if (node) node.value = "";
    });
    ["patientPaymentStatusFilter", "patientPaymentMethodFilter", "patientPaymentDatePreset"].forEach((id) => {
      const node = document.getElementById(id);
      if (node) node.value = "all";
    });
    const custom = document.querySelector("[data-payment-date-custom]");
    if (custom) custom.hidden = true;
    loadPayments();
  }

  function onFilterChipClick(event) {
    const button = event.target.closest("[data-remove-filter]");
    if (!button) return;
    const key = button.dataset.removeFilter;
    if (key === "search") document.getElementById("patientPaymentSearch").value = "";
    if (key === "status") document.getElementById("patientPaymentStatusFilter").value = "all";
    if (key === "method") document.getElementById("patientPaymentMethodFilter").value = "all";
    if (key === "date") {
      document.getElementById("patientPaymentDatePreset").value = "all";
      document.getElementById("patientPaymentDateFrom").value = "";
      document.getElementById("patientPaymentDateTo").value = "";
      const custom = document.querySelector("[data-payment-date-custom]");
      if (custom) custom.hidden = true;
    }
    if (key === "min") document.getElementById("patientPaymentMinAmount").value = "";
    if (key === "max") document.getElementById("patientPaymentMaxAmount").value = "";
    loadPayments();
  }

  function applyInitialFilters() {
    const params = new URLSearchParams(window.location.search);
    const search = document.getElementById("patientPaymentSearch");
    if (search) search.value = params.get("search") || "";
    const status = document.getElementById("patientPaymentStatusFilter");
    if (status && params.get("status")) status.value = params.get("status");
    const method = document.getElementById("patientPaymentMethodFilter");
    if (method && params.get("payment_method")) method.value = params.get("payment_method");
    const min = document.getElementById("patientPaymentMinAmount");
    const max = document.getElementById("patientPaymentMaxAmount");
    if (min) min.value = params.get("min_amount") || "";
    if (max) max.value = params.get("max_amount") || "";
    if (params.get("date_from") || params.get("date_to")) {
      const preset = document.getElementById("patientPaymentDatePreset");
      if (preset) preset.value = "custom";
      const custom = document.querySelector("[data-payment-date-custom]");
      if (custom) custom.hidden = false;
      document.getElementById("patientPaymentDateFrom").value = params.get("date_from") || "";
      document.getElementById("patientPaymentDateTo").value = params.get("date_to") || "";
    }
  }

  function paymentHtml(payment) {
    const status = payment.status || "pending";
    const method = payment.payment_method || payment.method || "online";
    const canPay = status === "pending";

    return `
      <div class="data-row payment-row interactive" data-payment-id="${escapeHtml(payment.id)}">
        <div>
          <b>${escapeHtml(payment.service_name || "Услуга")}</b>
          <span>${escapeHtml(payment.appointment_id ? `Запись #${payment.appointment_id}` : `Платёж #${payment.id}`)}</span>
        </div>
        <div class="payment-amount">${escapeHtml(money(payment.amount, payment.currency))}</div>
        <span>${escapeHtml(formatAppointmentDate(payment))}</span>
        <span class="status-badge ${statusClass(status)}">${escapeHtml(statusLabels[status] || status)}</span>
        <div class="payment-action">
          ${canPay ? `
            <button class="btn btn-primary" type="button" data-pay-payment="${escapeHtml(payment.id)}">
              <i data-lucide="credit-card"></i>
              Оплатить
            </button>
          ` : `<span>${escapeHtml(methodLabels[method] || method || "—")}</span>`}
        </div>
      </div>
    `;
  }

  async function openDetails(payment) {
    const historyHtml = await historyMarkup(payment);
    document.getElementById("paymentDetails").innerHTML = [
      detailLine("Услуга", payment.service_name || "Услуга"),
      detailLine("Сумма", money(payment.amount, payment.currency)),
      detailLine("Статус", statusLabels[payment.status] || payment.status || "Ожидает оплаты"),
      detailLine("Способ оплаты", methodLabels[payment.payment_method || payment.method] || payment.payment_method || "—"),
      detailLine("Дата записи", formatAppointmentDate(payment)),
      detailLine("Дата оплаты", formatDate(payment.paid_at)),
      detailLine("Запись", payment.appointment_id ? `#${payment.appointment_id}` : "—"),
      historyHtml
    ].join("");
    document.getElementById("paymentDetailsModal").hidden = false;
    if (window.lucide) window.lucide.createIcons();
  }

  async function historyMarkup(payment) {
    try {
      const history = await patientFetch(`/patient/payments/${payment.id}/history`) || [];
      if (!history.length) return "";

      return `
        <div class="payment-history-list">
          <h3>История</h3>
          ${history.map((item) => `
            <div class="payment-history-item">
              <span>${escapeHtml(formatDate(item.changed_at))}</span>
              <b>${escapeHtml(historyLabel(item))}</b>
            </div>
          `).join("")}
        </div>
      `;
    } catch (err) {
      console.error("PATIENT PAYMENT HISTORY LOAD ERROR", err);
      return "";
    }
  }

  function historyLabel(item) {
    const from = item.old_status ? statusLabels[item.old_status] || item.old_status : "Создан";
    const to = item.new_status ? statusLabels[item.new_status] || item.new_status : "—";
    return `${from} → ${to}`;
  }

  function closeDetails() {
    document.getElementById("paymentDetailsModal").hidden = true;
  }

  function openPayModal(payment) {
    selectedPayment = payment;
    document.getElementById("paymentPayDetails").innerHTML = [
      detailLine("Услуга", payment.service_name || "Услуга"),
      detailLine("Сумма", money(payment.amount, payment.currency)),
      detailLine("Дата записи", formatAppointmentDate(payment)),
      detailLine("Способ", "Онлайн-оплата")
    ].join("");
    document.getElementById("paymentPayModal").hidden = false;
    if (window.lucide) window.lucide.createIcons();
  }

  function closePayModal() {
    selectedPayment = null;
    document.getElementById("paymentPayModal").hidden = true;
  }

  async function confirmPayment() {
    if (!selectedPayment) return;

    const button = document.getElementById("confirmPaymentPayBtn");
    window.MedUI?.setButtonLoading?.(button, true, "Оплата...");

    try {
      const updated = await patientFetch(`/patient/payments/${selectedPayment.id}/pay`, {
        method: "POST",
        body: JSON.stringify({})
      });

      payments = payments.map((item) => item.id === updated.id ? updated : item);
      closePayModal();
      renderSummary();
      renderPayments();
      showToast("Оплата прошла успешно", "success");
    } catch (err) {
      console.error("PATIENT PAYMENT CONFIRM ERROR:", err);
      showToast(err.message || "Не удалось оплатить платёж", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(button, false);
    }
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

    if (response.status === 401) {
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

  function showError(container, message) {
    container.className = "error-state";
    container.innerHTML = `<h3>${escapeHtml(message)}</h3><p>Попробуйте обновить страницу.</p>`;
    container.hidden = false;
  }

  function showToast(message, type = "info") {
    window.MedUI?.showToast?.(message, type);
  }

  function statusClass(status) {
    return `status-${["paid", "pending", "cancelled", "failed", "refunded"].includes(status) ? status : "pending"}`;
  }

  function formatAppointmentDate(payment) {
    if (!payment.appointment_date) return formatDate(payment.payment_date);
    return `${formatDate(payment.appointment_date)} ${payment.appointment_time || ""}`.trim();
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(String(value).includes("T") ? value : `${String(value).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "long", year: "numeric" });
  }

  function money(value, currency = "RUB") {
    return Number(value || 0).toLocaleString("ru-RU", {
      style: "currency",
      currency: currency || "RUB",
      maximumFractionDigits: currency === "RUB" ? 0 : 2
    });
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
