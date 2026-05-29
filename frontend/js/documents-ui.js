(function () {
  "use strict";

  const TYPE_LABELS = {
    patient_extract: "Выписка пациента",
    medical_certificate: "Медицинская справка",
    doctor_conclusion: "Заключение врача"
  };

  const STATUS_LABELS = {
    draft: "Черновик",
    issued: "Выдан",
    cancelled: "Отменён"
  };

  const TYPE_ICONS = {
    patient_extract: "clipboard-list",
    medical_certificate: "badge-check",
    doctor_conclusion: "file-check-2"
  };

  const DEFAULT_TITLES = {
    patient_extract: "Выписка пациента",
    medical_certificate: "Медицинская справка",
    doctor_conclusion: "Заключение врача"
  };

  function escapeHtml(value) {
    return window.MedUI?.escapeHtml?.(value) || String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function formatDate(value) {
    return window.MedUI?.formatDate?.(value) || (value || "—");
  }

  function getToken() {
    return localStorage.getItem("token") || "";
  }

  function parseFileName(disposition, fallback) {
    const encoded = String(disposition || "").match(/filename\*=UTF-8''([^;]+)/i);
    if (encoded?.[1]) {
      try {
        return decodeURIComponent(encoded[1].replace(/^"|"$/g, ""));
      } catch {
        return encoded[1].replace(/^"|"$/g, "");
      }
    }

    const plain = String(disposition || "").match(/filename="?([^";]+)"?/i);
    return plain?.[1] || fallback;
  }

  function fallbackPdfName(item) {
    const prefixes = {
      patient_extract: "vypiska",
      medical_certificate: "spravka",
      doctor_conclusion: "zakluchenie"
    };
    return `${prefixes[item.document_type] || "document"}_${item.id}.pdf`;
  }

  function normalizeText(value) {
    return String(value || "")
      .toLowerCase()
      .replaceAll("ё", "е")
      .replace(/[^a-zа-я0-9]+/g, " ")
      .trim();
  }

  function asArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function documentTypeLabel(type) {
    return TYPE_LABELS[type] || "Документ";
  }

  function statusLabel(status) {
    return STATUS_LABELS[status] || "Черновик";
  }

  function init(userConfig) {
    const config = {
      role: "admin",
      basePath: "/documents",
      optionsPath: "/documents/options",
      canCreate: false,
      canEdit: false,
      canCancel: false,
      canGenerate: false,
      allowedTypes: ["patient_extract", "medical_certificate", "doctor_conclusion"],
      ...userConfig
    };

    if (window.AuthGuard?.requireRole?.(config.role) === false) return;

    const state = {
      documents: [],
      options: {
        patients: [],
        doctors: [],
        appointments: [],
        records: []
      },
      editing: null,
      detail: null,
      modal: null,
      detailModal: null
    };

    const els = {
      list: document.getElementById("documentsList"),
      empty: document.getElementById("documentsEmpty"),
      search: document.getElementById("documentsSearch"),
      type: document.getElementById("documentsTypeFilter"),
      status: document.getElementById("documentsStatusFilter"),
      dateFrom: document.getElementById("documentsDateFrom"),
      dateTo: document.getElementById("documentsDateTo"),
      create: document.getElementById("createDocumentBtn"),
      createExtract: document.getElementById("createExtractBtn"),
      createConclusion: document.getElementById("createConclusionBtn"),
      createCertificate: document.getElementById("createCertificateBtn"),
      printArea: document.getElementById("printArea")
    };

    async function apiJson(url, options = {}) {
      const response = await window.AuthGuard.authFetch(url, options);
      if (!response) throw new Error("Запрос прерван");

      const contentType = response.headers.get("content-type") || "";
      const payload = contentType.includes("application/json")
        ? await response.json()
        : await response.text();

      if (!response.ok) {
        throw new Error(payload?.error || "Не удалось выполнить запрос");
      }

      return payload;
    }

    async function apiPdf(url) {
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${getToken()}`,
          Accept: "application/pdf"
        }
      });

      if (response.status === 401) {
        window.AuthGuard?.logout?.();
        throw new Error("Не авторизован");
      }

      if (response.status === 403) {
        throw new Error("Недостаточно прав");
      }

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "Не удалось скачать PDF");
      }

      return response;
    }

    function currentQuery() {
      const params = new URLSearchParams();
      if (els.search?.value.trim()) params.set("search", els.search.value.trim());
      if (els.type?.value) params.set("type", els.type.value);
      if (els.status?.value) params.set("status", els.status.value);
      if (els.dateFrom?.value) params.set("date_from", els.dateFrom.value);
      if (els.dateTo?.value) params.set("date_to", els.dateTo.value);
      const query = params.toString();
      return query ? `?${query}` : "";
    }

    function toast(message, type = "info") {
      window.MedUI?.showToast?.(message, type);
    }

    async function loadDocuments() {
      if (!els.list) return;
      window.MedUI?.showSkeleton?.(els.list, 5);
      if (els.empty) els.empty.hidden = true;

      try {
        state.documents = await apiJson(`${config.basePath}${currentQuery()}`);
        renderDocuments();
      } catch (error) {
        console.error("DOCUMENTS LOAD ERROR:", error);
        els.list.innerHTML = `<div class="error-state">${escapeHtml(error.message)}</div>`;
        toast(error.message || "Не удалось загрузить документы", "error");
      }
    }

    async function loadOptions(patientId = "") {
      if (!config.canCreate && !config.canEdit) return state.options;
      const suffix = patientId ? `?patient_id=${encodeURIComponent(patientId)}` : "";
      const data = await apiJson(`${config.optionsPath}${suffix}`);
      state.options = {
        patients: asArray(data.patients).length ? asArray(data.patients) : state.options.patients,
        doctors: asArray(data.doctors).length ? asArray(data.doctors) : state.options.doctors,
        appointments: asArray(data.appointments),
        records: asArray(data.records),
        doctor: data.doctor || state.options.doctor
      };
      return state.options;
    }

    function statusClass(status) {
      if (status === "issued") return "completed";
      if (status === "cancelled") return "cancelled";
      return "pending";
    }

    function rowTemplate(item) {
      const actionButtons = [
        `<button class="action-btn" type="button" data-doc-action="open" data-id="${item.id}" title="Открыть" aria-label="Открыть"><i data-lucide="panel-right-open"></i></button>`,
        `<button class="action-btn" type="button" data-doc-action="pdf" data-id="${item.id}" title="Скачать PDF" aria-label="Скачать PDF"><i data-lucide="download"></i></button>`,
        `<button class="action-btn" type="button" data-doc-action="print" data-id="${item.id}" title="Печать" aria-label="Печать"><i data-lucide="printer"></i></button>`
      ];

      if (config.canEdit) {
        actionButtons.push(`<button class="action-btn edit" type="button" data-doc-action="edit" data-id="${item.id}" title="Редактировать" aria-label="Редактировать"><i data-lucide="edit-3"></i></button>`);
      }

      if (config.canCancel) {
        actionButtons.push(`<button class="action-btn delete" type="button" data-doc-action="cancel" data-id="${item.id}" title="Отменить" aria-label="Отменить"><i data-lucide="ban"></i></button>`);
      }

      return `
        <article class="table-row document-row document-row-${escapeHtml(config.role)}" data-document-id="${escapeHtml(item.id)}">
          <div class="service-left">
            <div class="service-icon icon-blue">
              <i data-lucide="${TYPE_ICONS[item.document_type] || "file-text"}"></i>
            </div>
            <div class="service-info">
              <b>${escapeHtml(item.title || documentTypeLabel(item.document_type))}</b>
              <span>${escapeHtml(documentTypeLabel(item.document_type))} • #${escapeHtml(item.id)}</span>
            </div>
          </div>
          <div class="documents-patient-cell">
            <b>${escapeHtml(item.patient_name || "Пациент")}</b>
            <span>${escapeHtml(item.patient_date_of_birth ? `рожд. ${formatDate(item.patient_date_of_birth)}` : item.patient_email || "—")}</span>
          </div>
          <div class="documents-doctor-cell">
            <b>${escapeHtml(item.doctor_name || "Врач")}</b>
            <span>${escapeHtml(item.doctor_specialization || "—")}</span>
          </div>
          <div class="documents-date-cell">
            <b>${escapeHtml(formatDate(item.created_at))}</b>
            <span>${escapeHtml(item.appointment_date ? `Приём ${formatDate(item.appointment_date)}` : "Без приёма")}</span>
          </div>
          <div><span class="status ${statusClass(item.status)}">${escapeHtml(statusLabel(item.status))}</span></div>
          <div class="actions documents-actions">${actionButtons.join("")}</div>
        </article>
      `;
    }

    function renderDocuments() {
      if (!els.list) return;

      if (!state.documents.length) {
        els.list.innerHTML = "";
        window.MedUI?.showEmptyState?.(els.empty, {
          icon: "file-search",
          title: "Документы не найдены",
          description: config.canCreate
            ? "Создайте первый медицинский документ или измените фильтры."
            : "Здесь появятся документы после оформления врачом или администратором."
        });
        return;
      }

      if (els.empty) els.empty.hidden = true;
      els.list.innerHTML = state.documents.map(rowTemplate).join("");
      window.MedUI?.refreshIcons?.();
    }

    function findDocument(id) {
      return state.documents.find((item) => String(item.id) === String(id)) || null;
    }

    async function loadDocument(id) {
      return apiJson(`${config.basePath}/${encodeURIComponent(id)}`);
    }

    function ensureDetailModal() {
      if (state.detailModal) return state.detailModal;

      const modal = document.createElement("div");
      modal.className = "modal-backdrop is-hidden documents-detail-backdrop";
      modal.innerHTML = `
        <section class="card modal-card document-detail-card" role="dialog" aria-modal="true" aria-labelledby="documentDetailTitle">
          <div class="modal-header">
            <div>
              <h3 id="documentDetailTitle">Документ</h3>
              <span id="documentDetailMeta"></span>
            </div>
            <button class="btn icon-btn" type="button" data-detail-close title="Закрыть" aria-label="Закрыть">
              <i data-lucide="x"></i>
            </button>
          </div>
          <div id="documentDetailBody" class="document-detail-body"></div>
          <div class="modal-actions document-detail-actions">
            <button class="btn btn-secondary" type="button" data-doc-modal-action="pdf">
              <i data-lucide="download"></i>
              PDF
            </button>
            <button class="btn btn-secondary" type="button" data-doc-modal-action="print">
              <i data-lucide="printer"></i>
              Печать
            </button>
            ${config.canEdit ? '<button class="btn btn-primary" type="button" data-doc-modal-action="edit"><i data-lucide="edit-3"></i>Редактировать</button>' : ""}
          </div>
        </section>
      `;

      modal.addEventListener("click", async (event) => {
        if (event.target === modal || event.target.closest("[data-detail-close]")) {
          closeDetailModal();
          return;
        }

        const action = event.target.closest("[data-doc-modal-action]")?.dataset.docModalAction;
        if (!action || !state.detail) return;

        if (action === "pdf") await downloadPdf(state.detail);
        if (action === "print") printDocument(state.detail);
        if (action === "edit") {
          closeDetailModal();
          openForm(state.detail);
        }
      });

      document.body.appendChild(modal);
      state.detailModal = modal;
      return modal;
    }

    function documentView(item) {
      return `
        <div class="document-paper">
          <div class="document-paper-header">
            <span>${escapeHtml(documentTypeLabel(item.document_type))}</span>
            <strong>${escapeHtml(item.title || documentTypeLabel(item.document_type))}</strong>
          </div>
          <div class="document-meta-grid">
            <div><span>Пациент</span><b>${escapeHtml(item.patient_name || "—")}</b></div>
            <div><span>Дата рождения</span><b>${escapeHtml(formatDate(item.patient_date_of_birth))}</b></div>
            <div><span>Врач</span><b>${escapeHtml(item.doctor_name || "—")}</b></div>
            <div><span>Специализация</span><b>${escapeHtml(item.doctor_specialization || "—")}</b></div>
            <div><span>Дата создания</span><b>${escapeHtml(formatDate(item.created_at))}</b></div>
            <div><span>Статус</span><b>${escapeHtml(statusLabel(item.status))}</b></div>
          </div>
          <section>
            <h4>Основной текст</h4>
            <p>${escapeHtml(item.content || "—")}</p>
          </section>
          <section>
            <h4>Диагноз</h4>
            <p>${escapeHtml(item.diagnosis || "—")}</p>
          </section>
          <section>
            <h4>Назначения и рекомендации</h4>
            <p>${escapeHtml(item.recommendations || "—")}</p>
          </section>
          <footer>
            <span>Подпись врача: ${escapeHtml(item.doctor_name || "Врач")}</span>
          </footer>
        </div>
      `;
    }

    async function openDetails(id) {
      try {
        const item = await loadDocument(id);
        state.detail = item;
        const modal = ensureDetailModal();
        modal.querySelector("#documentDetailTitle").textContent = item.title || documentTypeLabel(item.document_type);
        modal.querySelector("#documentDetailMeta").textContent = `${documentTypeLabel(item.document_type)} • ${statusLabel(item.status)}`;
        modal.querySelector("#documentDetailBody").innerHTML = documentView(item);
        modal.classList.remove("is-hidden");
        window.MedUI?.refreshIcons?.();
      } catch (error) {
        console.error("DOCUMENT DETAIL ERROR:", error);
        toast(error.message || "Не удалось открыть документ", "error");
      }
    }

    function closeDetailModal() {
      state.detailModal?.classList.add("is-hidden");
      state.detail = null;
    }

    function option(value, label, selectedValue) {
      return `<option value="${escapeHtml(value)}" ${String(value) === String(selectedValue || "") ? "selected" : ""}>${escapeHtml(label)}</option>`;
    }

    function typeOptions(selected) {
      return config.allowedTypes
        .map((type) => option(type, documentTypeLabel(type), selected))
        .join("");
    }

    function populateSelects(selected = {}) {
      const patientInput = document.getElementById("documentPatientInput");
      const doctorInput = document.getElementById("documentDoctorInput");
      const appointmentInput = document.getElementById("documentAppointmentInput");
      const recordInput = document.getElementById("documentRecordInput");
      const typeInput = document.getElementById("documentTypeInput");

      if (patientInput) {
        patientInput.innerHTML = [
          '<option value="">Выберите пациента</option>',
          ...state.options.patients.map((patient) => option(patient.id, `${patient.name || "Пациент"}${patient.email ? ` • ${patient.email}` : ""}`, selected.patient_id))
        ].join("");
      }

      if (doctorInput) {
        doctorInput.innerHTML = [
          '<option value="">Выберите врача</option>',
          ...state.options.doctors.map((doctor) => option(doctor.id, `${doctor.name || "Врач"}${doctor.specialization ? ` • ${doctor.specialization}` : ""}`, selected.doctor_id))
        ].join("");
      }

      if (appointmentInput) {
        appointmentInput.innerHTML = [
          '<option value="">Без привязки к приёму</option>',
          ...state.options.appointments.map((appointment) => {
            const status = appointment.status === "completed" ? "завершён" : appointment.status;
            return option(
              appointment.id,
              `${formatDate(appointment.date)} ${appointment.time || ""} • ${appointment.service_name || "Приём"} • ${status}`,
              selected.appointment_id
            );
          })
        ].join("");
      }

      if (recordInput) {
        recordInput.innerHTML = [
          '<option value="">Без записи медкарты</option>',
          ...state.options.records.map((record) => option(record.id, `Карта #${record.id} • ${formatDate(record.created_at)}${record.diagnosis ? ` • ${record.diagnosis}` : ""}`, selected.medical_record_id))
        ].join("");
      }

      if (typeInput) typeInput.innerHTML = typeOptions(selected.document_type);
    }

    function ensureFormModal() {
      if (state.modal) return state.modal;

      const modal = document.createElement("div");
      modal.className = "modal-backdrop is-hidden document-form-backdrop";
      modal.innerHTML = `
        <form class="card modal-card document-form-card" id="documentForm" novalidate>
          <div class="modal-header">
            <div>
              <h3 id="documentFormTitle">Новый документ</h3>
              <span id="documentFormSubtitle">Заполните данные документа и привязки.</span>
            </div>
            <button class="btn icon-btn" type="button" data-document-form-close title="Закрыть" aria-label="Закрыть">
              <i data-lucide="x"></i>
            </button>
          </div>

          <div class="document-form-grid">
            <label>
              Пациент
              <select id="documentPatientInput" name="patient_id" required></select>
            </label>
            <label class="document-doctor-field">
              Врач
              <select id="documentDoctorInput" name="doctor_id"></select>
            </label>
            <label>
              Запись на приём
              <select id="documentAppointmentInput" name="appointment_id"></select>
            </label>
            <label>
              Запись медкарты
              <select id="documentRecordInput" name="medical_record_id"></select>
            </label>
            <label>
              Тип документа
              <select id="documentTypeInput" name="document_type" required></select>
            </label>
            <label>
              Статус
              <select id="documentStatusInput" name="status">
                <option value="draft">Черновик</option>
                <option value="issued">Выдан</option>
                <option value="cancelled">Отменён</option>
              </select>
            </label>
          </div>

          <label>
            Заголовок
            <input id="documentTitleInput" name="title" type="text" maxlength="180" required>
          </label>
          <label>
            Диагноз
            <textarea id="documentDiagnosisInput" name="diagnosis" rows="3"></textarea>
          </label>
          <label>
            Основной текст
            <textarea id="documentContentInput" name="content" rows="6"></textarea>
          </label>
          <label>
            Рекомендации
            <textarea id="documentRecommendationsInput" name="recommendations" rows="4"></textarea>
          </label>

          <div class="form-message" id="documentFormMessage"></div>
          <div class="modal-actions">
            <button class="btn btn-secondary" type="button" data-document-form-close>Отмена</button>
            <button class="btn btn-primary" type="submit">
              <i data-lucide="save"></i>
              Сохранить
            </button>
          </div>
        </form>
      `;

      modal.addEventListener("click", (event) => {
        if (event.target === modal || event.target.closest("[data-document-form-close]")) closeForm();
      });

      document.body.appendChild(modal);

      const doctorField = modal.querySelector(".document-doctor-field");
      if (config.role === "doctor" && doctorField) doctorField.hidden = true;

      modal.querySelector("#documentPatientInput")?.addEventListener("change", async (event) => {
        const patientId = event.target.value;
        try {
          await loadOptions(patientId);
          populateSelects({ patient_id: patientId });
        } catch (error) {
          toast(error.message || "Не удалось загрузить данные пациента", "error");
        }
      });

      modal.querySelector("#documentTypeInput")?.addEventListener("change", (event) => {
        const title = modal.querySelector("#documentTitleInput");
        if (title && (!title.value || Object.values(DEFAULT_TITLES).includes(title.value))) {
          title.value = DEFAULT_TITLES[event.target.value] || "Медицинский документ";
        }
      });

      modal.querySelector("#documentAppointmentInput")?.addEventListener("change", (event) => {
        const appointment = state.options.appointments.find((item) => String(item.id) === String(event.target.value));
        const doctorInput = modal.querySelector("#documentDoctorInput");
        if (appointment?.doctor_id && doctorInput) doctorInput.value = String(appointment.doctor_id);

        const relatedRecord = state.options.records.find((record) => String(record.appointment_id) === String(event.target.value));
        const recordInput = modal.querySelector("#documentRecordInput");
        if (relatedRecord && recordInput && !recordInput.value) {
          recordInput.value = String(relatedRecord.id);
          fillFromRecord(relatedRecord);
        }
      });

      modal.querySelector("#documentRecordInput")?.addEventListener("change", (event) => {
        const record = state.options.records.find((item) => String(item.id) === String(event.target.value));
        if (record) fillFromRecord(record);
      });

      modal.querySelector("#documentForm")?.addEventListener("submit", submitForm);
      state.modal = modal;
      return modal;
    }

    function fillFromRecord(record) {
      const typeInput = document.getElementById("documentTypeInput");
      const diagnosis = document.getElementById("documentDiagnosisInput");
      const content = document.getElementById("documentContentInput");
      const recommendations = document.getElementById("documentRecommendationsInput");

      if (diagnosis && !diagnosis.value && record.diagnosis) diagnosis.value = record.diagnosis;
      if (recommendations && !recommendations.value && record.recommendations) recommendations.value = record.recommendations;

      if (content && !content.value && typeInput?.value === "doctor_conclusion") {
        content.value = [
          record.complaints ? `Жалобы:\n${record.complaints}` : "",
          record.notes ? `Осмотр:\n${record.notes}` : "",
          record.prescriptions ? `Назначения:\n${record.prescriptions}` : ""
        ].filter(Boolean).join("\n\n");
      }
    }

    async function openForm(item = null, forcedType = "") {
      if (!config.canCreate && !config.canEdit) return;
      state.editing = item;
      const modal = ensureFormModal();
      const selectedType = forcedType || item?.document_type || config.allowedTypes[0] || "doctor_conclusion";
      const selected = {
        patient_id: item?.patient_id || "",
        doctor_id: item?.doctor_id || "",
        appointment_id: item?.appointment_id || "",
        medical_record_id: item?.medical_record_id || "",
        document_type: selectedType
      };

      try {
        await loadOptions(selected.patient_id);
      } catch (error) {
        toast(error.message || "Не удалось загрузить справочники", "error");
      }

      populateSelects(selected);
      modal.querySelector("#documentForm")?.reset();
      populateSelects(selected);
      window.MedUI?.clearFormErrors?.(modal.querySelector("#documentForm"));

      modal.querySelector("#documentFormTitle").textContent = item ? "Редактировать документ" : "Создать документ";
      modal.querySelector("#documentFormSubtitle").textContent = item
        ? "Изменения сохранятся в PostgreSQL."
        : "PDF будет формироваться на backend после сохранения.";
      modal.querySelector("#documentTypeInput").value = selectedType;
      modal.querySelector("#documentStatusInput").value = item?.status || "issued";
      modal.querySelector("#documentTitleInput").value = item?.title || DEFAULT_TITLES[selectedType] || "Медицинский документ";
      modal.querySelector("#documentDiagnosisInput").value = item?.diagnosis || "";
      modal.querySelector("#documentContentInput").value = item?.content || "";
      modal.querySelector("#documentRecommendationsInput").value = item?.recommendations || "";
      modal.querySelector("#documentFormMessage").textContent = "";
      modal.classList.remove("is-hidden");
      window.setTimeout(() => modal.querySelector("#documentPatientInput")?.focus(), 30);
      window.MedUI?.refreshIcons?.();
    }

    function closeForm() {
      state.modal?.classList.add("is-hidden");
      state.editing = null;
    }

    function formPayload(form) {
      const data = new FormData(form);
      const payload = {
        patient_id: data.get("patient_id"),
        appointment_id: data.get("appointment_id") || null,
        medical_record_id: data.get("medical_record_id") || null,
        document_type: data.get("document_type"),
        title: data.get("title"),
        diagnosis: data.get("diagnosis"),
        content: data.get("content"),
        recommendations: data.get("recommendations"),
        status: data.get("status") || "draft"
      };

      if (config.role !== "doctor") payload.doctor_id = data.get("doctor_id");
      return payload;
    }

    function validatePayload(payload, form) {
      const errors = [];
      if (!payload.patient_id) errors.push([form.querySelector("#documentPatientInput"), "Выберите пациента"]);
      if (config.role !== "doctor" && !payload.doctor_id) errors.push([form.querySelector("#documentDoctorInput"), "Выберите врача"]);
      if (!payload.title?.trim()) errors.push([form.querySelector("#documentTitleInput"), "Укажите заголовок"]);
      if (payload.document_type === "doctor_conclusion" && !payload.appointment_id) {
        errors.push([form.querySelector("#documentAppointmentInput"), "Для заключения нужен завершённый приём"]);
      }
      return errors;
    }

    async function submitForm(event) {
      event.preventDefault();
      const form = event.currentTarget;
      const submit = form.querySelector("button[type='submit']");
      const message = form.querySelector("#documentFormMessage");
      const payload = formPayload(form);
      const errors = validatePayload(payload, form);

      window.MedUI?.clearFormErrors?.(form);
      message.textContent = "";

      if (errors.length) {
        errors.forEach(([field, text]) => window.MedUI?.showFieldError?.(field, text));
        toast("Проверьте поля документа", "warning");
        return;
      }

      window.MedUI?.setButtonLoading?.(submit, true, "Сохранение...");

      try {
        const id = state.editing?.id;
        const saved = await apiJson(id ? `${config.basePath}/${id}` : config.basePath, {
          method: id ? "PUT" : "POST",
          body: JSON.stringify(payload)
        });

        closeForm();
        await loadDocuments();
        toast(id ? "Документ сохранён" : "Документ создан", "success");
        if (saved?.id) state.detail = saved;
      } catch (error) {
        console.error("DOCUMENT SAVE ERROR:", error);
        message.textContent = error.message || "Не удалось сохранить документ";
        toast(error.message || "Не удалось сохранить документ", "error");
      } finally {
        window.MedUI?.setButtonLoading?.(submit, false);
      }
    }

    async function downloadPdf(item) {
      try {
        if (config.canGenerate) {
          await apiJson(`${config.basePath}/${item.id}/generate-pdf`, { method: "POST" });
        }

        const response = await apiPdf(`${config.basePath}/${item.id}/pdf`);
        const blob = await response.blob();
        const href = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = href;
        link.download = parseFileName(response.headers.get("content-disposition"), fallbackPdfName(item));
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(href), 500);
        toast("PDF скачан", "success");
      } catch (error) {
        console.error("DOCUMENT PDF ERROR:", error);
        toast(error.message || "Не удалось скачать PDF", "error");
      }
    }

    function printDocument(item) {
      if (!els.printArea) return;
      els.printArea.innerHTML = documentView(item);
      els.printArea.hidden = false;
      window.setTimeout(() => window.print(), 80);
    }

    window.addEventListener("afterprint", () => {
      if (els.printArea) {
        els.printArea.hidden = true;
        els.printArea.innerHTML = "";
      }
    });

    async function cancelDocument(item) {
      const confirmed = await window.MedUI?.showConfirmModal?.({
        title: "Отменить документ?",
        description: item.title || documentTypeLabel(item.document_type),
        warning: "Документ останется в базе, но получит статус «Отменён».",
        confirmText: "Отменить",
        cancelText: "Назад",
        type: "warning",
        details: [
          { label: "Пациент", value: item.patient_name || "—" },
          { label: "Тип", value: documentTypeLabel(item.document_type) }
        ]
      });

      if (!confirmed) return;

      try {
        await apiJson(`${config.basePath}/${item.id}`, { method: "DELETE" });
        await loadDocuments();
        toast("Документ отменён", "success");
      } catch (error) {
        console.error("DOCUMENT CANCEL ERROR:", error);
        toast(error.message || "Не удалось отменить документ", "error");
      }
    }

    async function handleAction(action, id) {
      const item = findDocument(id) || await loadDocument(id);
      if (!item) return;

      if (action === "open") await openDetails(id);
      if (action === "pdf") await downloadPdf(item);
      if (action === "print") printDocument(item);
      if (action === "edit") await openForm(item);
      if (action === "cancel") await cancelDocument(item);
    }

    els.list?.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-doc-action]");
      if (button) {
        event.preventDefault();
        event.stopPropagation();
        await handleAction(button.dataset.docAction, button.dataset.id);
        return;
      }

      const row = event.target.closest("[data-document-id]");
      if (row) await openDetails(row.dataset.documentId);
    });

    [els.search, els.type, els.status, els.dateFrom, els.dateTo].forEach((field) => {
      field?.addEventListener(field === els.search ? "input" : "change", () => loadDocuments());
    });

    els.create?.addEventListener("click", () => openForm());
    els.createExtract?.addEventListener("click", () => openForm(null, "patient_extract"));
    els.createConclusion?.addEventListener("click", () => openForm(null, "doctor_conclusion"));
    els.createCertificate?.addEventListener("click", () => openForm(null, "medical_certificate"));

    if (config.canCreate || config.canEdit) {
      loadOptions().catch((error) => console.warn("DOCUMENT OPTIONS INIT ERROR:", error));
    }
    loadDocuments();
  }

  window.MedDocumentsPage = { init };
})();
