(function () {
  "use strict";

  let currentData = null;

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    if (!window.DetailUI?.requireAuth?.()) return;
    DetailUI.setupSidebarRole();
    DetailUI.setUserInfo();
    DetailUI.setBackButton(backPath());

    const id = DetailUI.getId();
    const loading = document.getElementById("detailsLoading");
    const error = document.getElementById("detailsError");

    if (!id) {
      loading.hidden = true;
      DetailUI.error(error, "В URL не указан корректный ID записи.");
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
      currentData = await DetailUI.api(`/api/details/appointments/${id}`);
      loading.hidden = true;
      render(currentData, content);
    } catch (err) {
      loading.hidden = true;
      DetailUI.error(error, err.message, err.status);
    }
  }

  function backPath() {
    const role = DetailUI.role();
    if (role === "doctor") return "/doctor-schedule.html";
    if (role === "patient") return "/patient-appointments.html";
    return "/calendar.html";
  }

  function render(data, content) {
    const appointment = data.appointment || {};
    document.getElementById("detailsTitle").textContent = `Запись #${appointment.id}`;
    document.getElementById("detailsSubtitle").textContent = `${DetailUI.date(appointment.date)} · ${DetailUI.time(appointment.time)} · ${appointment.service_name || "Услуга"}`;
    renderActions(data);

    content.hidden = false;
    content.innerHTML = `
      <section class="card details-card">
        <h2>Запись</h2>
        <div class="details-facts">
          ${DetailUI.fact("Пациент", appointment.patient_name)}
          ${DetailUI.fact("Врач", appointment.doctor_name)}
          ${DetailUI.fact("Услуга", appointment.service_name)}
          ${DetailUI.fact("Дата", DetailUI.date(appointment.date))}
          ${DetailUI.fact("Время", DetailUI.time(appointment.time))}
          ${DetailUI.fact("Статус", DetailUI.statusLabels[appointment.status] || appointment.status)}
          ${DetailUI.fact("Комментарий", appointment.comment || "—")}
        </div>
      </section>

      <section class="card details-panel-card">
        <div class="details-section">
          <div class="details-section-title"><h2>Связанный платёж</h2></div>
          <div class="details-list">${paymentHtml(data.linked_payment, data.payment_visible)}</div>
        </div>
        <div class="details-section">
          <div class="details-section-title">
            <h2>Медицинская карта</h2>
            <div class="medical-card-row-actions">
              ${data.permissions?.can_manage_medical_record ? `<button class="btn btn-secondary" type="button" data-med-appointment-action="record"><i data-lucide="${data.medical_record ? "edit-3" : "file-plus"}"></i>${data.medical_record ? "Изменить" : "Заполнить"}</button>` : ""}
              ${data.permissions?.can_upload_medical_file ? `<button class="btn btn-secondary" type="button" data-med-appointment-action="file"><i data-lucide="paperclip"></i>Файл</button>` : ""}
            </div>
          </div>
          <div class="details-list">${medicalHtml(data)}</div>
        </div>
        <div class="details-section">
          <div class="details-section-title"><h2>История изменений</h2></div>
          <div class="details-list">${historyHtml(data.history || [])}</div>
        </div>
      </section>
    `;

    bindMedicalActions(data);
    DetailUI.refreshIcons();
  }

  function renderActions(data) {
    const actions = document.getElementById("appointmentActions");
    const role = DetailUI.role();
    const buttons = [
      `<button class="btn btn-secondary" id="detailsBackBtn" type="button"><i data-lucide="arrow-left"></i>Назад</button>`
    ];

    if (data.permissions?.can_edit) {
      buttons.push(`<a class="btn btn-secondary" href="${backPath()}"><i data-lucide="edit-3"></i>Редактировать</a>`);
    }
    if (data.permissions?.can_cancel && !["completed", "cancelled"].includes(data.appointment?.status)) {
      buttons.push(`<button class="btn btn-secondary" type="button" data-appointment-action="cancel"><i data-lucide="x-circle"></i>Отменить</button>`);
    }
    if (data.permissions?.can_complete && !["completed", "cancelled"].includes(data.appointment?.status)) {
      buttons.push(`<button class="btn btn-primary" type="button" data-appointment-action="complete"><i data-lucide="check-circle"></i>Завершить</button>`);
    }

    actions.innerHTML = buttons.join("");
    DetailUI.setBackButton(backPath());
    actions.querySelector("[data-appointment-action='cancel']")?.addEventListener("click", () => runAction("cancel", role));
    actions.querySelector("[data-appointment-action='complete']")?.addEventListener("click", () => runAction("complete", role));
  }

  async function runAction(action, role) {
    if (!currentData?.appointment?.id) return;
    const id = currentData.appointment.id;

    if (action === "complete" && currentData.permissions?.can_manage_medical_record && !medicalRecordFilled(currentData.medical_record)) {
      const saved = await openAppointmentRecordModal(currentData);
      if (!saved) return;
      currentData.medical_record = saved;
    }

    const confirmed = action === "cancel"
      ? await window.MedUI?.showConfirmModal?.({
          title: "Отменить запись?",
          description: "Запись получит статус cancelled.",
          warning: "Связанные ожидающие платежи могут быть отменены.",
          confirmText: "Отменить",
          cancelText: "Назад"
        })
      : true;

    if (!confirmed) return;

    const url = endpoint(id, action, role);
    try {
      await DetailUI.api(url, { method: "PUT" });
      window.MedUI?.showToast?.(action === "cancel" ? "Запись отменена" : "Запись завершена", "success");
      await load(id);
    } catch (err) {
      if (action === "complete" && err.status === 400 && /медицинск/i.test(err.message || "")) {
        const saved = await openAppointmentRecordModal(currentData);
        if (saved) await runAction("complete", role);
        return;
      }
      window.MedUI?.showToast?.(err.message || "Не удалось изменить запись", "error");
    }
  }

  function endpoint(id, action, role) {
    if (role === "doctor") return `/doctor/appointments/${id}/${action}`;
    if (role === "patient" && action === "cancel") return `/patient/appointments/${id}/cancel`;
    return `/appointments/${id}/${action}`;
  }

  function paymentHtml(payment, visible) {
    if (!visible) return DetailUI.empty("Платёж скрыт", "Для этой роли платежи пациентов недоступны.", "shield-alert");
    if (!payment) return DetailUI.empty("Платежей пока нет", "Связанный платёж появится после создания.", "receipt");
    return `
      <article class="details-row interactive" data-href="/payment-details.html?id=${encodeURIComponent(payment.id)}">
        <div><b>${DetailUI.escapeHtml(DetailUI.money(payment.amount, payment.currency))}</b><span>${DetailUI.escapeHtml(DetailUI.date(payment.created_at || payment.payment_date))}</span></div>
        <div><b>${DetailUI.escapeHtml(payment.service_name || "Услуга")}</b><span>${DetailUI.escapeHtml(DetailUI.methodLabels[payment.payment_method] || payment.payment_method || "—")}</span></div>
        <span class="status-badge ${DetailUI.escapeHtml(payment.status || "pending")}">${DetailUI.escapeHtml(DetailUI.statusLabels[payment.status] || payment.status || "pending")}</span>
      </article>
    `;
  }

  function medicalRecordFilled(record) {
    return window.MedicalCardUI?.hasFilledRecord?.(record);
  }

  function medicalHtml(data) {
    const record = data.medical_record;
    const files = data.medical_files || [];
    const recordPart = record
      ? window.MedicalCardUI?.recordHtml?.(record, {}, { readOnly: true })
      : DetailUI.empty("Карта приёма не заполнена", "Перед завершением врач должен заполнить жалобы, диагноз, назначения или рекомендации.", "clipboard-list");

    const filesPart = files.length
      ? files.map((file) => window.MedicalCardUI?.fileHtml?.(file, {}, { readOnly: true })).join("")
      : DetailUI.empty("Файлов нет", "Анализы и документы можно прикрепить к этой записи карты.", "paperclip");

    return `
      ${recordPart}
      <div class="medical-card-section">
        <h3>Файлы приёма</h3>
        <div class="medical-card-list">${filesPart}</div>
      </div>
    `;
  }

  function bindMedicalActions(data) {
    const content = document.getElementById("detailsContent");
    const appointment = data.appointment || {};

    content.querySelector("[data-med-appointment-action='record']")?.addEventListener("click", async () => {
      await openAppointmentRecordModal(data);
    });

    content.querySelector("[data-med-appointment-action='file']")?.addEventListener("click", async () => {
      await window.MedicalCardUI?.openFileModal?.({
        patientId: appointment.patient_id,
        medicalRecordId: data.medical_record?.id || "",
        records: data.medical_record ? [data.medical_record] : [],
        onSaved: () => load(appointment.id)
      });
    });

    content.querySelectorAll("[data-med-action='open-file']").forEach((button) => {
      button.addEventListener("click", async () => {
        const file = (data.medical_files || []).find((item) => String(item.id) === String(button.dataset.fileId));
        if (!file) return;
        try {
          await window.MedicalCardUI?.openProtectedFile?.(file);
        } catch (err) {
          window.MedUI?.showToast?.(err.message || "Не удалось открыть файл", "error");
        }
      });
    });
  }

  function openAppointmentRecordModal(data) {
    const appointment = data.appointment || {};
    return window.MedicalCardUI?.openRecordModal?.({
      patientId: appointment.patient_id,
      appointmentId: appointment.id,
      record: data.medical_record,
      appointments: [{
        appointment_id: appointment.id,
        date: appointment.date,
        time: appointment.time,
        service_name: appointment.service_name
      }],
      onSaved: () => load(appointment.id)
    });
  }

  function historyHtml(items) {
    if (!items.length) return DetailUI.empty("История отсутствует", "Изменения записи пока не зафиксированы.", "history");
    return items.map((item) => {
      const from = item.old_status ? DetailUI.statusLabels[item.old_status] || item.old_status : "Создание";
      const to = item.new_status ? DetailUI.statusLabels[item.new_status] || item.new_status : item.action;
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
