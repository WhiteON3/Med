const {
  generateAIResponse,
  getAIStatus
} = require("./ollamaClient");
const { buildSystemPrompt, buildToolContext } = require("./aiPrompts");
const {
  REFUSAL_OUT_OF_SCOPE,
  findSecurityViolation,
  guardAIReply,
  isAllowedClinicTopic,
  isCancellation,
  isConfirmation,
  normalizeMessage,
  responseWithMedicalDisclaimer,
  validateRole
} = require("./aiSecurity");
const {
  compactRows,
  detectToolIntent,
  executeTool,
  isToolDangerous
} = require("./aiTools");
const { AI_AUDIT_ACTIONS, logAIAction, logAIRequest, logSecurityEvent } = require("./aiLogger");

function statusPayload() {
  const status = getAIStatus();
  if (!status.enabled) {
    return {
      enabled: false,
      available: false,
      model: status.model,
      message: "AI отключён"
    };
  }

  if (!status.available) {
    return {
      enabled: true,
      available: false,
      installing: status.installing,
      pulling: status.pulling,
      model: status.model,
      message: status.message || "Ollama недоступна"
    };
  }

  return {
    enabled: true,
    available: true,
    model: status.model
  };
}

async function getStatus(req, res) {
  res.json(statusPayload());
}

function unavailableResponse(res) {
  const status = statusPayload();
  const message = status.message?.includes("Модель")
    ? status.message
    : "AI-помощник временно недоступен. Проверьте, запущена ли Ollama.";

  return res.status(503).json({
    reply: message,
    actions: [],
    context: {},
    status
  });
}

function normalizeContext(context) {
  if (!context || typeof context !== "object") return {};

  const pending = context.pendingAction && typeof context.pendingAction === "object"
    ? context.pendingAction
    : null;
  const page = context.page && typeof context.page === "object"
    ? context.page
    : {};

  const safePage = {
    path: normalizeMessage(page.path || "").slice(0, 180),
    patientId: positiveIntOrNull(page.patientId || page.patient_id),
    appointmentId: positiveIntOrNull(page.appointmentId || page.appointment_id),
    doctorId: positiveIntOrNull(page.doctorId || page.doctor_id),
    serviceId: positiveIntOrNull(page.serviceId || page.service_id)
  };

  return {
    pendingAction: pending && ["createAppointment", "cancelAppointment", "saveConclusionDraft"].includes(pending.type)
      ? {
          type: pending.type,
          payload: pending.payload || {},
          summary: normalizeMessage(pending.summary || ""),
          createdAt: pending.createdAt || new Date().toISOString()
        }
      : null,
    page: Object.fromEntries(Object.entries(safePage).filter(([, value]) => value !== null && value !== ""))
  };
}

function positiveIntOrNull(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function jsonResponse(reply, options = {}) {
  return {
    reply: guardAIReply(reply),
    actions: options.actions || [],
    context: options.context || {}
  };
}

async function postChat(req, res) {
  const role = validateRole(req.user?.role);
  const message = normalizeMessage(req.body?.message || "");
  const context = normalizeContext(req.body?.context);

  if (!role) {
    return res.status(403).json(jsonResponse("Недостаточно прав для AI-помощника."));
  }

  try {
    const violation = findSecurityViolation(message, { role });
    if (violation) {
      await logSecurityEvent(req, {
        message,
        response: violation.message,
        reason: violation.type,
        actionType: violation.type
      });
      return res.status(200).json(jsonResponse(violation.message));
    }

    if (role === "patient" && asksForDiagnosis(message)) {
      const reply = "Я не ставлю диагнозы и не заменяю врача. Могу подсказать подходящую услугу, врача или помочь записаться на приём.";
      await logAIRequest(req, {
        message,
        response: reply,
        actionType: "medical_diagnosis_refused"
      });
      return res.json(jsonResponse(reply));
    }

    if (context.pendingAction && isCancellation(message)) {
      const reply = "Хорошо, действие отменено. Я ничего не изменил.";
      await logAIRequest(req, {
        message,
        response: reply,
        actionType: "action_cancelled"
      });
      return res.json(jsonResponse(reply, { context: { pendingAction: null } }));
    }

    if (!context.pendingAction && !isAllowedClinicTopic(message)) {
      await logSecurityEvent(req, {
        message,
        response: REFUSAL_OUT_OF_SCOPE,
        reason: "out_of_scope",
        actionType: "out_of_scope"
      });
      return res.status(200).json(jsonResponse(REFUSAL_OUT_OF_SCOPE));
    }

    if (context.pendingAction && isConfirmation(message)) {
      return handleConfirmedAction(req, res, message, context.pendingAction);
    }

    if (context.pendingAction) {
      return res.json(jsonResponse(
        `Ожидаю подтверждение действия: ${context.pendingAction.summary || "создать запись"}. Напишите "подтверждаю" или "отмена".`,
        { context }
      ));
    }

    if (!statusPayload().available) {
      await logAIRequest(req, {
        message,
        response: statusPayload().message || "Ollama недоступна",
        actionType: "ollama_unavailable",
        status: "error",
        success: false,
        auditDetails: { ollama: statusPayload() }
      });
      return unavailableResponse(res);
    }

    const intent = detectToolIntent(message, role, context);

    if (intent?.name === "appointmentFlow") {
      const payload = await handleAppointmentFlow(req, message, intent);
      await logAIRequest(req, {
        message,
        response: payload.reply,
        actionType: payload.actions?.length ? "appointment_options" : "appointment_flow"
      });
      return res.json(payload);
    }

    if (intent?.name === "createConclusionDraft") {
      const payload = await handleDoctorConclusionDraft(req, message, intent);
      return res.json(payload);
    }

    if (intent?.name && isToolDangerous(intent.name)) {
      const payload = await prepareDangerousAction(req, message, intent);
      await logAIRequest(req, {
        message,
        response: payload.reply,
        actionType: `${intent.name}.confirmation_requested`,
        requestAuditAction: AI_AUDIT_ACTIONS.actionProposed,
        actionPayload: { args: intent.args || {} }
      });
      return res.json(payload);
    }

    if (intent?.name) {
      const toolResult = await executeTool(intent.name, intent.args || {}, { req });
      if (toolResult?.needs_patient_selection) {
        const reply = patientSelectionReply(toolResult.patients);
        await logAIRequest(req, {
          message,
          response: reply,
          actionType: intent.name,
          actionPayload: { patients: compactRows(toolResult.patients || [], 5) }
        });
        return res.json(jsonResponse(reply));
      }

      const reply = await summarizeWithAI({
        role,
        message,
        toolTitle: `Результат ${intent.name}`,
        toolResult
      });
      const actions = actionsForIntent(intent.name);
      await logAIRequest(req, {
        message,
        response: reply,
        actionType: intent.name,
        actionPayload: { toolResult: compactRows(Array.isArray(toolResult) ? toolResult : [toolResult], 5) }
      });
      return res.json(jsonResponse(reply, { actions }));
    }

    if (role === "doctor" && isDoctorDraftRequest(message)) {
      const reply = await createDoctorDraftReply(message);
      await logAIRequest(req, {
        message,
        response: reply,
        actionType: "doctor_draft"
      });
      return res.json(jsonResponse(reply));
    }

    const reply = await generateAIResponse([
      { role: "system", content: buildSystemPrompt(role) },
      { role: "user", content: message }
    ]);
    const safeReply = responseWithMedicalDisclaimer(reply, message);

    await logAIRequest(req, {
      message,
      response: safeReply,
      actionType: "chat"
    });

    return res.json(jsonResponse(safeReply));
  } catch (err) {
    const status = Number(err.status || 500);
    const publicMessage = err.publicMessage || (
      status >= 500
        ? "AI-помощник временно недоступен. Попробуйте позже."
        : err.message || "Не удалось выполнить запрос AI."
    );

    await logAIRequest(req, {
      message,
      response: publicMessage,
      actionType: "error",
      success: false,
      auditDetails: { reason: err.code || err.message }
    });

    return res.status(status >= 500 ? 500 : status).json(jsonResponse(publicMessage));
  }
}

function isDoctorDraftRequest(message) {
  return /заключен|заключён|черновик|рекомендац|жалоб|осмотр|анамнез|эпикриз/iu.test(message);
}

function asksForDiagnosis(message) {
  return /(?:поставь|дай|скажи|определи)\s+(?:мне\s+)?диагноз|диагностируй|какой\s+у\s+меня\s+диагноз/iu.test(message);
}

async function createDoctorDraftReply(message) {
  const fallback = [
    "Черновик для проверки врачом:",
    "",
    "Заключение: состояние пациента описано как стабильное, острых жалоб не указано.",
    "Рекомендации: продолжить наблюдение по профилю обращения, соблюдать ранее согласованный план и обратиться повторно при ухудшении самочувствия.",
    "",
    "Черновик не сохранён в медицинскую карту и требует проверки врача."
  ].join("\n");

  try {
    const reply = await generateAIResponse([
      {
        role: "system",
        content: [
          buildSystemPrompt("doctor"),
          "Сформируй только черновик медицинского заключения для проверки врачом.",
          "Не сохраняй данные и не утверждай диагноз без решения врача."
        ].join("\n")
      },
      { role: "user", content: message }
    ], { timeoutMs: Number(process.env.AI_DRAFT_TIMEOUT_MS || 20000) });

    return [
      guardAIReply(reply),
      "",
      "Черновик не сохранён в медицинскую карту и требует проверки врача."
    ].join("\n");
  } catch {
    return fallback;
  }
}

async function handleDoctorConclusionDraft(req, message, intent) {
  const toolResult = await executeTool("createConclusionDraft", intent.args || {}, { req });

  if (toolResult?.needs_patient_selection) {
    const reply = patientSelectionReply(toolResult.patients, "Для черновика заключения выберите пациента");
    await logAIRequest(req, {
      message,
      response: reply,
      actionType: "createConclusionDraft.patient_selection",
      actionPayload: { patients: compactRows(toolResult.patients || [], 5) }
    });
    return jsonResponse(reply);
  }

  const reply = await createConclusionDraftReply(message, toolResult);
  await logAIRequest(req, {
    message,
    response: reply,
    actionType: "createConclusionDraft",
    actionPayload: { draft_only: true, patient: toolResult?.patient || null }
  });

  return jsonResponse(reply, { actions: draftActions(toolResult, reply) });
}

async function createConclusionDraftReply(message, toolResult) {
  const toolContext = buildToolContext("Контекст пациента для черновика заключения", toolResult);
  const fallback = [
    "Черновик заключения для проверки врачом:",
    "",
    "Основной текст: сформируйте итог по данным осмотра, жалобам и результатам приёма.",
    "Рекомендации: проверьте назначения, сроки контроля и необходимость повторного визита.",
    "",
    "Черновик не сохранён. Решение, диагноз и финальный текст утверждает врач."
  ].join("\n");

  try {
    const reply = await generateAIResponse([
      {
        role: "system",
        content: [
          buildSystemPrompt("doctor", { toolContext }),
          "Сформируй структурированный черновик заключения врача.",
          "Не ставь новый диагноз самостоятельно: используй только данные из backend-контекста.",
          "Не сохраняй документ и не утверждай лечение."
        ].join("\n")
      },
      { role: "user", content: message }
    ], { timeoutMs: Number(process.env.AI_DRAFT_TIMEOUT_MS || 20000) });

    return [
      guardAIReply(reply),
      "",
      "Черновик не сохранён. Врач должен проверить, отредактировать и сохранить документ вручную."
    ].join("\n");
  } catch {
    return fallback;
  }
}

function draftActions(toolResult, reply) {
  const patientId = positiveIntOrNull(toolResult?.patient?.id || toolResult?.patient?.patient_id);
  if (!patientId) {
    return [{
      type: "navigate",
      label: "Открыть документы",
      href: "/doctor-documents.html"
    }];
  }

  const appointment = Array.isArray(toolResult?.appointment)
    ? toolResult.appointment[0]
    : toolResult?.appointment;
  const record = Array.isArray(toolResult?.record)
    ? toolResult.record[0]
    : toolResult?.record;

  return [
    {
      type: "confirm_action",
      dangerous: true,
      label: "Сохранить черновик",
      summary: "Сохранить черновик заключения в документы пациента",
      payload: {
        type: "saveConclusionDraft",
        summary: "Сохранить черновик заключения",
        createdAt: new Date().toISOString(),
        payload: {
          patient_id: patientId,
          appointment_id: positiveIntOrNull(appointment?.id),
          medical_record_id: positiveIntOrNull(record?.id),
          title: "Черновик заключения AI",
          content: reply
        }
      }
    },
    {
      type: "navigate",
      label: "Редактировать",
      href: `/doctor-documents.html?patient_id=${encodeURIComponent(patientId)}`
    },
    {
      type: "message",
      label: "Отменить",
      message: "Отмена"
    }
  ];
}

function actionsForIntent(name) {
  if (name === "getRevenueSummary" || name === "getAdminPayments") {
    return [
      { type: "navigate", label: "Открыть платежи", href: "/payments.html" },
      { type: "navigate", label: "Открыть отчёты", href: "/report.html" }
    ];
  }

  if (name === "getAdminAppointments" || name === "getAdminClinicInsights" || name === "getAdminDashboardSummary") {
    return [
      { type: "navigate", label: "Открыть календарь", href: "/calendar.html" },
      { type: "navigate", label: "Открыть отчёты", href: "/report.html" }
    ];
  }

  if (name === "getPatientAppointments") {
    return [{ type: "navigate", label: "Открыть мои записи", href: "/patient-appointments.html" }];
  }

  if (name === "getPatientPayments") {
    return [{ type: "navigate", label: "Открыть мои платежи", href: "/patient-payments.html" }];
  }

  if (name === "getPatientDocuments") {
    return [{ type: "navigate", label: "Открыть документы", href: "/patient-documents.html" }];
  }

  if (name === "getDoctorSchedule") {
    return [{ type: "navigate", label: "Открыть расписание", href: "/doctor-schedule.html" }];
  }

  if (name === "getDoctorPatients" || name === "getDoctorPatientHistory") {
    return [{ type: "navigate", label: "Открыть пациентов", href: "/doctor-patients.html" }];
  }

  return [];
}

async function prepareDangerousAction(req, message, intent) {
  if (intent.name === "cancelAppointment") {
    const appointmentId = positiveIntOrNull(intent.args?.appointment_id || intent.args?.appointmentId);
    if (!appointmentId) {
      const listTool = req.user.role === "patient"
        ? "getPatientAppointments"
        : req.user.role === "doctor"
          ? "getDoctorSchedule"
          : "getAdminAppointments";
      const rows = await executeTool(listTool, { status: "active", ...defaultRangeForRole(req.user.role) }, { req });
      return jsonResponse(
        [
          "Укажите номер записи, которую нужно отменить. Я ничего не отменяю без подтверждения.",
          formatRowsForChoice(rows, "Активные записи")
        ].filter(Boolean).join("\n\n")
      );
    }

    const summary = `Отменить запись #${appointmentId}`;
    const pendingAction = {
      type: "cancelAppointment",
      summary,
      createdAt: new Date().toISOString(),
      payload: { appointment_id: appointmentId }
    };

    return jsonResponse(
      `${summary}? Это изменит статус записи, обновит связанный платёж и отправит уведомление. Напишите "подтверждаю" или "отмена".`,
      {
        actions: [{
          type: "confirm_action",
          dangerous: true,
          label: "Подтвердить отмену",
          summary,
          payload: pendingAction
        }],
        context: { pendingAction }
      }
    );
  }

  return jsonResponse("Это действие требует подтверждения, но я не смог подготовить безопасный сценарий. Данные не изменены.");
}

function defaultRangeForRole(role) {
  if (role === "admin") return {};
  const now = new Date();
  const end = new Date(now);
  end.setDate(now.getDate() + 30);
  return {
    date_from: isoDate(now),
    date_to: isoDate(end)
  };
}

function patientSelectionReply(patients = [], lead = "Выберите пациента") {
  if (!Array.isArray(patients) || !patients.length) {
    return `${lead}: подходящих пациентов не найдено. Уточните ФИО или ID пациента.`;
  }

  return [
    `${lead}:`,
    ...patients.slice(0, 8).map((patient, index) => (
      `${index + 1}. #${patient.id} ${patient.name || patient.patient_name || "Пациент"}${patient.email ? ` — ${patient.email}` : ""}`
    )),
    "Напишите, например: пациент 12."
  ].join("\n");
}

function formatRowsForChoice(rows, title) {
  if (!Array.isArray(rows) || !rows.length) return "";
  return [
    `${title}:`,
    ...rows.slice(0, 8).map((item, index) => {
      const name = item.service_name || item.name || item.title || `Запись #${item.id}`;
      const date = item.date && item.time ? `${formatHumanDate(item.date)} в ${item.time}` : "";
      const doctor = item.doctor_name ? `, ${item.doctor_name}` : "";
      return `${index + 1}. #${item.id} ${name}${date ? ` — ${date}` : ""}${doctor}`;
    })
  ].join("\n");
}

async function summarizeWithAI({ role, message, toolTitle, toolResult }) {
  const toolContext = buildToolContext(toolTitle, toolResult);
  try {
    const reply = await generateAIResponse([
      { role: "system", content: buildSystemPrompt(role, { toolContext }) },
      {
        role: "user",
        content: [
          "Ответь пользователю на основе контекста backend API.",
          "Не выдумывай недостающие данные.",
          `Сообщение пользователя: ${message}`
        ].join("\n")
      }
    ], { timeoutMs: Number(process.env.AI_SUMMARY_TIMEOUT_MS || 20000) });

    return responseWithMedicalDisclaimer(reply, message);
  } catch {
    return responseWithMedicalDisclaimer(fallbackToolSummary(toolResult), message);
  }
}

function fallbackToolSummary(toolResult) {
  if (Array.isArray(toolResult)) {
    if (!toolResult.length) return "По вашему запросу ничего не найдено.";

    const lines = toolResult.slice(0, 5).map((item, index) => {
      if (!item || typeof item !== "object") return `${index + 1}. ${String(item)}`;
      const name = item.name || item.service_name || item.doctor_name || item.patient_name || item.title || `Запись ${item.id || index + 1}`;
      const details = [
        item.category,
        item.specialization,
        item.date && item.time ? `${formatHumanDate(item.date)} в ${item.time}` : null,
        item.price ? `${Number(item.price).toLocaleString("ru-RU")} ${item.currency || "RUB"}` : null,
        item.amount ? `${Number(item.amount).toLocaleString("ru-RU")} ${item.currency || "RUB"}` : null,
        item.status ? `статус: ${item.status}` : null
      ].filter(Boolean);
      return `${index + 1}. ${name}${details.length ? ` — ${details.join(", ")}` : ""}`;
    });

    return ["Нашёл данные по вашему запросу:", ...lines].join("\n");
  }

  if (toolResult && typeof toolResult === "object") {
    if (toolResult.needs_patient_selection) {
      return patientSelectionReply(toolResult.patients);
    }

    if (toolResult.stats || toolResult.payments_summary) {
      const stats = toolResult.stats || {};
      const payments = toolResult.payments_summary || {};
      return [
        `Период: ${toolResult.period?.date_from || "—"} — ${toolResult.period?.date_to || "—"}.`,
        `Записей сегодня: ${stats.todayAppointments ?? stats.appointmentsToday ?? 0}.`,
        `Пациентов: ${stats.patientsTotal ?? stats.patients ?? 0}. Врачей: ${stats.doctorsTotal ?? stats.doctors ?? 0}.`,
        `Выручка: ${Number(stats.revenueTotal || stats.revenue || payments.paid_amount || 0).toLocaleString("ru-RU")} RUB.`,
        `Неоплаченных платежей: ${payments.pending_count ?? stats.unpaidPayments ?? 0}.`,
        `Отменённых записей в выборке: ${Array.isArray(toolResult.cancelled_appointments) ? toolResult.cancelled_appointments.length : 0}.`
      ].join("\n");
    }

    if ("paid_amount" in toolResult || "revenue" in toolResult || "totalRevenue" in toolResult) {
      const amount = Number(toolResult.paid_amount || toolResult.revenue || toolResult.totalRevenue || 0);
      const count = toolResult.paid_count || toolResult.count || toolResult.total || 0;
      return `Выручка за выбранный период: ${amount.toLocaleString("ru-RU")} RUB. Оплаченных платежей: ${count}.`;
    }

    const entries = Object.entries(toolResult)
      .filter(([, value]) => value !== null && value !== undefined && typeof value !== "object")
      .slice(0, 6)
      .map(([key, value]) => `${key}: ${value}`);
    return entries.length ? entries.join("\n") : "Данные получены через backend API.";
  }

  return "Данные получены через backend API.";
}

async function handleConfirmedAction(req, res, message, pendingAction) {
  if (!["createAppointment", "cancelAppointment", "saveConclusionDraft"].includes(pendingAction.type)) {
    return res.status(400).json(jsonResponse("Неизвестное действие AI. Я ничего не изменил."));
  }

  const toolName = pendingAction.type;
  let result;
  try {
    await logAIAction(req, {
      actionType: toolName,
      auditAction: AI_AUDIT_ACTIONS.actionConfirmed,
      actionPayload: {
        summary: pendingAction.summary,
        payload: pendingAction.payload
      }
    });
    result = await executeTool(toolName, pendingAction.payload, { req });
  } catch (err) {
    if (toolName === "createAppointment" && /занят|слот|время|график|работает|перерыв/iu.test(err.publicMessage || err.message || "")) {
      const reply = await slotConflictReply(req, pendingAction.payload, err.publicMessage || err.message);
      await logAIRequest(req, {
        message,
        response: reply,
        actionType: "createAppointment.slot_conflict",
        success: false,
        actionPayload: { pending: pendingAction.payload }
      });
      return res.status(409).json(jsonResponse(reply, { context: { pendingAction: null } }));
    }
    throw err;
  }

  const reply = toolName === "createAppointment"
    ? appointmentCreatedReply(result)
    : toolName === "cancelAppointment"
      ? appointmentCancelledReply(result)
      : conclusionDraftSavedReply(result);

  await logAIRequest(req, {
    message,
    response: reply,
    actionType: toolName,
    actionPayload: { appointment: result }
  });

  return res.json(jsonResponse(reply, { context: { pendingAction: null } }));
}

function conclusionDraftSavedReply(result) {
  return [
    "Черновик заключения сохранён.",
    result?.id ? `Документ #${result.id}.` : "",
    "Он остаётся черновиком: врач должен проверить текст перед выдачей."
  ].filter(Boolean).join(" ");
}

async function slotConflictReply(req, payload, reason) {
  try {
    const slots = await executeTool("getAvailableSlots", {
      doctorId: payload.doctor_id || payload.doctorId,
      serviceId: payload.service_id || payload.serviceId,
      date: payload.date
    }, { req });
    const available = Array.isArray(slots) ? slots.slice(0, 6) : [];
    if (available.length) {
      return [
        `Не удалось создать запись: ${reason}`,
        "На эту дату ещё есть свободное время:",
        available.join(", "),
        "Выберите другой слот, и я снова попрошу подтверждение."
      ].join("\n");
    }
  } catch {
    // The original booking error is more useful than a secondary slot lookup failure.
  }

  return `Не удалось создать запись: ${reason}. Попробуйте другую дату или врача.`;
}

function appointmentCreatedReply(result) {
  const price = Number(result?.service_price || result?.price || 0);
  const currency = result?.service_currency || result?.currency || "RUB";
  const money = currency === "RUB"
    ? `${price.toLocaleString("ru-RU")} ₽`
    : `${price.toLocaleString("ru-RU")} ${currency}`;
  const paymentLine = price > 0
    ? `Создан платёж на сумму ${money}.`
    : "Связанный платёж создан, если услуга платная.";

  return [
    "Запись создана.",
    result?.service_name ? `Услуга: ${result.service_name}.` : "",
    result?.doctor_name ? `Врач: ${result.doctor_name}.` : "",
    result?.date && result?.time ? `Дата и время: ${formatHumanDate(result.date)} в ${result.time}.` : "",
    paymentLine,
    "Уведомление отправлено."
  ].filter(Boolean).join(" ");
}

function appointmentCancelledReply(result) {
  return [
    "Запись отменена.",
    result?.service_name ? `Услуга: ${result.service_name}.` : "",
    result?.doctor_name ? `Врач: ${result.doctor_name}.` : "",
    result?.date && result?.time ? `Дата и время: ${formatHumanDate(result.date)} в ${result.time}.` : "",
    "Связанные ожидающие платежи обновлены. Уведомление отправлено."
  ].filter(Boolean).join(" ");
}

async function handleAppointmentFlow(req, message, intent) {
  const serviceQuery = intent.query || extractFallbackQuery(message);
  const services = await executeTool("searchServices", { query: serviceQuery }, { req });

  if (!Array.isArray(services) || !services.length) {
    return jsonResponse("Не нашёл подходящую услугу. Уточните название услуги или процедуру.");
  }

  const service = chooseService(services, message);
  const doctors = await executeTool("getServiceDoctors", { serviceId: service.id }, { req });

  if (!Array.isArray(doctors) || !doctors.length) {
    return jsonResponse(`Для услуги "${service.name}" сейчас нет доступных врачей. Можно выбрать другую услугу или дату позже.`);
  }

  const dates = parseDateCandidates(message);
  if (!dates.length) {
    return jsonResponse([
      `Нашёл услугу "${service.name}".`,
      `Доступные врачи: ${doctors.slice(0, 5).map((doctor) => doctor.name).join(", ")}.`,
      "Напишите желаемую дату, например: завтра, 15.05 или на следующую неделю."
    ].join(" "));
  }

  const requestedTime = parseTime(message);
  const selectedDoctor = matchDoctor(doctors, message);
  const doctorPool = selectedDoctor ? [selectedDoctor] : doctors.slice(0, 3);
  const proposals = [];

  for (const doctor of doctorPool) {
    for (const date of dates.slice(0, 7)) {
      const slots = await executeTool("getAvailableSlots", {
        doctorId: doctor.id,
        serviceId: service.id,
        date
      }, { req });

      const candidateSlots = requestedTime
        ? slots.filter((slot) => slot === requestedTime)
        : slots.slice(0, 3);

      for (const time of candidateSlots) {
        proposals.push({
          service,
          doctor,
          date,
          time
        });
      }

      if (proposals.length >= 5) break;
    }
    if (proposals.length >= 5) break;
  }

  if (!proposals.length) {
    return jsonResponse([
      `Для услуги "${service.name}" на выбранную дату свободных слотов не нашлось.`,
      "Попробуйте другую дату или другого врача."
    ].join(" "));
  }

  const actions = proposals.map((proposal) => {
    const summary = [
      proposal.service.name,
      proposal.doctor.name,
      formatHumanDate(proposal.date),
      proposal.time
    ].join(" · ");

    return {
      type: "confirm_appointment",
      dangerous: true,
      label: `${formatHumanDate(proposal.date)} ${proposal.time}`,
      summary,
      payload: {
        type: "createAppointment",
        summary,
        createdAt: new Date().toISOString(),
        payload: {
          service_id: proposal.service.id,
          doctor_id: proposal.doctor.id,
          date: proposal.date,
          time: proposal.time,
          comment: "Создано через AI-помощника"
        },
        display: {
          service: proposal.service.name,
          doctor: proposal.doctor.name,
          date: proposal.date,
          time: proposal.time,
          price: proposal.service.price || proposal.service.service_price || null,
          currency: proposal.service.currency || "RUB",
          duration: proposal.service.duration || proposal.service.duration_minutes || null
        }
      }
    };
  });

  const lines = proposals.map((proposal, index) => (
    `${index + 1}. ${formatHumanDate(proposal.date)} в ${proposal.time}, ${proposal.doctor.name}`
  ));

  await logAIAction(req, {
    actionType: "createAppointment",
    auditAction: AI_AUDIT_ACTIONS.actionProposed,
    actionPayload: {
      service_id: service.id,
      proposals: proposals.map((proposal) => ({
        doctor_id: proposal.doctor.id,
        date: proposal.date,
        time: proposal.time
      }))
    }
  });

  return jsonResponse([
    `Могу предложить запись на "${service.name}".`,
    ...lines,
    "Выберите вариант и подтвердите создание записи."
  ].join("\n"), { actions });
}

function extractFallbackQuery(message) {
  return normalizeMessage(message)
    .replace(/запиши(те)?|записаться|при[её]м|слот|свободн|меня|на|к|врач[ау]?/giu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function chooseService(services, message) {
  const text = normalizeForMatch(message);
  const scored = services.map((service) => {
    const name = normalizeForMatch(`${service.name || ""} ${service.category || ""}`);
    const score = name.split(" ").filter((part) => part.length > 2 && text.includes(part)).length;
    return { service, score };
  });
  scored.sort((left, right) => right.score - left.score);
  return scored[0]?.service || services[0];
}

function matchDoctor(doctors, message) {
  const text = normalizeForMatch(message);
  return doctors.find((doctor) => {
    const name = normalizeForMatch(doctor.name || "");
    if (!name) return false;
    return name.split(" ").some((part) => part.length > 2 && text.includes(part));
  }) || null;
}

function normalizeForMatch(value) {
  return normalizeMessage(value)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]+/giu, " ")
    .trim();
}

function parseTime(message) {
  const text = normalizeMessage(message);
  const exact = text.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/u);
  if (exact) return `${exact[1].padStart(2, "0")}:${exact[2]}`;

  const hour = text.match(/\bв\s+([01]?\d|2[0-3])\b/u);
  return hour ? `${hour[1].padStart(2, "0")}:00` : null;
}

function parseDateCandidates(message) {
  const text = normalizeMessage(message).toLowerCase();
  const dates = new Set();
  const now = new Date();

  const iso = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/u);
  if (iso) dates.add(iso[1]);

  const dotted = text.match(/\b([0-3]?\d)[./-]([01]?\d)(?:[./-](20\d{2}))?\b/u);
  if (dotted) {
    const year = Number(dotted[3] || now.getFullYear());
    const date = dateFromParts(year, Number(dotted[2]), Number(dotted[1]));
    if (date) dates.add(date);
  }

  const monthDate = parseRussianMonthDate(text, now);
  if (monthDate) dates.add(monthDate);

  if (/сегодня/u.test(text)) dates.add(isoDate(now));
  if (/послезавтра/u.test(text)) {
    const date = new Date(now);
    date.setDate(now.getDate() + 2);
    dates.add(isoDate(date));
  } else if (/завтра/u.test(text)) {
    const date = new Date(now);
    date.setDate(now.getDate() + 1);
    dates.add(isoDate(date));
  }
  if (/следующ(ую|ей)\s+недел/u.test(text)) {
    nextWeekDates(now).forEach((date) => dates.add(date));
  }

  return Array.from(dates).filter(Boolean);
}

const MONTHS = {
  января: 1,
  феврал: 2,
  февраля: 2,
  марта: 3,
  апреля: 4,
  мая: 5,
  июня: 6,
  июля: 7,
  августа: 8,
  сентября: 9,
  октября: 10,
  ноября: 11,
  декабря: 12
};

function parseRussianMonthDate(text, now) {
  const match = text.match(/\b([0-3]?\d)\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)\b/u);
  if (!match) return null;

  let year = now.getFullYear();
  const month = MONTHS[match[2]];
  let date = dateFromParts(year, month, Number(match[1]));
  if (date && date < isoDate(now)) {
    year += 1;
    date = dateFromParts(year, month, Number(match[1]));
  }
  return date;
}

function nextWeekDates(now) {
  const day = now.getDay() || 7;
  const monday = new Date(now);
  monday.setDate(now.getDate() + (8 - day));

  return Array.from({ length: 5 }, (_, index) => {
    const date = new Date(monday);
    date.setDate(monday.getDate() + index);
    return isoDate(date);
  });
}

function dateFromParts(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function isoDate(date) {
  const copy = new Date(date);
  copy.setMinutes(copy.getMinutes() - copy.getTimezoneOffset());
  return copy.toISOString().slice(0, 10);
}

function formatHumanDate(value) {
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "long"
  });
}

module.exports = {
  getStatus,
  postChat
};
