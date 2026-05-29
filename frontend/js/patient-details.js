(function () {
  "use strict";

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    if (!window.DetailUI?.requireAuth?.()) return;
    DetailUI.setupSidebarRole();
    DetailUI.setUserInfo();
    DetailUI.setBackButton("/human.html");

    const id = DetailUI.getId();
    const loading = document.getElementById("detailsLoading");
    const error = document.getElementById("detailsError");
    const content = document.getElementById("detailsContent");

    if (!id) {
      loading.hidden = true;
      DetailUI.error(error, "В URL не указан корректный ID пациента.");
      return;
    }

    try {
      DetailUI.loading(loading);
      const data = await DetailUI.api(`/api/details/patients/${id}`);
      loading.hidden = true;
      render(data, content);
    } catch (err) {
      loading.hidden = true;
      DetailUI.error(error, err.message, err.status);
    }
  }

  function render(data, content) {
    const patient = data.patient || {};
    document.getElementById("detailsTitle").textContent = patient.name || "Пациент";
    document.getElementById("detailsSubtitle").textContent = `${patient.email || "Email не указан"} · ${patient.phone || "Телефон не указан"}`;

    const edit = document.getElementById("editPatientLink");
    if (edit && data.can_edit) edit.hidden = false;

    content.hidden = false;
    content.innerHTML = `
      <section class="card details-card">
        <h2>Профиль</h2>
        <div class="details-facts">
          ${DetailUI.fact("Имя", patient.first_name || patient.name)}
          ${DetailUI.fact("Фамилия", patient.last_name || "—")}
          ${DetailUI.fact("Email", patient.email)}
          ${DetailUI.fact("Телефон", patient.phone)}
          ${DetailUI.fact("Дата рождения", DetailUI.date(patient.date_of_birth))}
          ${DetailUI.fact("Возраст", patient.age ? `${patient.age}` : "—")}
          ${DetailUI.fact("Дата регистрации", DetailUI.date(patient.created_at))}
          ${DetailUI.fact("Статус", DetailUI.statusLabels[patient.status] || patient.status)}
          ${DetailUI.fact("Диагноз", patient.diagnosis || "—")}
        </div>
      </section>

      <section class="card details-panel-card">
        <div class="details-section">
          <div class="details-section-title"><h2>История записей</h2></div>
          <div class="details-list">${appointmentsHtml(data.appointments || [])}</div>
        </div>

        <div class="details-section">
          <div class="details-section-title"><h2>История платежей</h2></div>
          <div class="details-list">${paymentsHtml(data.payments || [], data.payments_visible)}</div>
        </div>
      </section>

      <section class="card details-panel-card details-wide">
        <div id="patientMedicalCard" class="medical-card-widget">
          <div class="loading">Загрузка медицинской карты...</div>
        </div>
      </section>
    `;

    const patientId = patient.patient_id || patient.id;
    if (patientId) {
      window.MedicalCardUI?.initCard?.({
        container: "#patientMedicalCard",
        patientId,
        title: "Медицинская карта"
      });
    }

    DetailUI.refreshIcons();
  }

  function appointmentsHtml(items) {
    if (!items.length) return DetailUI.empty("Записей пока нет", "История приёмов появится после записи пациента.", "calendar-x");
    return items.map((item) => `
      <article class="details-row interactive" data-href="/appointment-details.html?id=${encodeURIComponent(item.id)}">
        <div><b>${DetailUI.escapeHtml(DetailUI.date(item.date))}</b><span>${DetailUI.escapeHtml(DetailUI.time(item.time))}</span></div>
        <div><b>${DetailUI.escapeHtml(item.service_name || "Услуга")}</b><span>${DetailUI.escapeHtml(item.doctor_name || "Врач")}</span></div>
        <span class="status-badge ${DetailUI.escapeHtml(item.status || "active")}">${DetailUI.escapeHtml(DetailUI.statusLabels[item.status] || item.status || "Активна")}</span>
      </article>
    `).join("");
  }

  function paymentsHtml(items, visible) {
    if (!visible) return DetailUI.empty("Платежи недоступны", "Врач не видит платежи пациентов.", "shield-alert");
    if (!items.length) return DetailUI.empty("Платежей пока нет", "История оплат появится после создания платежей.", "receipt");
    return items.map((item) => `
      <article class="details-row interactive" data-href="/payment-details.html?id=${encodeURIComponent(item.id)}">
        <div><b>${DetailUI.escapeHtml(DetailUI.money(item.amount, item.currency))}</b><span>${DetailUI.escapeHtml(DetailUI.date(item.created_at || item.payment_date))}</span></div>
        <div><b>${DetailUI.escapeHtml(item.service_name || "Услуга")}</b><span>${DetailUI.escapeHtml(item.appointment_id ? `Запись #${item.appointment_id}` : "Без записи")}</span></div>
        <span class="status-badge ${DetailUI.escapeHtml(item.status || "pending")}">${DetailUI.escapeHtml(DetailUI.statusLabels[item.status] || item.status || "pending")}</span>
      </article>
    `).join("");
  }
})();
