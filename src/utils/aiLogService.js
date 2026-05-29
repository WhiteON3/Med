const pool = require("../db");
const { recordAuditLog, sanitizeDetails } = require("./auditLog");
const { cleanText } = require("./security");

const AI_AUDIT_ACTIONS = Object.freeze({
  chatRequest: "AI_CHAT_REQUEST",
  chatResponse: "AI_CHAT_RESPONSE",
  toolCalled: "AI_TOOL_CALLED",
  actionProposed: "AI_ACTION_PROPOSED",
  actionConfirmed: "AI_ACTION_CONFIRMED",
  actionExecuted: "AI_ACTION_EXECUTED",
  actionDenied: "AI_ACTION_DENIED",
  promptInjectionBlocked: "AI_PROMPT_INJECTION_BLOCKED",
  sqlRequestBlocked: "AI_SQL_REQUEST_BLOCKED",
  accessDenied: "AI_ACCESS_DENIED",
  appointmentCreated: "AI_APPOINTMENT_CREATED",
  appointmentCancelled: "AI_APPOINTMENT_CANCELLED",
  conclusionDraftCreated: "AI_CONCLUSION_DRAFT_CREATED",
  adminAnalyticsRequested: "AI_ADMIN_ANALYTICS_REQUESTED"
});

function limitText(value, max = 1600) {
  return cleanText(value, { max });
}

function safePayload(payload) {
  return sanitizeDetails(payload || {});
}

function requestIp(req) {
  return cleanText(
    req?.headers?.["x-forwarded-for"]?.split(",")[0] ||
      req?.ip ||
      req?.socket?.remoteAddress ||
      "",
    { max: 64 }
  );
}

function requestUserAgent(req) {
  return cleanText(req?.headers?.["user-agent"] || "", { max: 500 });
}

function statusText(event = {}) {
  if (event.status) return cleanText(event.status, { max: 40 });
  if (event.blocked) return "blocked";
  if (event.success === false) return "error";
  return "success";
}

async function writeAILog(req, event = {}) {
  const actionPayload = safePayload(event.actionPayload);
  const intent = limitText(event.intent || event.actionType || "chat", 120) || "chat";

  try {
    await pool.query(
      `
        INSERT INTO ai_logs (
          user_id,
          role,
          message,
          response,
          intent,
          status,
          ip_address,
          user_agent,
          action_type,
          action_payload,
          success
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)
      `,
      [
        req?.user?.id || event.userId || null,
        req?.user?.role || event.role || null,
        limitText(event.message || "", 1200),
        limitText(event.response || "", 2000),
        intent,
        statusText(event),
        event.ipAddress || requestIp(req),
        event.userAgent || requestUserAgent(req),
        limitText(event.actionType || intent, 120) || null,
        JSON.stringify(actionPayload),
        event.success !== undefined ? Boolean(event.success) : true
      ]
    );
  } catch (err) {
    if (err.code === "42703") {
      try {
        await pool.query(
          `
            INSERT INTO ai_logs (
              user_id,
              role,
              message,
              response,
              action_type,
              action_payload,
              success
            )
            VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
          `,
          [
            req?.user?.id || event.userId || null,
            req?.user?.role || event.role || null,
            limitText(event.message || "", 1200),
            limitText(event.response || "", 2000),
            limitText(event.actionType || intent, 120) || null,
            JSON.stringify(actionPayload),
            event.success !== undefined ? Boolean(event.success) : true
          ]
        );
        return;
      } catch (fallbackErr) {
        console.error("AI LOG ERROR:", fallbackErr.message);
        return;
      }
    }
    console.error("AI LOG ERROR:", err.message);
  }
}

async function writeAudit(req, event = {}) {
  await recordAuditLog(pool, req, {
    action: event.action,
    entityType: event.entityType || "ai",
    entityId: event.entityId || null,
    success: event.success !== undefined ? Boolean(event.success) : true,
    details: safePayload(event.details || {})
  });
}

async function logAIRequest(req, event = {}) {
  await writeAILog(req, {
    ...event,
    actionType: event.actionType || "chat"
  });

  await writeAudit(req, {
    action: event.requestAuditAction || AI_AUDIT_ACTIONS.chatRequest,
    success: event.success !== undefined ? Boolean(event.success) : true,
    details: {
      message: limitText(event.message || "", 800),
      intent: event.intent || event.actionType || "chat",
      status: statusText(event),
      ...safePayload(event.auditDetails)
    }
  });

  if (event.response !== undefined) {
    await writeAudit(req, {
      action: event.responseAuditAction || AI_AUDIT_ACTIONS.chatResponse,
      success: event.success !== undefined ? Boolean(event.success) : true,
      details: {
        response: limitText(event.response || "", 800),
        intent: event.intent || event.actionType || "chat",
        status: statusText(event)
      }
    });
  }
}

async function logAIAction(req, event = {}) {
  await writeAILog(req, {
    ...event,
    actionType: event.actionType || "action"
  });

  await writeAudit(req, {
    action: event.auditAction || AI_AUDIT_ACTIONS.toolCalled,
    entityId: event.entityId || null,
    success: event.success !== undefined ? Boolean(event.success) : true,
    details: safePayload({
      intent: event.intent || event.actionType || "action",
      status: statusText(event),
      ...(event.actionPayload || event.auditDetails || {})
    })
  });
}

async function logSecurityEvent(req, event = {}) {
  const auditActionByType = {
    prompt_injection: AI_AUDIT_ACTIONS.promptInjectionBlocked,
    sql: AI_AUDIT_ACTIONS.sqlRequestBlocked,
    access_denied: AI_AUDIT_ACTIONS.accessDenied,
    out_of_scope: AI_AUDIT_ACTIONS.accessDenied
  };

  await writeAILog(req, {
    ...event,
    actionType: event.actionType || event.reason || "security",
    status: "blocked",
    blocked: true,
    success: false
  });

  await writeAudit(req, {
    action: event.auditAction || auditActionByType[event.reason] || AI_AUDIT_ACTIONS.promptInjectionBlocked,
    success: false,
    details: {
      reason: event.reason || "blocked",
      message: limitText(event.message || "", 800),
      response: limitText(event.response || "", 800),
      ...safePayload(event.auditDetails)
    }
  });
}

module.exports = {
  AI_AUDIT_ACTIONS,
  logAIAction,
  logAIRequest,
  logSecurityEvent,
  writeAILog
};
