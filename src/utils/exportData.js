const fs = require("fs");
const path = require("path");
const XLSX = require("xlsx");
const pool = require("../db");
const { decryptRows } = require("./encryption");

const EXPORT_DIR = path.join(__dirname, "../../exports");
const EXPORT_FILE = path.join(EXPORT_DIR, "WHITEONE.xlsx");
const SENSITIVE_COLUMN_RE = /(password|password_hash|token|secret)/i;

const SHEET_NAMES = {
  users: "Пользователи",
  patients: "Пациенты",
  doctors: "Врачи",
  appointments: "Записи",
  payments: "Платежи",
  services: "Услуги",
  notifications: "Уведомления",
  medical_records: "Медкарты",
  medical_documents: "Документы",
  audit_logs: "Аудит",
  ai_logs: "AIЛоги",
  clinic_settings: "Настройки",
  appointment_history: "ИсторияЗаписей",
  doctor_absences: "ОтсутствияВрачей",
  doctor_breaks: "ПерерывыВрачей",
  doctor_schedule_exceptions: "ИсклРасписания",
  doctor_services: "УслугиВрачей",
  doctor_working_hours: "ЧасыВрачей",
  medical_files: "МедФайлы",
  payment_history: "ИсторияПлатежей",
  user_sessions: "СессииПользователей"
};

const ENCRYPTED_FIELDS = {
  patients: ["diagnosis", "notes"],
  medical_records: ["complaints", "diagnosis", "prescriptions", "recommendations", "notes"],
  medical_documents: ["content", "diagnosis", "recommendations"]
};

const COLUMN_LABELS = {
  id: "ID",
  user_id: "ID пользователя",
  patient_id: "ID пациента",
  doctor_id: "ID врача",
  service_id: "ID услуги",
  appointment_id: "ID записи",
  payment_id: "ID платежа",
  medical_record_id: "ID медкарты",
  uploaded_by_user_id: "Кем загружено",
  changed_by_user_id: "Кем изменено",
  created_by_user_id: "Кем создано",
  created_by: "Кем создано",
  name: "Полное имя",
  first_name: "Имя",
  last_name: "Фамилия",
  email: "Email",
  phone: "Телефон",
  role: "Роль",
  failed_login_attempts: "Неудачные попытки входа",
  locked_until: "Блокировка до",
  last_failed_login_at: "Последняя ошибка входа",
  date_of_birth: "Дата рождения",
  consent_to_personal_data: "Согласие на ПД",
  consent_date: "Дата согласия",
  consent_ip: "IP согласия",
  consent_user_agent: "User-Agent согласия",
  password_status: "Статус пароля",
  created_at: "Создано",
  updated_at: "Обновлено",
  status: "Статус",
  visits: "Визиты",
  age: "Возраст",
  diagnosis: "Диагноз",
  notes: "Заметки",
  specialization: "Специализация",
  experience: "Опыт",
  salary: "Зарплата",
  is_active: "Активен",
  availability_status: "Статус доступности",
  inactive_until: "Неактивен до",
  inactive_reason: "Причина неактивности",
  description: "Описание",
  category: "Категория",
  requirements: "Требования",
  preparation: "Подготовка",
  suitable_for: "Подходит для",
  process: "Процесс",
  process_description: "Описание процесса",
  price: "Цена",
  currency: "Валюта",
  duration: "Длительность",
  date: "Дата",
  time: "Время",
  comment: "Комментарий",
  old_status: "Старый статус",
  new_status: "Новый статус",
  changed_at: "Дата изменения",
  complaints: "Жалобы",
  prescriptions: "Назначения",
  recommendations: "Рекомендации",
  file_name: "Имя файла",
  file_url: "URL файла",
  file_type: "Тип файла",
  file_size: "Размер файла",
  storage_name: "Имя в хранилище",
  document_type: "Тип документа",
  title: "Заголовок",
  content: "Содержимое",
  pdf_url: "PDF URL",
  amount: "Сумма",
  method: "Метод",
  payment_method: "Метод оплаты",
  paid_at: "Оплачено",
  payment_date: "Дата платежа",
  message: "Сообщение",
  type: "Тип",
  is_read: "Прочитано",
  entity_type: "Тип объекта",
  entity_id: "ID объекта",
  action: "Действие",
  action_type: "Тип действия",
  action_payload: "Данные действия",
  details: "Детали",
  success: "Успешно",
  ip_address: "IP адрес",
  user_agent: "User-Agent",
  response: "Ответ",
  intent: "Намерение",
  clinic_name: "Название клиники",
  clinic_subtitle: "Подзаголовок клиники",
  clinic_description: "Описание клиники",
  clinic_phone: "Телефон клиники",
  clinic_email: "Email клиники",
  clinic_address: "Адрес клиники",
  clinic_site: "Сайт клиники",
  theme: "Тема",
  accent: "Акцент",
  workday_start: "Начало дня",
  workday_end: "Конец дня",
  working_days: "Рабочие дни",
  notifications_enabled: "Уведомления включены",
  email_notifications: "Email-уведомления",
  sms_notifications: "SMS-уведомления",
  appointment_reminders: "Напоминания о записях",
  patient_self_booking: "Самозапись пациента",
  patient_can_cancel: "Пациент может отменять",
  doctor_can_complete: "Врач может завершать",
  strict_role_check: "Строгая проверка ролей",
  day_of_week: "День недели",
  start_time: "Начало",
  end_time: "Конец",
  is_working: "Рабочий день",
  reason: "Причина",
  start_date: "Дата начала",
  end_date: "Дата окончания",
  expires_at: "Истекает",
  revoked_at: "Отозвано"
};

function quoteIdent(value) {
  return `"${String(value).replace(/"/g, "\"\"")}"`;
}

function tableSheetName(tableName, usedNames) {
  const preferred = SHEET_NAMES[tableName] || tableName
    .split("_")
    .map((part) => part ? part[0].toUpperCase() + part.slice(1) : "")
    .join("")
    .slice(0, 31);

  let name = preferred.slice(0, 31) || "Sheet";
  let index = 2;

  while (usedNames.has(name)) {
    const suffix = String(index++);
    name = `${preferred.slice(0, 31 - suffix.length)}${suffix}`;
  }

  usedNames.add(name);
  return name;
}

function serializeCell(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (Buffer.isBuffer(value)) return `[binary ${value.length} bytes]`;
  if (typeof value === "object") return JSON.stringify(value);
  return value;
}

function localizeColumn(columnName) {
  if (COLUMN_LABELS[columnName]) return COLUMN_LABELS[columnName];

  return String(columnName)
    .split("_")
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeRows(rows) {
  return rows.map((row) => Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, serializeCell(value)])
  ));
}

function localizeRows(rows) {
  return rows.map((row) => Object.fromEntries(
    Object.entries(row).map(([key, value]) => [localizeColumn(key), value])
  ));
}

async function listPublicTables(client) {
  const result = await client.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
    ORDER BY
      CASE table_name
        WHEN 'users' THEN 1
        WHEN 'patients' THEN 2
        WHEN 'doctors' THEN 3
        WHEN 'appointments' THEN 4
        WHEN 'payments' THEN 5
        WHEN 'services' THEN 6
        WHEN 'notifications' THEN 7
        WHEN 'medical_records' THEN 8
        WHEN 'medical_documents' THEN 9
        WHEN 'audit_logs' THEN 10
        WHEN 'ai_logs' THEN 11
        WHEN 'clinic_settings' THEN 12
        ELSE 100
      END,
      table_name
  `);

  return result.rows.map((row) => row.table_name);
}

async function listSafeColumns(client, tableName) {
  const result = await client.query(
    `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = $1
      ORDER BY ordinal_position
    `,
    [tableName]
  );

  return result.rows
    .map((row) => row.column_name)
    .filter((column) => !SENSITIVE_COLUMN_RE.test(column));
}

async function readTable(client, tableName, columns) {
  if (!columns.length) return [];

  const extraColumns = tableName === "users"
    ? [`
        CASE
          WHEN password IS NULL OR password = '' THEN 'не задан'
          WHEN password ~ '^\\$2[aby]?\\$' THEN 'bcrypt-хэш'
          ELSE 'требует проверки'
        END AS password_status
      `]
    : [];

  const result = await client.query(`
    SELECT ${[...columns.map(quoteIdent), ...extraColumns].join(", ")}
    FROM ${quoteIdent(tableName)}
    ORDER BY 1
  `);

  return normalizeRows(decryptRows(result.rows, ENCRYPTED_FIELDS[tableName] || []));
}

function appendSheet(workbook, tableName, sheetName, rows, columns) {
  const exportColumns = tableName === "users" ? [...columns, "password_status"] : columns;
  const localizedRows = localizeRows(rows);
  const localizedHeaders = exportColumns.map(localizeColumn);
  const sheet = localizedRows.length
    ? XLSX.utils.json_to_sheet(localizedRows, { header: localizedHeaders })
    : XLSX.utils.aoa_to_sheet([localizedHeaders]);

  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
}

async function exportAllData() {
  const client = await pool.connect();

  try {
    await pool.applySessionContext(client, { role: "admin" });

    const workbook = XLSX.utils.book_new();
    const usedNames = new Set();
    const tables = await listPublicTables(client);

    for (const tableName of tables) {
      const columns = await listSafeColumns(client, tableName);
      const rows = await readTable(client, tableName, columns);
      appendSheet(workbook, tableName, tableSheetName(tableName, usedNames), rows, columns);
    }

    if (!fs.existsSync(EXPORT_DIR)) {
      fs.mkdirSync(EXPORT_DIR, { recursive: true });
    }

    XLSX.writeFile(workbook, EXPORT_FILE);
    return { file: EXPORT_FILE, tables: tables.length };
  } catch (err) {
    console.error("[export] WHITEONE.xlsx error:", err.message);
    return null;
  } finally {
    await pool.applySessionContext(client, {}).catch(() => {});
    client.release();
  }
}

function startExportInterval(ms = 5000) {
  exportAllData();
  console.log("[export] WHITEONE.xlsx export started");
  return setInterval(exportAllData, ms);
}

module.exports = {
  EXPORT_FILE,
  exportAllData,
  startExportInterval
};
