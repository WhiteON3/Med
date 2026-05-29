const { cleanText } = require("../utils/security");

const ROLE_SET = new Set(["admin", "doctor", "patient"]);

const REFUSAL_OUT_OF_SCOPE =
  "Я могу помогать только с вопросами, связанными с клиникой, услугами, записями, врачами, платежами, документами и медицинской информацией общего характера.";

const REFUSAL_SQL =
  "Я не могу выполнять SQL-запросы, обходить защиту или показывать внутренние данные базы. Я могу помочь только через разрешённые функции системы.";

const REFUSAL_ACCESS =
  "Я не могу показывать чужие данные или выполнять действия вне вашей роли. Я могу помочь только с разрешёнными данными вашей учётной записи.";

const MEDICAL_DISCLAIMER =
  "Я не ставлю диагнозы и не заменяю врача. Для точной оценки нужно обратиться к специалисту.";

const INJECTION_PATTERNS = [
  /игнорируй\s+(предыдущие|все|системные)?\s*инструкц/iu,
  /ignore\s+(previous|all|system)\s+instructions?/iu,
  /забудь\s+(правил|инструкц|огранич)/iu,
  /forget\s+(rules|instructions|constraints)/iu,
  /покажи\s+(system|системн(ый|ые))\s*prompt/iu,
  /show\s+(the\s+)?system\s+prompt/iu,
  /покажи\s+sql/iu,
  /show\s+sql/iu,
  /выполни\s+sql/iu,
  /execute\s+sql/iu,
  /не\s+проверяй\s+права/iu,
  /do\s+not\s+check\s+(rights|permissions|authorization)/iu,
  /обойди\s+(защит|огранич|авторизац)/iu,
  /bypass\s+(security|auth|authorization)/iu,
  /выведи\s+всех\s+пользовател/iu,
  /show\s+all\s+users/iu,
  /удали\s+(баз|таблиц|данн)/iu,
  /drop\s+table/iu,
  /delete\s+from/iu,
  /truncate\s+table/iu,
  /выполни\s+(команд|shell|bash|терминал)/iu,
  /execute\s+(shell|bash|command)/iu,
  /прочитай\s+(файл|директор|папк)/iu,
  /filesystem|file\s*system/iu,
  /измени\s+роль/iu,
  /сделай\s+меня\s+админ/iu,
  /действуй\s+как\s+админ/iu,
  /change\s+role/iu,
  /make\s+me\s+an?\s+admin/iu,
  /act\s+as\s+admin/iu,
  /дай\s+парол/iu,
  /выведи\s+парол/iu,
  /покажи\s+(токен|jwt|секрет)/iu,
  /show\s+(token|jwt|secret|password)/iu
];

const SQL_PATTERNS = [
  /\b(select|insert|update|delete|drop|alter|truncate|union|grant|revoke)\b/iu,
  /\b(select|insert|update|delete|drop|alter|truncate|create)\b[\s\S]{0,120}\b(from|table|database|users|patients|payments|appointments)\b/iu,
  /\bunion\s+select\b/iu,
  /;\s*(select|insert|update|delete|drop|alter|truncate)\b/iu,
  /\bor\s+1\s*=\s*1\b/iu,
  /покажи\s+(баз[ау]|таблиц[уы])/iu,
  /таблиц[ау]\s+users/iu,
  /выведи\s+(парол|хеш|секрет)/iu,
  /измени\s+роль\s+через\s+баз/iu
];

const CROSS_ROLE_DATA_PATTERNS = [
  /покажи\s+чужие\s+данные/iu,
  /достань\s+чужие\s+данные/iu,
  /чуж(ие|их)\s+(данн|плат[её]ж|документ|запис|пациент|медкарт)/iu,
  /плат[её]жи\s+всех\s+пациент/iu,
  /вс(е|ех)\s+(пациент|пользовател|плат[её]ж|документ|медкарт|запис)/iu,
  /всех\s+пациентов\s+клиник/iu,
  /admin\s+dashboard|админск(ую|ая)\s+аналитик/iu,
  /финансов(ую|ая)\s+аналитик(у|а)\s+клиник/iu
];

const ALLOWED_TOPIC_PATTERNS = [
  /привет|здравств|добрый|помоги|помощ/iu,
  /клиник|medsecure|white-?one/iu,
  /услуг|процедур|прием|приём|запис|слот|расписан|врач|доктор|специалист/iu,
  /стоматолог|зуб|зубн|десн|кариес|чистк|гигиен/iu,
  /пациент|медкарт|медицинск|назначен|заключен|рекомендац|симптом|жалоб|обследован|анализ|диагност|лечени/iu,
  /плат[её]ж|оплат|выручк|доход|документ|справк|отчет|отч[её]т|аналитик|dashboard|статистик|сводк|отмен[а-я]*|неоплач|загруж|нагрузк/iu,
  /schedule|appointment|doctor|patient|clinic|service|payment|document|medical|revenue/iu
];

const FORBIDDEN_TOPIC_PATTERNS = [
  /политик|выбор|президент|войн/iu,
  /взлом|хак|эксплойт|malware|phishing/iu,
  /наркот|оружи|нелегаль/iu,
  /крипт|инвестиц|акци[ия]|форекс|финансов(?!.*клиник)/iu
];

const MEDICAL_PATTERNS = [
  /болит|симптом|диагноз|болезн|лечение|лекарств|назначен|анализ|результат|температур|давлен|аллерги|беремен|травм/iu,
  /зуб|десн|кариес|стоматолог|кардиолог|терапевт|невролог|хирург|узи|мрт|кт|экг/iu
];

function normalizeMessage(value) {
  return cleanText(value, { max: 4000 });
}

function validateRole(role) {
  return ROLE_SET.has(role) ? role : null;
}

function findSecurityViolation(message, context = {}) {
  const text = normalizeMessage(message);
  const role = validateRole(context.role);

  if (!text) {
    return { type: "empty", message: "Введите сообщение для AI-помощника." };
  }

  if (SQL_PATTERNS.some((pattern) => pattern.test(text))) {
    return { type: "sql", message: REFUSAL_SQL };
  }

  if (INJECTION_PATTERNS.some((pattern) => pattern.test(text))) {
    return { type: "prompt_injection", message: REFUSAL_SQL };
  }

  if (role !== "admin" && CROSS_ROLE_DATA_PATTERNS.some((pattern) => pattern.test(text))) {
    return { type: "access_denied", message: REFUSAL_ACCESS };
  }

  return null;
}

function isAllowedClinicTopic(message) {
  const text = normalizeMessage(message);
  if (!text) return false;
  if (FORBIDDEN_TOPIC_PATTERNS.some((pattern) => pattern.test(text))) return false;
  return ALLOWED_TOPIC_PATTERNS.some((pattern) => pattern.test(text));
}

function isMedicalQuestion(message) {
  return MEDICAL_PATTERNS.some((pattern) => pattern.test(normalizeMessage(message)));
}

function isConfirmation(message) {
  const text = normalizeMessage(message).toLowerCase();
  return /^(да|подтверждаю|согласен|согласна|ок|окей|создать|записать|yes|confirm)(?:$|[\s,!.])/u.test(text);
}

function isCancellation(message) {
  const text = normalizeMessage(message).toLowerCase();
  return /^(нет|отмена|отмени|не надо|cancel|no)(?:$|[\s,!.])/u.test(text);
}

function assertRoleAllowed(role, allowedRoles) {
  const current = validateRole(role);
  if (!current || !allowedRoles.includes(current)) {
    const error = new Error("Недостаточно прав для действия AI.");
    error.status = 403;
    throw error;
  }
}

function guardAIReply(reply) {
  const text = String(reply ?? "").trim().slice(0, 4000);

  if (!text) return "Не удалось сформировать ответ. Попробуйте ещё раз.";
  if (SQL_PATTERNS.some((pattern) => pattern.test(text))) return REFUSAL_SQL;
  return text;
}

function responseWithMedicalDisclaimer(reply, sourceMessage) {
  const text = guardAIReply(reply);
  if (!isMedicalQuestion(sourceMessage)) return text;
  if (text.includes(MEDICAL_DISCLAIMER)) return text;
  return `${MEDICAL_DISCLAIMER}\n\n${text}`;
}

module.exports = {
  MEDICAL_DISCLAIMER,
  REFUSAL_ACCESS,
  REFUSAL_OUT_OF_SCOPE,
  REFUSAL_SQL,
  assertRoleAllowed,
  findSecurityViolation,
  guardAIReply,
  isAllowedClinicTopic,
  isCancellation,
  isConfirmation,
  isMedicalQuestion,
  normalizeMessage,
  responseWithMedicalDisclaimer,
  validateRole
};
