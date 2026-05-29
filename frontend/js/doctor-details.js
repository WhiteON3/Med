(function () {
  "use strict";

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

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    if (!window.DetailUI?.requireAuth?.()) return;
    DetailUI.setupSidebarRole();
    DetailUI.setUserInfo();
    DetailUI.setBackButton(DetailUI.role() === "doctor" ? "/doctor-profile.html" : "/doctors.html");

    const id = DetailUI.getId();
    const loading = document.getElementById("detailsLoading");
    const error = document.getElementById("detailsError");
    const content = document.getElementById("detailsContent");

    if (!id) {
      loading.hidden = true;
      DetailUI.error(error, "В URL не указан корректный ID врача.");
      return;
    }

    try {
      DetailUI.loading(loading);
      const data = await DetailUI.api(`/api/details/doctors/${id}`);
      loading.hidden = true;
      render(data, content);
    } catch (err) {
      loading.hidden = true;
      DetailUI.error(error, err.message, err.status);
    }
  }

  function render(data, content) {
    const doctor = data.doctor || {};
    const activeText = doctor.is_active === false || doctor.availability_status !== "active" ? "Не работает" : "Работает";
    const canManageSchedule = data.can_edit && DetailUI.role() === "admin";
    document.getElementById("detailsTitle").textContent = doctor.name || "Врач";
    document.getElementById("detailsSubtitle").textContent = `${doctor.specialization || "Специалист"} · ${doctor.email || "Email не указан"}`;

    const edit = document.getElementById("editDoctorLink");
    if (edit && data.can_edit) edit.hidden = false;

    content.hidden = false;
    content.innerHTML = `
      <section class="card details-card">
        <h2>Профиль</h2>
        <div class="details-facts">
          ${DetailUI.fact("Имя", doctor.first_name || doctor.name)}
          ${DetailUI.fact("Фамилия", doctor.last_name || "—")}
          ${DetailUI.fact("Email", doctor.email)}
          ${DetailUI.fact("Специализация", doctor.specialization)}
          ${DetailUI.fact("Опыт", `${Number(doctor.experience || 0)} лет`)}
          ${DetailUI.fact("Активность", activeText)}
          ${DetailUI.fact("Статус", DetailUI.statusLabels[doctor.status] || doctor.status)}
          ${DetailUI.fact("Недоступен до", DetailUI.date(doctor.inactive_until))}
        </div>
      </section>

      <section class="card details-panel-card">
        <div class="details-section">
          <div class="details-section-title"><h2>Услуги врача</h2></div>
          <div class="details-list">${servicesHtml(data.services || [])}</div>
        </div>
        <div class="details-section">
          <div class="details-section-title"><h2>Расписание</h2></div>
          <div class="details-list">${scheduleHtml(data.schedule || [])}</div>
        </div>
        <div class="details-section">
          <div class="details-section-title"><h2>Пациенты врача</h2></div>
          <div class="details-list">${patientsHtml(data.patients || [])}</div>
        </div>
      </section>

      ${canManageSchedule ? `
        <section class="card details-panel-card details-wide doctor-schedule-manager" id="doctorScheduleManager">
          <div class="details-section-title">
            <h2>Расписание врача</h2>
          </div>
          <div class="loading">Загрузка расписания...</div>
        </section>
      ` : ""}
    `;

    DetailUI.refreshIcons();
    if (canManageSchedule) loadScheduleManager(doctor.id);
  }

  function servicesHtml(items) {
    if (!items.length) return DetailUI.empty("Услуги не привязаны", "Добавьте услуги врачу в карточке редактирования.", "stethoscope");
    return items.map((item) => `
      <article class="details-row">
        <div><b>${DetailUI.escapeHtml(item.name || "Услуга")}</b><span>${DetailUI.escapeHtml(item.category || "Без категории")}</span></div>
        <div><b>${DetailUI.escapeHtml(DetailUI.money(item.price, item.currency))}</b><span>${DetailUI.escapeHtml(DetailUI.statusLabels[item.status] || item.status || "active")}</span></div>
        <span class="status-badge ${DetailUI.escapeHtml(item.status || "active")}">${DetailUI.escapeHtml(DetailUI.statusLabels[item.status] || item.status || "active")}</span>
      </article>
    `).join("");
  }

  function scheduleHtml(items) {
    if (!items.length) return DetailUI.empty("Расписание пустое", "Записи врача появятся здесь после создания.", "calendar-x");
    return items.map((item) => `
      <article class="details-row interactive" data-href="/appointment-details.html?id=${encodeURIComponent(item.id)}">
        <div><b>${DetailUI.escapeHtml(DetailUI.date(item.date))}</b><span>${DetailUI.escapeHtml(DetailUI.time(item.time))}</span></div>
        <div><b>${DetailUI.escapeHtml(item.patient_name || "Пациент")}</b><span>${DetailUI.escapeHtml(item.service_name || "Услуга")}</span></div>
        <span class="status-badge ${DetailUI.escapeHtml(item.status || "active")}">${DetailUI.escapeHtml(DetailUI.statusLabels[item.status] || item.status || "active")}</span>
      </article>
    `).join("");
  }

  function patientsHtml(items) {
    if (!items.length) return DetailUI.empty("Пациентов пока нет", "Пациенты появятся после записей к врачу.", "users");
    return items.map((item) => `
      <article class="details-row interactive" data-href="/patient-details.html?id=${encodeURIComponent(item.id)}">
        <div><b>${DetailUI.escapeHtml(item.name || "Пациент")}</b><span>${DetailUI.escapeHtml(item.email || "")}</span></div>
        <div><b>${DetailUI.escapeHtml(`${item.visits || 0} визитов`)}</b><span>${DetailUI.escapeHtml(item.last_visit ? DetailUI.date(item.last_visit) : "Нет визитов")}</span></div>
        <span><i data-lucide="chevron-right"></i></span>
      </article>
    `).join("");
  }

  async function loadScheduleManager(doctorId) {
    const node = document.getElementById("doctorScheduleManager");
    if (!node) return;

    try {
      node.dataset.doctorId = String(doctorId);
      const schedule = await DetailUI.api(`/api/doctors/${encodeURIComponent(doctorId)}/schedule`);
      renderScheduleManager(node, schedule);
    } catch (err) {
      node.innerHTML = `<div class="error-state">${DetailUI.escapeHtml(err.message || "Не удалось загрузить расписание")}</div>`;
    }
  }

  function renderScheduleManager(node, schedule) {
    const doctor = schedule.doctor || {};
    node.innerHTML = `
      <div class="details-section-title">
        <div>
          <h2>Расписание врача</h2>
          <p class="schedule-manager-note">Рабочие дни, перерывы, отпуска, больничные и разовые исключения.</p>
        </div>
        <span class="status-badge ${doctor.is_active === false || doctor.availability_status !== "active" ? "inactive" : "active"}">
          ${DetailUI.escapeHtml(statusText(doctor.availability_status, doctor.is_active))}
        </span>
      </div>

      <form class="schedule-status-form" data-admin-schedule-form>
        <label>
          Доступность
          <select name="availability_status">
            ${option("active", "Работает", doctor.availability_status || "active")}
            ${option("inactive", "Не работает", doctor.availability_status)}
            ${option("vacation", "В отпуске", doctor.availability_status)}
            ${option("sick_leave", "Больничный", doctor.availability_status)}
          </select>
        </label>
        <label>
          Недоступен до
          <input name="inactive_until" type="date" value="${DetailUI.escapeHtml(doctor.inactive_until || "")}">
        </label>
        <label>
          Причина
          <input name="inactive_reason" value="${DetailUI.escapeHtml(doctor.inactive_reason || "")}" placeholder="Причина недоступности">
        </label>

        <div class="schedule-week-grid">
          ${(schedule.working_hours || []).map(workingDayHtml).join("")}
        </div>

        <div class="schedule-form-actions">
          <button class="btn btn-primary" type="submit">
            <i data-lucide="save"></i>
            Сохранить расписание
          </button>
        </div>
      </form>

      ${conflictsHtml(schedule.conflicts || [])}

      <div class="schedule-manager-grid">
        <section class="schedule-manager-card">
          <h3>Перерывы</h3>
          <form class="schedule-inline-form" data-admin-break-form>
            ${daySelect("day_of_week")}
            <input name="start_time" type="time" required value="13:00" aria-label="Начало перерыва">
            <input name="end_time" type="time" required value="14:00" aria-label="Конец перерыва">
            <input name="title" placeholder="Обед" aria-label="Название перерыва">
            <button class="btn btn-secondary" type="submit">Добавить</button>
          </form>
          <div class="schedule-chip-list">${breaksHtml(schedule.breaks || [])}</div>
        </section>

        <section class="schedule-manager-card">
          <h3>Отпуск и больничный</h3>
          <form class="schedule-inline-form" data-admin-absence-form>
            <select name="type" aria-label="Тип отсутствия">
              ${Object.entries(ABSENCE_LABELS).map(([value, label]) => `<option value="${value}">${DetailUI.escapeHtml(label)}</option>`).join("")}
            </select>
            <input name="start_date" type="date" required aria-label="Дата начала">
            <input name="end_date" type="date" required aria-label="Дата окончания">
            <input name="reason" placeholder="Причина" aria-label="Причина">
            <button class="btn btn-secondary" type="submit">Добавить</button>
          </form>
          <div class="schedule-chip-list">${absencesHtml(schedule.absences || [])}</div>
        </section>

        <section class="schedule-manager-card">
          <h3>Исключения</h3>
          <form class="schedule-inline-form" data-admin-exception-form>
            <input name="date" type="date" required aria-label="Дата исключения">
            <label class="schedule-check"><input name="is_working" type="checkbox" checked> Работает</label>
            <input name="start_time" type="time" value="10:00" aria-label="Начало">
            <input name="end_time" type="time" value="14:00" aria-label="Конец">
            <input name="reason" placeholder="Причина" aria-label="Причина">
            <button class="btn btn-secondary" type="submit">Сохранить</button>
          </form>
          <div class="schedule-chip-list">${exceptionsHtml(schedule.exceptions || [])}</div>
        </section>
      </div>

      <section class="details-section">
        <div class="details-section-title"><h2>Будущие записи врача</h2></div>
        <div class="details-list">${futureAppointmentsHtml(schedule.future_appointments || [])}</div>
      </section>
    `;

    bindScheduleManager(node);
    updateWorkingDayInputs(node);
    DetailUI.refreshIcons();
  }

  function bindScheduleManager(node) {
    if (node.dataset.bound === "true") return;
    node.dataset.bound = "true";
    node.addEventListener("submit", onScheduleManagerSubmit);
    node.addEventListener("click", onScheduleManagerClick);
    node.addEventListener("change", (event) => {
      if (event.target.matches(".schedule-day-working")) updateWorkingDayInputs(node);
    });
  }

  async function onScheduleManagerSubmit(event) {
    const node = event.currentTarget;
    const doctorId = node.dataset.doctorId;
    const form = event.target;
    if (!doctorId || !(form instanceof HTMLFormElement)) return;

    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    window.MedUI?.setButtonLoading?.(submit, true, "Сохранение...");

    try {
      let schedule;
      if (form.matches("[data-admin-schedule-form]")) {
        schedule = await DetailUI.api(`/api/doctors/${encodeURIComponent(doctorId)}/schedule`, {
          method: "PUT",
          body: JSON.stringify({
            ...availabilityPayload(form),
            working_hours: collectWorkingHours(form)
          })
        });
      } else if (form.matches("[data-admin-break-form]")) {
        schedule = await DetailUI.api(`/api/doctors/${encodeURIComponent(doctorId)}/breaks`, {
          method: "POST",
          body: JSON.stringify(formPayload(form))
        });
      } else if (form.matches("[data-admin-absence-form]")) {
        schedule = await DetailUI.api(`/api/doctors/${encodeURIComponent(doctorId)}/absences`, {
          method: "POST",
          body: JSON.stringify(formPayload(form))
        });
      } else if (form.matches("[data-admin-exception-form]")) {
        const payload = formPayload(form);
        payload.is_working = Boolean(form.querySelector('[name="is_working"]')?.checked);
        schedule = await DetailUI.api(`/api/doctors/${encodeURIComponent(doctorId)}/schedule-exceptions`, {
          method: "POST",
          body: JSON.stringify(payload)
        });
      }

      if (schedule) {
        renderScheduleManager(node, schedule);
        showScheduleResult(schedule);
      }
    } catch (err) {
      window.MedUI?.showToast?.(err.message || "Не удалось сохранить расписание", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(submit, false);
    }
  }

  async function onScheduleManagerClick(event) {
    const node = event.currentTarget;
    const doctorId = node.dataset.doctorId;
    const action = event.target.closest("[data-schedule-action]");
    if (!doctorId || !action) return;

    event.preventDefault();
    const id = action.dataset.id;
    const type = action.dataset.scheduleAction;
    const urlByType = {
      break: `/api/doctors/${encodeURIComponent(doctorId)}/breaks/${encodeURIComponent(id)}`,
      absence: `/api/doctors/${encodeURIComponent(doctorId)}/absences/${encodeURIComponent(id)}`,
      exception: `/api/doctors/${encodeURIComponent(doctorId)}/schedule-exceptions/${encodeURIComponent(id)}`
    };

    try {
      window.MedUI?.setButtonLoading?.(action, true, "Удаление...");
      const schedule = await DetailUI.api(urlByType[type], { method: "DELETE" });
      renderScheduleManager(node, schedule);
      window.MedUI?.showToast?.("Удалено", "success");
    } catch (err) {
      window.MedUI?.showToast?.(err.message || "Не удалось удалить", "error");
    }
  }

  function collectWorkingHours(form) {
    return Array.from(form.querySelectorAll("[data-weekday-row]")).map((row) => ({
      day_of_week: Number(row.dataset.day),
      is_working: Boolean(row.querySelector('[name="is_working"]')?.checked),
      start_time: row.querySelector('[name="start_time"]')?.value || null,
      end_time: row.querySelector('[name="end_time"]')?.value || null
    }));
  }

  function availabilityPayload(form) {
    const status = form.querySelector('[name="availability_status"]')?.value || "active";
    return {
      availability_status: status,
      is_active: status === "active",
      inactive_until: form.querySelector('[name="inactive_until"]')?.value || null,
      inactive_reason: form.querySelector('[name="inactive_reason"]')?.value || ""
    };
  }

  function formPayload(form) {
    return Object.fromEntries(new FormData(form).entries());
  }

  function updateWorkingDayInputs(node) {
    node.querySelectorAll("[data-weekday-row]").forEach((row) => {
      const enabled = row.querySelector('[name="is_working"]')?.checked;
      row.querySelectorAll('input[type="time"]').forEach((input) => {
        input.disabled = !enabled;
        input.required = Boolean(enabled);
      });
    });
  }

  function workingDayHtml(item) {
    const isWorking = item.is_working !== false;
    const day = Number(item.day_of_week);
    return `
      <div class="schedule-week-row" data-weekday-row data-day="${day}">
        <label class="schedule-check">
          <input class="schedule-day-working" name="is_working" type="checkbox" ${isWorking ? "checked" : ""}>
          ${DetailUI.escapeHtml(item.day_name || DAYS.find(([value]) => value === day)?.[1] || "")}
        </label>
        <input name="start_time" type="time" value="${DetailUI.escapeHtml(item.start_time || "09:00")}">
        <input name="end_time" type="time" value="${DetailUI.escapeHtml(item.end_time || "18:00")}">
      </div>
    `;
  }

  function breaksHtml(items) {
    if (!items.length) return `<div class="schedule-empty">Перерывы не добавлены</div>`;
    return items.map((item) => `
      <article class="schedule-chip">
        <span>${DetailUI.escapeHtml(item.day_name || "")}</span>
        <b>${DetailUI.escapeHtml(item.start_time)}-${DetailUI.escapeHtml(item.end_time)}</b>
        <small>${DetailUI.escapeHtml(item.title || "Перерыв")}</small>
        <button class="btn icon-btn" type="button" data-schedule-action="break" data-id="${DetailUI.escapeHtml(item.id)}" aria-label="Удалить перерыв">
          <i data-lucide="trash-2"></i>
        </button>
      </article>
    `).join("");
  }

  function absencesHtml(items) {
    if (!items.length) return `<div class="schedule-empty">Отпуск и больничный не запланированы</div>`;
    return items.map((item) => `
      <article class="schedule-chip">
        <span>${DetailUI.escapeHtml(ABSENCE_LABELS[item.type] || item.type)}</span>
        <b>${DetailUI.escapeHtml(DetailUI.date(item.start_date))} - ${DetailUI.escapeHtml(DetailUI.date(item.end_date))}</b>
        <small>${DetailUI.escapeHtml(item.reason || "Без причины")}</small>
        <button class="btn icon-btn" type="button" data-schedule-action="absence" data-id="${DetailUI.escapeHtml(item.id)}" aria-label="Удалить отсутствие">
          <i data-lucide="trash-2"></i>
        </button>
      </article>
    `).join("");
  }

  function exceptionsHtml(items) {
    if (!items.length) return `<div class="schedule-empty">Разовые исключения не добавлены</div>`;
    return items.map((item) => `
      <article class="schedule-chip">
        <span>${DetailUI.escapeHtml(DetailUI.date(item.date))}</span>
        <b>${item.is_working ? `${DetailUI.escapeHtml(item.start_time)}-${DetailUI.escapeHtml(item.end_time)}` : "Не работает"}</b>
        <small>${DetailUI.escapeHtml(item.reason || "Исключение")}</small>
        <button class="btn icon-btn" type="button" data-schedule-action="exception" data-id="${DetailUI.escapeHtml(item.id)}" aria-label="Удалить исключение">
          <i data-lucide="trash-2"></i>
        </button>
      </article>
    `).join("");
  }

  function futureAppointmentsHtml(items) {
    if (!items.length) return DetailUI.empty("Будущих записей нет", "Новые записи появятся после бронирования.", "calendar-check");
    return items.slice(0, 8).map((item) => `
      <article class="details-row interactive" data-href="/appointment-details.html?id=${encodeURIComponent(item.id)}">
        <div><b>${DetailUI.escapeHtml(DetailUI.date(item.date))}</b><span>${DetailUI.escapeHtml(item.time)}</span></div>
        <div><b>${DetailUI.escapeHtml(item.patient_name || "Пациент")}</b><span>${DetailUI.escapeHtml(item.service_name || "Услуга")}</span></div>
        <span>${DetailUI.escapeHtml(`${Number(item.service_duration || 30)} мин`)}</span>
      </article>
    `).join("");
  }

  function conflictsHtml(items) {
    if (!items.length) return "";
    return `
      <div class="schedule-conflicts">
        <b>Есть конфликты с будущими записями</b>
        ${items.slice(0, 5).map((item) => `
          <span>${DetailUI.escapeHtml(DetailUI.date(item.date))} ${DetailUI.escapeHtml(item.time)} · ${DetailUI.escapeHtml(item.patient_name || "Пациент")} · ${DetailUI.escapeHtml(item.reason || "Конфликт")}</span>
        `).join("")}
      </div>
    `;
  }

  function daySelect(name) {
    return `
      <select name="${name}" aria-label="День недели">
        ${DAYS.map(([value, label]) => `<option value="${value}">${DetailUI.escapeHtml(label)}</option>`).join("")}
      </select>
    `;
  }

  function option(value, label, selected) {
    return `<option value="${value}" ${String(selected || "active") === value ? "selected" : ""}>${DetailUI.escapeHtml(label)}</option>`;
  }

  function statusText(status, isActive) {
    if (isActive === false) return "Не работает";
    return {
      active: "Работает",
      inactive: "Не работает",
      vacation: "В отпуске",
      sick_leave: "Больничный"
    }[status] || "Работает";
  }

  function showScheduleResult(schedule) {
    if (schedule.conflicts?.length) {
      window.MedUI?.showToast?.("Расписание сохранено, но есть конфликтующие будущие записи", "warning");
      return;
    }
    window.MedUI?.showToast?.("Расписание сохранено", "success");
  }
})();
