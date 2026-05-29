(function () {
  "use strict";

  const STATUS_LABELS = {
    active: "Активна",
    completed: "Завершена",
    cancelled: "Отменена"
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

  function role() {
    return window.AuthGuard?.getUser?.()?.role || localStorage.getItem("role") || "patient";
  }

  function authHeader() {
    const token = localStorage.getItem("token");
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  async function api(url, options = {}) {
    const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
    const response = await fetch(url, {
      ...options,
      headers: {
        ...(isFormData ? {} : { "Content-Type": "application/json" }),
        ...authHeader(),
        ...(options.headers || {})
      }
    });

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json") ? await response.json() : await response.text();

    if (response.status === 401) {
      window.AuthGuard?.logout?.();
      return null;
    }

    if (!response.ok) {
      const error = new Error(payload?.error || "Ошибка запроса");
      error.status = response.status;
      throw error;
    }

    return payload;
  }

  function endpointFor(patientId) {
    const currentRole = role();
    if (currentRole === "patient") return "/patient/medical-card";
    if (currentRole === "doctor") return `/doctor/patients/${encodeURIComponent(patientId)}/medical-card`;
    return `/patients/${encodeURIComponent(patientId)}/medical-card`;
  }

  function date(value, withTime = false) {
    if (!value) return "—";
    const raw = String(value);
    const parsed = new Date(raw.includes("T") ? raw : `${raw.slice(0, 10)}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return raw;
    return parsed.toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "long",
      year: "numeric",
      ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {})
    });
  }

  function time(value) {
    return value ? String(value).slice(0, 5) : "—";
  }

  function bytes(value) {
    const size = Number(value || 0);
    if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} МБ`;
    if (size >= 1024) return `${Math.ceil(size / 1024)} КБ`;
    return `${size} Б`;
  }

  function isFilled(value) {
    return String(value || "").trim().length > 0;
  }

  function hasFilledRecord(record) {
    return Boolean(
      isFilled(record?.complaints) ||
      isFilled(record?.diagnosis) ||
      isFilled(record?.prescriptions) ||
      isFilled(record?.recommendations) ||
      isFilled(record?.notes)
    );
  }

  function note(label, value) {
    const empty = !isFilled(value);
    return `
      <div class="medical-card-note ${empty ? "is-empty" : ""}">
        <span>${escapeHtml(label)}</span>
        <p>${escapeHtml(empty ? "Не заполнено" : value)}</p>
      </div>
    `;
  }

  function recordTitle(record) {
    if (record.appointment_date || record.appointment_time || record.service_name) {
      return `${date(record.appointment_date)} · ${time(record.appointment_time)} · ${record.service_name || "Приём"}`;
    }
    return `Медицинская запись #${record.id}`;
  }

  function recordHtml(record, permissions = {}, options = {}) {
    const canEdit = permissions.can_edit_records && !options.readOnly;
    const canDelete = permissions.can_delete_records && !options.readOnly;

    return `
      <article class="medical-card-record" data-med-record-id="${escapeHtml(record.id)}">
        <div class="medical-card-record-head">
          <div>
            <b>${escapeHtml(recordTitle(record))}</b>
            <span>${escapeHtml(record.doctor_name || "Врач не указан")} · ${escapeHtml(date(record.created_at, true))}</span>
          </div>
          <div class="medical-card-row-actions">
            ${canEdit ? `<button class="btn btn-secondary" type="button" data-med-action="edit-record" data-record-id="${escapeHtml(record.id)}"><i data-lucide="edit-3"></i>Изменить</button>` : ""}
            ${canDelete ? `<button class="btn btn-secondary" type="button" data-med-action="delete-record" data-record-id="${escapeHtml(record.id)}"><i data-lucide="trash-2"></i>Удалить</button>` : ""}
          </div>
        </div>
        <div class="medical-card-text-grid">
          ${note("Жалобы", record.complaints)}
          ${note("Диагноз", record.diagnosis)}
          ${note("Назначения", record.prescriptions)}
          ${note("Рекомендации", record.recommendations)}
          ${note("Заметки", record.notes)}
        </div>
      </article>
    `;
  }

  function visitHtml(visit, recordsById, permissions, options) {
    const record = visit.medical_record_id
      ? recordsById.get(Number(visit.medical_record_id)) || {
          id: visit.medical_record_id,
          patient_id: visit.patient_id,
          doctor_id: visit.doctor_id,
          appointment_id: visit.appointment_id,
          appointment_date: visit.date,
          appointment_time: visit.time,
          service_name: visit.service_name,
          doctor_name: visit.doctor_name,
          complaints: visit.complaints,
          diagnosis: visit.diagnosis,
          prescriptions: visit.prescriptions,
          recommendations: visit.recommendations,
          notes: visit.notes,
          created_at: visit.record_created_at,
          updated_at: visit.record_updated_at
        }
      : null;

    return `
      <article class="medical-card-record" data-med-appointment-id="${escapeHtml(visit.appointment_id)}">
        <div class="medical-card-record-head">
          <div>
            <b>${escapeHtml(date(visit.date))} · ${escapeHtml(time(visit.time))} · ${escapeHtml(visit.service_name || "Услуга")}</b>
            <span>${escapeHtml(visit.doctor_name || "Врач")} · ${escapeHtml(STATUS_LABELS[visit.status] || visit.status || "Активна")}</span>
          </div>
          <div class="medical-card-row-actions">
            ${permissions.can_add_record && !options.readOnly
              ? `<button class="btn btn-secondary" type="button" data-med-action="${record ? "edit-record" : "add-record"}" data-record-id="${escapeHtml(record?.id || "")}" data-appointment-id="${escapeHtml(visit.appointment_id)}"><i data-lucide="${record ? "edit-3" : "file-plus"}"></i>${record ? "Изменить" : "Заполнить"}</button>`
              : ""}
          </div>
        </div>
        ${record ? `
          <div class="medical-card-text-grid">
            ${note("Жалобы", record.complaints)}
            ${note("Диагноз", record.diagnosis)}
            ${note("Назначения", record.prescriptions)}
            ${note("Рекомендации", record.recommendations)}
          </div>
        ` : '<div class="medical-card-visit-empty">Медицинская запись для этого приёма ещё не заполнена.</div>'}
      </article>
    `;
  }

  function fileHtml(file, permissions = {}, options = {}) {
    const canDelete = permissions.can_delete_files && !options.readOnly;
    return `
      <article class="medical-card-file" data-med-file-id="${escapeHtml(file.id)}">
        <div class="medical-card-file-main">
          <b>${escapeHtml(file.file_name || "Файл")}</b>
          <span>${escapeHtml(bytes(file.file_size))} · ${escapeHtml(file.file_type || "file")} · ${escapeHtml(date(file.created_at, true))}</span>
          ${file.description ? `<small>${escapeHtml(file.description)}</small>` : ""}
        </div>
        <div class="medical-card-row-actions">
          <button class="btn btn-secondary" type="button" data-med-action="open-file" data-file-id="${escapeHtml(file.id)}"><i data-lucide="external-link"></i>Открыть</button>
          ${canDelete ? `<button class="btn btn-secondary" type="button" data-med-action="delete-file" data-file-id="${escapeHtml(file.id)}"><i data-lucide="trash-2"></i>Удалить</button>` : ""}
        </div>
      </article>
    `;
  }

  function emptyHtml(title, description, icon = "inbox") {
    return `
      <div class="empty-state details-empty">
        <i data-lucide="${escapeHtml(icon)}"></i>
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(description)}</p>
      </div>
    `;
  }

  function renderCard(container, data, options = {}) {
    if (!container) return;

    const permissions = data.permissions || {};
    const records = Array.isArray(data.records) ? data.records : [];
    const visits = Array.isArray(data.visits) ? data.visits : [];
    const files = Array.isArray(data.files) ? data.files : [];
    const recordsById = new Map(records.map((record) => [Number(record.id), record]));

    container.hidden = false;
    container.classList.add("medical-card-widget");
    container.innerHTML = `
      <div class="medical-card-toolbar">
        <div class="medical-card-heading">
          <div>
            <h2>${escapeHtml(options.title || "Медицинская карта")}</h2>
            <p>${escapeHtml(data.patient?.name || "Пациент")} · история посещений, диагнозы, назначения и анализы.</p>
          </div>
        </div>
        <div class="medical-card-actions">
          ${permissions.can_add_record && !options.readOnly ? `<button class="btn btn-primary" type="button" data-med-action="add-record"><i data-lucide="file-plus"></i>Добавить запись</button>` : ""}
          ${permissions.can_upload_files && !options.readOnly ? `<button class="btn btn-secondary" type="button" data-med-action="upload-file"><i data-lucide="paperclip"></i>Прикрепить файл</button>` : ""}
        </div>
      </div>

      <div class="medical-card-summary">
        <div class="medical-card-metric"><span>Посещений</span><b>${visits.length}</b></div>
        <div class="medical-card-metric"><span>Записей карты</span><b>${records.length}</b></div>
        <div class="medical-card-metric"><span>Файлов и анализов</span><b>${files.length}</b></div>
      </div>

      <section class="medical-card-section">
        <h3>История посещений</h3>
        <div class="medical-card-list">
          ${visits.length ? visits.map((visit) => visitHtml(visit, recordsById, permissions, options)).join("") : emptyHtml("Посещений пока нет", "Записи на приём появятся в истории пациента.", "calendar-x")}
        </div>
      </section>

      <section class="medical-card-section">
        <h3>Записи врача</h3>
        <div class="medical-card-list">
          ${records.length ? records.map((record) => recordHtml(record, permissions, options)).join("") : emptyHtml("Медицинских записей пока нет", "После приёма врач заполнит жалобы, диагноз, назначения и рекомендации.", "clipboard-list")}
        </div>
      </section>

      <section class="medical-card-section">
        <h3>Файлы и анализы</h3>
        <div class="medical-card-list">
          ${files.length ? files.map((file) => fileHtml(file, permissions, options)).join("") : emptyHtml("Файлов пока нет", "PDF, JPG, PNG, DOC и DOCX анализы появятся здесь после загрузки.", "paperclip")}
        </div>
      </section>
    `;

    bindCardActions(container, data, options);
    refreshIcons();
  }

  function bindCardActions(container, data, options) {
    if (container._medicalCardHandler) {
      container.removeEventListener("click", container._medicalCardHandler);
    }

    container._medicalCardHandler = async (event) => {
      const button = event.target.closest("[data-med-action]");
      if (!button) return;

      event.preventDefault();
      const action = button.dataset.medAction;
      const record = (data.records || []).find((item) => String(item.id) === String(button.dataset.recordId));
      const file = (data.files || []).find((item) => String(item.id) === String(button.dataset.fileId));

      try {
        if (action === "add-record" || action === "edit-record") {
          await openRecordModal({
            patientId: data.patient?.id,
            appointmentId: button.dataset.appointmentId || options.appointmentId || "",
            record: action === "edit-record" ? record : null,
            appointments: data.visits || [],
            doctors: data.doctors || [],
            onSaved: options.reload
          });
        }

        if (action === "upload-file") {
          await openFileModal({
            patientId: data.patient?.id,
            records: data.records || [],
            onSaved: options.reload
          });
        }

        if (action === "delete-record" && record) {
          const confirmed = await window.MedUI?.showConfirmModal?.({
            title: "Удалить медицинскую запись?",
            description: "Запись с жалобами, диагнозом и назначениями будет удалена.",
            warning: "Это действие нельзя отменить.",
            confirmText: "Удалить",
            cancelText: "Оставить"
          });
          if (!confirmed) return;
          await api(`/medical-records/${encodeURIComponent(record.id)}`, { method: "DELETE" });
          window.MedUI?.showToast?.("Медицинская запись удалена", "success");
          await options.reload?.();
        }

        if (action === "open-file" && file) {
          await openProtectedFile(file);
        }

        if (action === "delete-file" && file) {
          const confirmed = await window.MedUI?.showConfirmModal?.({
            title: "Удалить файл?",
            description: file.file_name || "Файл медицинской карты будет удалён.",
            warning: "Удаление файла нельзя отменить.",
            confirmText: "Удалить",
            cancelText: "Оставить"
          });
          if (!confirmed) return;
          await api(`/medical-files/${encodeURIComponent(file.id)}`, { method: "DELETE" });
          window.MedUI?.showToast?.("Файл удалён", "success");
          await options.reload?.();
        }
      } catch (err) {
        window.MedUI?.showToast?.(err.message || "Не удалось выполнить действие", "error");
      }
    };

    container.addEventListener("click", container._medicalCardHandler);
  }

  async function initCard(options = {}) {
    const container = typeof options.container === "string"
      ? document.querySelector(options.container)
      : options.container;

    if (!container) return null;
    container.hidden = false;
    container.innerHTML = '<div class="loading">Загрузка медицинской карты...</div>';

    try {
      const endpoint = options.endpoint || endpointFor(options.patientId);
      const data = await api(endpoint);
      const reload = async () => initCard(options);
      renderCard(container, data, { ...options, reload });
      return data;
    } catch (err) {
      container.innerHTML = `<div class="error-state">${escapeHtml(err.message || "Не удалось загрузить медицинскую карту")}</div>`;
      return null;
    }
  }

  function appointmentOption(visit, selected) {
    const value = String(visit.appointment_id || "");
    return `<option value="${escapeHtml(value)}" ${String(selected || "") === value ? "selected" : ""}>${escapeHtml(date(visit.date))} · ${escapeHtml(time(visit.time))} · ${escapeHtml(visit.service_name || "Услуга")}</option>`;
  }

  function doctorOption(doctor, selected) {
    return `<option value="${escapeHtml(doctor.id)}" ${String(selected || "") === String(doctor.id) ? "selected" : ""}>${escapeHtml(doctor.name || "Врач")} ${doctor.specialization ? `· ${escapeHtml(doctor.specialization)}` : ""}</option>`;
  }

  function closeModal(backdrop, resolve, value) {
    backdrop.classList.add("is-leaving");
    window.setTimeout(() => {
      backdrop.remove();
      resolve(value);
    }, 160);
  }

  function openRecordModal(options = {}) {
    return new Promise((resolve) => {
      const record = options.record || null;
      const fixedAppointmentId = record?.appointment_id || options.appointmentId || "";
      const canPickAppointment = !record && !fixedAppointmentId;
      const canPickDoctor = role() === "admin" && !record;
      const backdrop = document.createElement("div");

      backdrop.className = "modal-backdrop";
      backdrop.innerHTML = `
        <form class="modal card medical-record-modal">
          <div class="modal-header">
            <div>
              <h2>${escapeHtml(record ? "Редактировать запись карты" : "Добавить запись карты")}</h2>
              <p>Жалобы, диагноз, назначения и рекомендации сохраняются в PostgreSQL.</p>
            </div>
            <button class="modal-close" type="button" data-med-close aria-label="Закрыть">
              <i data-lucide="x"></i>
            </button>
          </div>

          <div class="medical-form-grid">
            ${canPickAppointment ? `
              <label class="full">
                Связанная запись
                <select name="appointment_id">
                  <option value="">Без привязки к приёму</option>
                  ${(options.appointments || []).map((visit) => appointmentOption(visit)).join("")}
                </select>
              </label>
            ` : ""}
            ${fixedAppointmentId ? `<input type="hidden" name="appointment_id" value="${escapeHtml(fixedAppointmentId)}">` : ""}
            ${canPickDoctor ? `
              <label class="full">
                Врач
                <select name="doctor_id">
                  <option value="">Автоматически из приёма</option>
                  ${(options.doctors || []).map((doctor) => doctorOption(doctor, record?.doctor_id)).join("")}
                </select>
              </label>
            ` : ""}
            <label>
              Жалобы
              <textarea name="complaints" placeholder="Головная боль, слабость, температура...">${escapeHtml(record?.complaints || "")}</textarea>
            </label>
            <label>
              Диагноз
              <textarea name="diagnosis" placeholder="Диагноз после приёма">${escapeHtml(record?.diagnosis || "")}</textarea>
            </label>
            <label>
              Назначения
              <textarea name="prescriptions" placeholder="Препараты, дозировки, анализы, повторный приём">${escapeHtml(record?.prescriptions || "")}</textarea>
            </label>
            <label>
              Рекомендации
              <textarea name="recommendations" placeholder="Режим, питание, наблюдение, профилактика">${escapeHtml(record?.recommendations || "")}</textarea>
            </label>
            <label class="full">
              Дополнительные заметки
              <textarea name="notes" placeholder="Служебные заметки врача">${escapeHtml(record?.notes || "")}</textarea>
            </label>
          </div>

          <div class="medical-form-message" data-med-message></div>

          <div class="modal-actions">
            <button class="btn btn-secondary" type="button" data-med-close>Отмена</button>
            <button class="btn btn-primary" type="submit">
              <i data-lucide="save"></i>
              Сохранить
            </button>
          </div>
        </form>
      `;

      const form = backdrop.querySelector("form");
      const message = backdrop.querySelector("[data-med-message]");

      backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop || event.target.closest("[data-med-close]")) {
          closeModal(backdrop, resolve, null);
        }
      });

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const submit = form.querySelector("button[type='submit']");
        const formData = new FormData(form);
        const payload = {
          patient_id: options.patientId || record?.patient_id,
          appointment_id: formData.get("appointment_id") || fixedAppointmentId || null,
          doctor_id: formData.get("doctor_id") || undefined,
          complaints: formData.get("complaints"),
          diagnosis: formData.get("diagnosis"),
          prescriptions: formData.get("prescriptions"),
          recommendations: formData.get("recommendations"),
          notes: formData.get("notes")
        };

        message.textContent = "";
        message.classList.remove("is-error");
        window.MedUI?.setButtonLoading?.(submit, true, "Сохранение...");

        try {
          const saved = await api(record ? `/medical-records/${encodeURIComponent(record.id)}` : "/medical-records", {
            method: record ? "PUT" : "POST",
            body: JSON.stringify(payload)
          });
          window.MedUI?.showToast?.("Медицинская запись сохранена", "success");
          await options.onSaved?.(saved);
          closeModal(backdrop, resolve, saved);
        } catch (err) {
          message.textContent = err.message || "Не удалось сохранить запись";
          message.classList.add("is-error");
          window.MedUI?.showToast?.(message.textContent, "error");
        } finally {
          window.MedUI?.setButtonLoading?.(submit, false);
        }
      });

      document.body.appendChild(backdrop);
      refreshIcons();
    });
  }

  function openFileModal(options = {}) {
    return new Promise((resolve) => {
      const fixedRecordId = options.medicalRecordId || "";
      const backdrop = document.createElement("div");

      backdrop.className = "modal-backdrop";
      backdrop.innerHTML = `
        <form class="modal card medical-file-form">
          <div class="modal-header">
            <div>
              <h2>Прикрепить файл</h2>
              <p>Разрешены PDF, JPG, PNG, DOC и DOCX до 10 МБ.</p>
            </div>
            <button class="modal-close" type="button" data-med-close aria-label="Закрыть">
              <i data-lucide="x"></i>
            </button>
          </div>

          ${fixedRecordId ? `<input type="hidden" name="medical_record_id" value="${escapeHtml(fixedRecordId)}">` : `
            <label>
              Связать с записью карты
              <select name="medical_record_id">
                <option value="">Без привязки</option>
                ${(options.records || []).map((record) => `<option value="${escapeHtml(record.id)}">${escapeHtml(recordTitle(record))}</option>`).join("")}
              </select>
            </label>
          `}

          <label class="full">
            Файл
            <input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,application/pdf,image/jpeg,image/png,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required>
          </label>

          <label class="full">
            Описание
            <textarea name="description" rows="3" placeholder="Например: общий анализ крови, снимок, заключение"></textarea>
          </label>

          <div class="medical-file-hint">Исполняемые файлы и неизвестные MIME-типы будут отклонены сервером.</div>
          <div class="medical-form-message" data-med-message></div>

          <div class="modal-actions">
            <button class="btn btn-secondary" type="button" data-med-close>Отмена</button>
            <button class="btn btn-primary" type="submit">
              <i data-lucide="upload"></i>
              Загрузить
            </button>
          </div>
        </form>
      `;

      const form = backdrop.querySelector("form");
      const message = backdrop.querySelector("[data-med-message]");

      backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop || event.target.closest("[data-med-close]")) {
          closeModal(backdrop, resolve, null);
        }
      });

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const input = form.querySelector("input[type='file']");
        const file = input?.files?.[0];
        const submit = form.querySelector("button[type='submit']");

        if (!file) {
          message.textContent = "Выберите файл";
          message.classList.add("is-error");
          return;
        }

        if (file.size > 10 * 1024 * 1024) {
          message.textContent = "Файл больше 10 МБ";
          message.classList.add("is-error");
          return;
        }

        const formData = new FormData(form);
        formData.set("patient_id", options.patientId);

        message.textContent = "";
        message.classList.remove("is-error");
        window.MedUI?.setButtonLoading?.(submit, true, "Загрузка...");

        try {
          const saved = await api("/medical-files", {
            method: "POST",
            body: formData
          });
          window.MedUI?.showToast?.("Файл прикреплён", "success");
          await options.onSaved?.(saved);
          closeModal(backdrop, resolve, saved);
        } catch (err) {
          message.textContent = err.message || "Не удалось загрузить файл";
          message.classList.add("is-error");
          window.MedUI?.showToast?.(message.textContent, "error");
        } finally {
          window.MedUI?.setButtonLoading?.(submit, false);
        }
      });

      document.body.appendChild(backdrop);
      refreshIcons();
    });
  }

  async function openProtectedFile(file) {
    const response = await fetch(file.file_url, { headers: authHeader() });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "Не удалось открыть файл");
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.target = "_blank";
    link.rel = "noopener";
    if (!String(file.file_type || "").startsWith("image/") && file.file_type !== "application/pdf") {
      link.download = file.file_name || "medical-file";
    }
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
  }

  function refreshIcons() {
    if (window.lucide?.createIcons) window.lucide.createIcons();
  }

  window.MedicalCardUI = {
    api,
    bytes,
    date,
    endpointFor,
    escapeHtml,
    fileHtml,
    hasFilledRecord,
    initCard,
    note,
    openFileModal,
    openProtectedFile,
    openRecordModal,
    recordHtml,
    renderCard,
    time
  };
})();
