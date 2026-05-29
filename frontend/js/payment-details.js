(function () {
  "use strict";

  let currentData = null;

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    if (!window.DetailUI?.requireAuth?.()) return;
    DetailUI.setupSidebarRole();
    DetailUI.setUserInfo();
    DetailUI.setBackButton(DetailUI.role() === "patient" ? "/patient-payments.html" : "/payments.html");

    const id = DetailUI.getId();
    const loading = document.getElementById("detailsLoading");
    const error = document.getElementById("detailsError");

    if (!id) {
      loading.hidden = true;
      DetailUI.error(error, "В URL не указан корректный ID платежа.");
      return;
    }

    await load(id);
  }

  async function load(id) {
    const loading = document.getElementById("detailsLoading");
    const error = document.getElementById("detailsError");
    const content = document.getElementById("detailsContent");

    try {
      DetailUI.loading(loading);
      error.hidden = true;
      content.hidden = true;
      currentData = await DetailUI.api(`/api/details/payments/${id}`);
      loading.hidden = true;
      render(currentData, content);
    } catch (err) {
      loading.hidden = true;
      DetailUI.error(error, err.message, err.status);
    }
  }

  function render(data, content) {
    const payment = data.payment || {};
    document.getElementById("detailsTitle").textContent = `Платёж #${payment.id}`;
    document.getElementById("detailsSubtitle").textContent = `${payment.patient_name || "Пациент"} · ${payment.service_name || "Услуга"} · ${DetailUI.money(payment.amount, payment.currency)}`;
    renderActions(data);

    content.hidden = false;
    content.innerHTML = `
      <section class="card details-card">
        <h2>Платёж</h2>
        <div class="details-facts">
          ${DetailUI.fact("Пациент", payment.patient_name)}
          ${DetailUI.fact("Запись", payment.appointment_id ? `#${payment.appointment_id}` : "—")}
          ${DetailUI.fact("Услуга", payment.service_name)}
          ${DetailUI.fact("Сумма", DetailUI.money(payment.amount, payment.currency))}
          ${DetailUI.fact("Валюта", payment.currency || "RUB")}
          ${DetailUI.fact("Статус", DetailUI.statusLabels[payment.status] || payment.status)}
          ${DetailUI.fact("Способ оплаты", DetailUI.methodLabels[payment.payment_method] || payment.payment_method || "—")}
          ${DetailUI.fact("Дата создания", DetailUI.date(payment.created_at || payment.payment_date, true))}
          ${DetailUI.fact("Дата оплаты", DetailUI.date(payment.paid_at, true))}
        </div>
      </section>

      <section class="card details-panel-card">
        ${adminStatusForm(data)}
        <div class="details-section">
          <div class="details-section-title"><h2>История платежа</h2></div>
          <div class="details-list">${historyHtml(data.history || [])}</div>
        </div>
      </section>
    `;

    bindStatusForm();
    DetailUI.refreshIcons();
  }

  function renderActions(data) {
    const actions = document.getElementById("paymentActions");
    const buttons = [
      `<button class="btn btn-secondary" id="detailsBackBtn" type="button"><i data-lucide="arrow-left"></i>Назад</button>`
    ];

    if (data.payment?.appointment_id) {
      buttons.push(`<a class="btn btn-secondary" href="/appointment-details.html?id=${encodeURIComponent(data.payment.appointment_id)}"><i data-lucide="calendar"></i>Запись</a>`);
    }
    if (data.permissions?.can_pay) {
      buttons.push(`<button class="btn btn-primary" type="button" data-payment-action="pay"><i data-lucide="credit-card"></i>Оплатить</button>`);
    }

    actions.innerHTML = buttons.join("");
    DetailUI.setBackButton(DetailUI.role() === "patient" ? "/patient-payments.html" : "/payments.html");
    actions.querySelector("[data-payment-action='pay']")?.addEventListener("click", pay);
  }

  function adminStatusForm(data) {
    if (!data.permissions?.can_change_status) return "";
    const payment = data.payment || {};
    return `
      <div class="details-section">
        <div class="details-section-title"><h2>Изменить статус</h2></div>
        <form class="details-status-form" id="paymentStatusForm">
          <label>Статус
            <select id="paymentStatusInput">
              ${["pending", "paid", "cancelled", "failed", "refunded"].map((status) => `
                <option value="${status}" ${payment.status === status ? "selected" : ""}>${DetailUI.statusLabels[status] || status}</option>
              `).join("")}
            </select>
          </label>
          <label>Способ
            <select id="paymentMethodInput">
              ${["cash", "card", "online", "balance"].map((method) => `
                <option value="${method}" ${(payment.payment_method || payment.method) === method ? "selected" : ""}>${DetailUI.methodLabels[method] || method}</option>
              `).join("")}
            </select>
          </label>
          <label>Комментарий
            <input id="paymentCommentInput" type="text" placeholder="Комментарий к изменению">
          </label>
          <button class="btn btn-primary" type="submit"><i data-lucide="save"></i>Сохранить статус</button>
        </form>
      </div>
    `;
  }

  function bindStatusForm() {
    document.getElementById("paymentStatusForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = event.currentTarget.querySelector("button");
      window.MedUI?.setButtonLoading?.(button, true, "Сохранение...");
      try {
        await DetailUI.api(`/api/payments/${currentData.payment.id}/status`, {
          method: "PUT",
          body: JSON.stringify({
            status: document.getElementById("paymentStatusInput").value,
            payment_method: document.getElementById("paymentMethodInput").value,
            comment: document.getElementById("paymentCommentInput").value.trim()
          })
        });
        window.MedUI?.showToast?.("Статус платежа обновлён", "success");
        await load(currentData.payment.id);
      } catch (err) {
        window.MedUI?.showToast?.(err.message || "Не удалось сохранить статус", "error");
      } finally {
        window.MedUI?.setButtonLoading?.(button, false);
      }
    });
  }

  async function pay() {
    if (!currentData?.payment?.id) return;
    try {
      await DetailUI.api(`/patient/payments/${currentData.payment.id}/pay`, {
        method: "POST",
        body: JSON.stringify({})
      });
      window.MedUI?.showToast?.("Оплата прошла успешно", "success");
      await load(currentData.payment.id);
    } catch (err) {
      window.MedUI?.showToast?.(err.message || "Не удалось оплатить платёж", "error");
    }
  }

  function historyHtml(items) {
    if (!items.length) return DetailUI.empty("История отсутствует", "Изменения платежа пока не зафиксированы.", "history");
    return items.map((item) => {
      const from = item.old_status ? DetailUI.statusLabels[item.old_status] || item.old_status : "Создание";
      const to = item.new_status ? DetailUI.statusLabels[item.new_status] || item.new_status : "—";
      return `
        <div class="details-history-item">
          <span>${DetailUI.escapeHtml(DetailUI.date(item.changed_at, true))}</span>
          <b>${DetailUI.escapeHtml(from)} → ${DetailUI.escapeHtml(to)}</b>
          <span>${DetailUI.escapeHtml(item.comment || item.changed_by_name || "Без комментария")}</span>
        </div>
      `;
    }).join("");
  }
})();
