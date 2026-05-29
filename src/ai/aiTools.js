const { AI_AUDIT_ACTIONS, logAIAction } = require("./aiLogger");
const { assertRoleAllowed, normalizeMessage } = require("./aiSecurity");
const { cleanText, isIsoDate, requirePositiveInt } = require("../utils/security");

const TOOL_TIMEOUT_MS = Number(process.env.AI_TOOL_TIMEOUT_MS || 12000);

const toolRegistry = Object.freeze([
  { name: "searchServices", roles: ["patient", "doctor", "admin"], dangerous: false },
  { name: "getServiceDoctors", roles: ["patient", "doctor", "admin"], dangerous: false },
  { name: "getAvailableSlots", roles: ["patient", "doctor", "admin"], dangerous: false },
  { name: "createAppointment", roles: ["patient", "doctor", "admin"], dangerous: true },
  { name: "cancelAppointment", roles: ["patient", "doctor", "admin"], dangerous: true },
  { name: "getPatientAppointments", roles: ["patient"], dangerous: false },
  { name: "getPatientPayments", roles: ["patient", "admin"], dangerous: false },
  { name: "getPatientDocuments", roles: ["patient"], dangerous: false },
  { name: "getPatientMedicalCard", roles: ["patient"], dangerous: false },
  { name: "getDoctorSchedule", roles: ["doctor"], dangerous: false },
  { name: "getDoctorPatients", roles: ["doctor"], dangerous: false },
  { name: "getDoctorPatientHistory", roles: ["doctor"], dangerous: false },
  { name: "createConclusionDraft", roles: ["doctor"], dangerous: false },
  { name: "saveConclusionDraft", roles: ["doctor"], dangerous: true },
  { name: "getAdminDashboardSummary", roles: ["admin"], dangerous: false },
  { name: "getAdminClinicInsights", roles: ["admin"], dangerous: false },
  { name: "getAdminAppointments", roles: ["admin"], dangerous: false },
  { name: "getAdminPayments", roles: ["admin"], dangerous: false },
  { name: "getRevenueSummary", roles: ["admin"], dangerous: false }
]);

function internalBaseUrl() {
  return (process.env.AI_INTERNAL_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/+$/, "");
}

function authHeader(req) {
  const header = req?.headers?.authorization || "";
  return header.startsWith("Bearer ") ? header : "";
}

function compactRows(rows, limit = 8) {
  if (!Array.isArray(rows)) return rows;
  return rows.slice(0, limit).map((row) => {
    if (!row || typeof row !== "object") return row;
    return Object.fromEntries(
      Object.entries(row)
        .filter(([key]) => !["password", "token", "jwt", "secret"].some((bad) => key.toLowerCase().includes(bad)))
        .map(([key, value]) => {
          if (typeof value === "string") return [key, cleanText(value, { max: 500 })];
          if (Array.isArray(value)) return [key, compactRows(value, 5)];
          return [key, value];
        })
    );
  });
}

async function backendFetch(req, path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || TOOL_TIMEOUT_MS);

  try {
    const response = await fetch(`${internalBaseUrl()}${path}`, {
      method: options.method || "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: authHeader(req)
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal
    });

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json")
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const error = new Error(payload?.error || payload?.message || "Backend action failed");
      error.status = response.status;
      error.publicMessage = payload?.error || "Действие AI не выполнено.";
      throw error;
    }

    return payload;
  } catch (err) {
    if (err.name === "AbortError") {
      const error = new Error("Backend action timeout");
      error.status = 504;
      error.publicMessage = "Действие выполнялось слишком долго. Попробуйте ещё раз.";
      throw error;
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

function toolByName(name) {
  return toolRegistry.find((tool) => tool.name === name);
}

function isToolDangerous(name) {
  return Boolean(toolByName(name)?.dangerous);
}

function assertToolRole(name, role) {
  const tool = toolByName(name);
  if (!tool) {
    const error = new Error("AI tool is not allowed");
    error.status = 400;
    throw error;
  }
  assertRoleAllowed(role, tool.roles);
  return tool;
}

function toQuery(params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
  });
  const text = query.toString();
  return text ? `?${text}` : "";
}

function compactMedicalCard(payload) {
  if (!payload || typeof payload !== "object") return payload;

  return {
    patient: payload.patient
      ? compactRows([payload.patient], 1)[0]
      : null,
    records: compactRows(payload.records || [], 6),
    visits: compactRows(payload.visits || [], 8),
    files: compactRows(payload.files || [], 5),
    permissions: payload.permissions || {}
  };
}

function positiveIntOrNull(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function normalizeStatusArg(value, allowed) {
  const status = cleanText(value || "", { max: 40 }).toLowerCase();
  return allowed.includes(status) ? status : undefined;
}

function cleanLongAIText(value, max = 12000) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

async function executeTool(name, args = {}, context = {}) {
  const { req } = context;
  const role = req?.user?.role;
  const tool = assertToolRole(name, role);

  try {
    await logAIAction(req, {
      actionType: name,
      auditAction: AI_AUDIT_ACTIONS.toolCalled,
      actionPayload: { args, stage: "started", dangerous: tool.dangerous }
    });

    const result = await toolExecutors[name](args, context);

    await logAIAction(req, {
      actionType: name,
      auditAction: completedAuditAction(name, tool),
      actionPayload: { args, stage: "completed" },
      response: JSON.stringify(result).slice(0, 2000),
      success: true
    });

    return result;
  } catch (err) {
    await logAIAction(req, {
      actionType: name,
      auditAction: err.status === 403 ? AI_AUDIT_ACTIONS.actionDenied : AI_AUDIT_ACTIONS.toolCalled,
      actionPayload: {
        args,
        stage: "failed",
        reason: err.publicMessage || err.message
      },
      success: false
    });
    throw err;
  }
}

function completedAuditAction(name, tool) {
  if (name === "createAppointment") return AI_AUDIT_ACTIONS.appointmentCreated;
  if (name === "cancelAppointment") return AI_AUDIT_ACTIONS.appointmentCancelled;
  if (name === "createConclusionDraft") return AI_AUDIT_ACTIONS.conclusionDraftCreated;
  if (name === "saveConclusionDraft") return AI_AUDIT_ACTIONS.actionExecuted;
  if (name.startsWith("getAdmin")) return AI_AUDIT_ACTIONS.adminAnalyticsRequested;
  if (name === "getRevenueSummary") return AI_AUDIT_ACTIONS.adminAnalyticsRequested;
  return tool.dangerous ? AI_AUDIT_ACTIONS.actionExecuted : AI_AUDIT_ACTIONS.toolCalled;
}

function normalizeDate(value) {
  const raw = cleanText(value, { max: 10 });
  return isIsoDate(raw) ? raw : null;
}

const toolExecutors = {
  async searchServices(args, { req }) {
    const query = cleanText(args.query || "", { max: 80 });
    const role = req.user.role;
    const base = role === "patient"
      ? "/patient/services"
      : role === "doctor"
        ? "/doctor/services"
        : "/services";
    const payload = await backendFetch(req, `${base}${toQuery({ search: query, limit: 10 })}`);
    return compactRows(payload, 8);
  },

  async getServiceDoctors(args, { req }) {
    const serviceId = requirePositiveInt(args.serviceId || args.service_id, "Некорректная услуга");
    const payload = await backendFetch(req, `/services/${serviceId}/doctors`);
    return compactRows(payload, 8);
  },

  async getAvailableSlots(args, { req }) {
    const doctorId = requirePositiveInt(args.doctorId || args.doctor_id, "Некорректный врач");
    const serviceId = requirePositiveInt(args.serviceId || args.service_id, "Некорректная услуга");
    const date = normalizeDate(args.date);
    if (!date) {
      const error = new Error("Некорректная дата");
      error.status = 400;
      error.publicMessage = "Укажите дату в формате YYYY-MM-DD.";
      throw error;
    }
    const payload = await backendFetch(
      req,
      `/doctors/${doctorId}/available-slots${toQuery({ service_id: serviceId, date })}`
    );
    return Array.isArray(payload) ? payload.slice(0, 12) : [];
  },

  async createAppointment(args, { req }) {
    const body = {
      doctor_id: requirePositiveInt(args.doctor_id || args.doctorId, "Некорректный врач"),
      service_id: requirePositiveInt(args.service_id || args.serviceId, "Некорректная услуга"),
      date: normalizeDate(args.date),
      time: cleanText(args.time || "", { max: 5 }),
      comment: cleanText(args.comment || "Создано через AI-помощника", { max: 500 })
    };

    if (!body.date || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.time)) {
      const error = new Error("Дата и время обязательны");
      error.status = 400;
      error.publicMessage = "Для записи нужны дата и время.";
      throw error;
    }

    const endpoint = req.user.role === "patient"
      ? "/patient/appointments"
      : req.user.role === "doctor"
        ? "/doctor/appointments"
        : "/appointments";

    if (req.user.role === "doctor" && args.patient_id) {
      body.patient_id = requirePositiveInt(args.patient_id, "Некорректный пациент");
    }
    if (req.user.role === "admin" && args.patient_id) {
      body.patient_id = requirePositiveInt(args.patient_id, "Некорректный пациент");
    }

    const created = await backendFetch(req, endpoint, {
      method: "POST",
      body
    });

    if (created && typeof created === "object" && !created.service_price) {
      try {
        const service = await backendFetch(req, `/services/${body.service_id}`);
        created.service_price = service?.price;
        created.service_currency = service?.currency || "RUB";
      } catch {
        // Appointment creation already succeeded; price enrichment is best-effort.
      }
    }

    return created;
  },

  async cancelAppointment(args, { req }) {
    const appointmentId = requirePositiveInt(
      args.appointment_id || args.appointmentId || args.id,
      "Некорректная запись"
    );
    const role = req.user.role;
    const endpoint = role === "patient"
      ? `/patient/appointments/${appointmentId}/cancel`
      : role === "doctor"
        ? `/doctor/appointments/${appointmentId}/cancel`
        : `/appointments/${appointmentId}/cancel`;

    return backendFetch(req, endpoint, { method: "PUT" });
  },

  async getPatientAppointments(args, { req }) {
    const payload = await backendFetch(req, `/patient/appointments${toQuery({
      status: args.status,
      date_from: args.date_from,
      date_to: args.date_to,
      limit: 20
    })}`);
    return compactRows(payload, 10);
  },

  async getPatientPayments(args, { req }) {
    const role = req.user.role;
    const endpoint = role === "admin" ? "/api/payments" : "/patient/payments";
    const payload = await backendFetch(req, `${endpoint}${toQuery({
      status: normalizeStatusArg(args.status, ["paid", "pending", "cancelled", "failed", "refunded"]),
      patient_id: role === "admin" ? positiveIntOrNull(args.patient_id || args.patientId) : undefined,
      service_id: positiveIntOrNull(args.service_id || args.serviceId),
      date_from: args.date_from,
      date_to: args.date_to,
      q: role === "admin" ? cleanText(args.query || args.q || "", { max: 80 }) : undefined,
      search: role !== "admin" ? cleanText(args.query || args.q || "", { max: 80 }) : undefined,
      limit: 20
    })}`);
    return compactRows(payload, 10);
  },

  async getPatientDocuments(args, { req }) {
    const payload = await backendFetch(req, `/patient/documents${toQuery({ limit: 20, search: args.query })}`);
    return compactRows(payload, 10);
  },

  async getPatientMedicalCard(args, { req }) {
    const payload = await backendFetch(req, "/patient/medical-card");
    return compactMedicalCard(payload);
  },

  async getDoctorSchedule(args, { req }) {
    const payload = await backendFetch(req, `/doctor/appointments${toQuery({
      status: args.status || "active",
      date_from: args.date_from,
      date_to: args.date_to,
      limit: 30
    })}`);
    return compactRows(payload, 12);
  },

  async getDoctorPatients(args, { req }) {
    const payload = await backendFetch(req, `/doctor/patients${toQuery({
      search: args.query,
      limit: 20
    })}`);
    return compactRows(payload, 10);
  },

  async getDoctorPatientHistory(args, { req }) {
    const patientId = positiveIntOrNull(args.patient_id || args.patientId || args.id);
    if (!patientId) {
      const patients = await backendFetch(req, `/doctor/patients${toQuery({
        search: args.query,
        limit: 8
      })}`);
      return {
        needs_patient_selection: true,
        patients: compactRows(patients, 8)
      };
    }

    const payload = await backendFetch(req, `/doctor/patients/${patientId}/medical-card`);
    return compactMedicalCard(payload);
  },

  async createConclusionDraft(args, { req }) {
    const patientId = positiveIntOrNull(args.patient_id || args.patientId || args.id);
    if (!patientId) {
      const patients = await backendFetch(req, `/doctor/patients${toQuery({
        search: args.query,
        limit: 8
      })}`);
      return {
        needs_patient_selection: true,
        patients: compactRows(patients, 8)
      };
    }

    const [options, card] = await Promise.all([
      backendFetch(req, `/doctor/documents/options${toQuery({ patient_id: patientId })}`),
      backendFetch(req, `/doctor/patients/${patientId}/medical-card`)
    ]);

    const appointmentId = positiveIntOrNull(args.appointment_id || args.appointmentId);
    const recordId = positiveIntOrNull(args.medical_record_id || args.medicalRecordId);
    const selectedPatient = (options?.patients || []).find((item) => Number(item.id) === patientId) || null;

    return {
      draft_only: true,
      patient: compactRows(selectedPatient ? [selectedPatient] : [], 1)[0] || compactMedicalCard(card).patient,
      appointment: appointmentId
        ? compactRows((options?.appointments || []).filter((item) => Number(item.id) === appointmentId), 1)[0] || null
        : compactRows(options?.appointments || [], 5),
      record: recordId
        ? compactRows((options?.records || []).filter((item) => Number(item.id) === recordId), 1)[0] || null
        : compactRows(options?.records || [], 5),
      card: compactMedicalCard(card),
      instruction: "Создать только текст черновика. Не сохранять документ автоматически."
    };
  },

  async saveConclusionDraft(args, { req }) {
    const patientId = requirePositiveInt(args.patient_id || args.patientId, "Некорректный пациент");
    const body = {
      patient_id: patientId,
      appointment_id: positiveIntOrNull(args.appointment_id || args.appointmentId) || undefined,
      medical_record_id: positiveIntOrNull(args.medical_record_id || args.medicalRecordId) || undefined,
      document_type: "doctor_conclusion",
      title: cleanText(args.title || "Черновик заключения AI", { max: 180 }),
      content: cleanLongAIText(args.content || "", 12000),
      diagnosis: cleanLongAIText(args.diagnosis || "", 4000) || undefined,
      recommendations: cleanLongAIText(args.recommendations || "", 6000) || undefined,
      status: "draft"
    };

    if (!body.content) {
      const error = new Error("Пустой черновик");
      error.status = 400;
      error.publicMessage = "Черновик пустой, сохранять нечего.";
      throw error;
    }

    return backendFetch(req, "/doctor/documents", {
      method: "POST",
      body
    });
  },

  async getAdminDashboardSummary(args, { req }) {
    const payload = await backendFetch(req, "/stats");
    return payload;
  },

  async getAdminClinicInsights(args, { req }) {
    const range = periodToRange(cleanText(args.period || "", { max: 40 }) || "today");
    const [stats, paymentsSummary, cancelledAppointments, activeAppointments, pendingPayments, refundedPayments] = await Promise.all([
      backendFetch(req, "/stats"),
      backendFetch(req, "/api/payments/summary"),
      backendFetch(req, `/appointments${toQuery({
        status: "cancelled",
        date_from: range.date_from,
        date_to: range.date_to,
        limit: 30
      })}`),
      backendFetch(req, `/appointments${toQuery({
        status: "active",
        date_from: range.date_from,
        date_to: range.date_to,
        limit: 300
      })}`),
      backendFetch(req, `/api/payments${toQuery({
        status: "pending",
        date_from: range.date_from,
        date_to: range.date_to,
        limit: 30
      })}`),
      backendFetch(req, `/api/payments${toQuery({
        status: "refunded",
        date_from: range.date_from,
        date_to: range.date_to,
        limit: 20
      })}`)
    ]);

    return {
      period: range,
      stats,
      payments_summary: paymentsSummary,
      active_appointments: compactRows(activeAppointments, 20),
      cancelled_appointments: compactRows(cancelledAppointments, 12),
      pending_payments: compactRows(pendingPayments, 12),
      refunded_payments: compactRows(refundedPayments, 8)
    };
  },

  async getAdminAppointments(args, { req }) {
    const period = cleanText(args.period || "", { max: 40 });
    const range = args.date_from || args.date_to || !period ? {} : periodToRange(period);
    const payload = await backendFetch(req, `/appointments${toQuery({
      status: normalizeStatusArg(args.status, ["active", "completed", "cancelled"]),
      doctor_id: positiveIntOrNull(args.doctor_id || args.doctorId),
      patient_id: positiveIntOrNull(args.patient_id || args.patientId),
      service_id: positiveIntOrNull(args.service_id || args.serviceId),
      date_from: args.date_from || range.date_from,
      date_to: args.date_to || range.date_to,
      search: cleanText(args.query || args.q || "", { max: 80 }),
      limit: 40
    })}`);
    return compactRows(payload, 20);
  },

  async getAdminPayments(args, { req }) {
    const period = cleanText(args.period || "", { max: 40 });
    const range = args.date_from || args.date_to || !period ? {} : periodToRange(period);
    const payload = await backendFetch(req, `/api/payments${toQuery({
      status: normalizeStatusArg(args.status, ["paid", "pending", "cancelled", "failed", "refunded"]),
      patient_id: positiveIntOrNull(args.patient_id || args.patientId),
      service_id: positiveIntOrNull(args.service_id || args.serviceId),
      date_from: args.date_from || range.date_from,
      date_to: args.date_to || range.date_to,
      q: cleanText(args.query || args.q || "", { max: 80 }),
      limit: 40
    })}`);
    return compactRows(payload, 20);
  },

  async getRevenueSummary(args, { req }) {
    const period = cleanText(args.period || "", { max: 40 }).toLowerCase();
    const query = cleanText(args.query || args.q || "", { max: 80 });
    if (!period || period === "all") {
      if (!query) return backendFetch(req, "/api/payments/summary");
    }

    const range = period && period !== "all" ? periodToRange(period) : {};
    const payments = await backendFetch(req, `/api/payments${toQuery({
      status: "paid",
      date_from: range.date_from,
      date_to: range.date_to,
      q: query,
      limit: 300
    })}`);
    const rows = Array.isArray(payments) ? payments : [];
    return {
      period,
      date_from: range.date_from || null,
      date_to: range.date_to || null,
      paid_count: rows.length,
      paid_amount: rows.reduce((sum, item) => sum + Number(item.amount || 0), 0),
      payments: compactRows(rows, 8)
    };
  }
};

function isoDate(date) {
  const copy = new Date(date);
  copy.setMinutes(copy.getMinutes() - copy.getTimezoneOffset());
  return copy.toISOString().slice(0, 10);
}

function periodToRange(period) {
  const now = new Date();
  const start = new Date(now);

  if (/сегодня|today/.test(period)) {
    start.setHours(0, 0, 0, 0);
  } else if (/вчера|yesterday/.test(period)) {
    start.setDate(now.getDate() - 1);
    now.setDate(now.getDate() - 1);
  } else if (/месяц|month/.test(period)) {
    start.setDate(1);
  } else if (/недел|week/.test(period)) {
    start.setDate(now.getDate() - 6);
  } else if (/год|year/.test(period)) {
    start.setMonth(0, 1);
  } else {
    start.setDate(now.getDate() - 30);
  }

  return {
    date_from: isoDate(start),
    date_to: isoDate(now)
  };
}

function extractServiceQuery(message) {
  const text = normalizeMessage(message).toLowerCase();
  if (/чистк|гигиен/u.test(text) && /зуб|полост/u.test(text)) return "чистка зубов";
  if (/стоматолог|зуб|десн|кариес/u.test(text)) return "стоматолог";
  if (/кардиолог|сердц|давлен|экг/u.test(text)) return "кардиолог";
  if (/узи/u.test(text)) return "узи";
  if (/мрт/u.test(text)) return "мрт";
  if (/кт/u.test(text)) return "кт";
  if (/анализ|кров|моч/u.test(text)) return "анализ";

  return text
    .replace(/запиши(те)?|записаться|хочу|можно|меня|на|к|какие|есть|услуги|услуга|покажи|найди|подбери|следующую|неделю|сегодня|завтра|врач[ау]?/giu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function idFromContext(context, key) {
  const page = context?.page && typeof context.page === "object" ? context.page : {};
  return positiveIntOrNull(page[key] || context?.[key]);
}

function parseIdNear(message, words = []) {
  const text = normalizeMessage(message).toLowerCase();
  const direct = text.match(/#\s*(\d{1,9})\b/u);
  if (direct) return positiveIntOrNull(direct[1]);

  for (const word of words) {
    const pattern = new RegExp(`${word}\\D{0,16}(\\d{1,9})\\b`, "iu");
    const match = text.match(pattern);
    if (match) return positiveIntOrNull(match[1]);
  }

  const idWord = text.match(/\b(?:id|№|номер)\s*(\d{1,9})\b/iu);
  return idWord ? positiveIntOrNull(idWord[1]) : null;
}

function extractPatientQuery(message) {
  return normalizeMessage(message)
    .replace(/кратко|перескажи|истори[яю]|медкарт[ау]?|пациент[а-я]*|оформи|создай|черновик|заключени[ея]|жалоб[уы]?|рекомендаци[ияй]*/giu, " ")
    .replace(/\b(id|№|номер)\s*\d+\b/giu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function periodArgFromText(text) {
  if (/сегодня|today/u.test(text)) return "today";
  if (/вчера|yesterday/u.test(text)) return "yesterday";
  if (/недел|week/u.test(text)) return "week";
  if (/месяц|month/u.test(text)) return "month";
  if (/год|year/u.test(text)) return "year";
  return "";
}

function revenueQueryFromText(text) {
  if (/стоматолог|зуб|десн|чистк/u.test(text)) return "стоматолог";
  if (/кардиолог|сердц|экг/u.test(text)) return "кардиолог";
  if (/узи|мрт|кт|анализ/u.test(text)) return extractServiceQuery(text);
  return "";
}

function detectToolIntent(message, role, context = {}) {
  const text = normalizeMessage(message).toLowerCase();

  if (role === "patient" && /плат[её]ж|оплат|долг|сч[её]т/.test(text)) {
    return { name: "getPatientPayments", args: {} };
  }

  if (role === "patient" && /мои\s+запис|покажи\s+запис|записи|при[её]мы/.test(text)) {
    return { name: "getPatientAppointments", args: {} };
  }

  if (role === "patient" && /документ|справк|файл/.test(text)) {
    return { name: "getPatientDocuments", args: {} };
  }

  if (role === "patient" && /медкарт|назначен|рекомендац|заключен|заключён|истори[яю]\s+болезн|объясни/u.test(text)) {
    return { name: "getPatientMedicalCard", args: {} };
  }

  if (/(^|\s)(отмени|отменить|cancel)(\s|$)/u.test(text) && /запис|при[её]м|appointment/u.test(text)) {
    return {
      name: "cancelAppointment",
      args: {
        appointment_id: parseIdNear(text, ["запис", "при[её]м", "appointment"]) || idFromContext(context, "appointmentId")
      }
    };
  }

  if (/запиш|записаться|записать|создай\s+запис|слот|свободн|есть\s+ли\s+.*время|хочу\s+(?:на|к)|нужен\s+[a-zа-яё]+/u.test(text)) {
    return { name: "appointmentFlow", query: extractServiceQuery(text) };
  }

  if (/услуг|процедур|стоимост|цена|стоматолог|чистк|анализ|узи|мрт|кт|кардиолог/.test(text)) {
    return { name: "searchServices", args: { query: extractServiceQuery(text) || text.slice(0, 80) } };
  }

  if (role === "doctor" && /расписан|записи|при[её]мы/.test(text)) {
    return { name: "getDoctorSchedule", args: defaultDoctorRange() };
  }

  if (role === "doctor" && /истори|медкарт|анамнез|перескаж|summary|сводк/u.test(text) && /пациент/u.test(text)) {
    return {
      name: "getDoctorPatientHistory",
      args: {
        patient_id: parseIdNear(text, ["пациент"]) || idFromContext(context, "patientId"),
        query: extractPatientQuery(text)
      }
    };
  }

  if (role === "doctor" && /заключен|заключён|черновик|draft/u.test(text)) {
    return {
      name: "createConclusionDraft",
      args: {
        patient_id: parseIdNear(text, ["пациент"]) || idFromContext(context, "patientId"),
        appointment_id: parseIdNear(text, ["запис", "при[её]м"]) || idFromContext(context, "appointmentId"),
        query: extractPatientQuery(text)
      }
    };
  }

  if (role === "doctor" && /жалоб|рекомендац|оформи|структурируй/u.test(text)) {
    return null;
  }

  if (role === "doctor" && /пациент/.test(text)) {
    return { name: "getDoctorPatients", args: { query: extractServiceQuery(text) } };
  }

  if (role === "admin" && /неоплач|pending|просроч|долг/u.test(text)) {
    return { name: "getAdminPayments", args: { status: "pending", period: periodArgFromText(text) } };
  }

  if (role === "admin" && /возврат|refund/u.test(text)) {
    return { name: "getAdminPayments", args: { status: "refunded", period: periodArgFromText(text) } };
  }

  if (role === "admin" && /отмен[её]н|cancelled|отмены/u.test(text) && /запис|при[её]м/u.test(text)) {
    return { name: "getAdminAppointments", args: { status: "cancelled", period: periodArgFromText(text) } };
  }

  if (role === "admin" && /выручк|доход|заработ|плат[её]ж/.test(text)) {
    return {
      name: /неоплач|pending|просроч|долг/u.test(text) ? "getAdminPayments" : "getRevenueSummary",
      args: {
        period: periodArgFromText(text) || (text.includes("месяц") ? "month" : "all"),
        query: revenueQueryFromText(text)
      }
    };
  }

  if (role === "admin" && /что\s+сегодня|сегодня\s+происход|загруж|перегруж|пустые?\s+слот|проблем|аналитик|статистик|dashboard|сводк|отч[её]т/.test(text)) {
    return { name: "getAdminClinicInsights", args: { period: periodArgFromText(text) || "today" } };
  }

  return null;
}

function defaultDoctorRange() {
  const now = new Date();
  const end = new Date(now);
  end.setDate(now.getDate() + 14);
  return {
    date_from: isoDate(now),
    date_to: isoDate(end),
    status: "active"
  };
}

module.exports = {
  compactRows,
  detectToolIntent,
  executeTool,
  isToolDangerous,
  toolByName,
  toolRegistry
};
