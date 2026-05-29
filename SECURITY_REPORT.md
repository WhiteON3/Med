# MedSecure: усиление безопасности базы данных

Дата проверки: 11 мая 2026.

## 1. Название проекта

MedSecure — учебная CRM/портал медицинской клиники WHITE-ONE с ролями `admin`, `doctor`, `patient`.

## 2. Цель защиты

Цель доработки — показать проект как работу по предмету "Безопасность систем баз данных": ограничить права PostgreSQL-пользователей, добавить RLS, аудит, шифрование медицинских данных, защиту авторизации, сессии, backup/restore и проверки SQL Injection/XSS.

## 3. Архитектура безопасности

- Backend: Node.js + Express.
- DB: PostgreSQL.
- Runtime-пользователь приложения: `app_user`.
- Миграции/администрирование: `db_admin`.
- Просмотр отчётов: `readonly_user`.
- Авторизация: JWT с ограниченным сроком жизни, `token_version` и server-side журналом активных сессий.
- Медицинские поля шифруются на backend до записи в PostgreSQL.
- Критические действия пишутся в `audit_logs`.

## 4. Роли пользователей

- `admin`: полный доступ через backend к пациентам, врачам, записям, платежам, документам, настройкам.
- `doctor`: доступ только к своим расписаниям, записям, пациентам и медицинским данным связанных пациентов.
- `patient`: доступ только к своему профилю, своим записям, платежам, документам и медицинской карте.

## 5. RBAC

RBAC реализован в middleware `authMiddleware` и `checkRole`. Все защищённые API проверяют JWT, роль и актуальность server-side сессии. При отказе пишется `ACCESS_DENIED` или специализированное событие, например `PAYMENT_ACCESS_DENIED`.

## 6. PostgreSQL users and privileges

- `db_admin`: владелец БД/таблиц, используется для `npm run db:migrate` и security provisioning.
- `app_user`: используется backend-приложением. Имеет `CONNECT`, `USAGE` на `public`, `SELECT/INSERT/UPDATE/DELETE` на рабочие таблицы и `USAGE/SELECT` на sequences. Не владелец таблиц.
- `readonly_user`: имеет только `SELECT` на таблицы и `USAGE/SELECT` на sequences.

Проверено `npm test`:

- `app_user DROP TABLE users` запрещён.
- `app_user TRUNCATE payments` запрещён.
- `app_user ALTER TABLE users` запрещён.
- `app_user CREATE DATABASE` запрещён.
- `readonly_user SELECT` работает.
- `readonly_user INSERT/UPDATE/DELETE/DROP` запрещены.

## 7. Row Level Security

RLS включён для:

- `patients`
- `appointments`
- `payments`

Backend выставляет PostgreSQL session context:

- `app.current_user_id`
- `app.current_role`
- `app.current_patient_id`
- `app.current_doctor_id`

Политики:

- `admin` видит все строки.
- `patient` видит только свои `patients`, `appointments`, `payments`.
- `doctor` видит пациентов/записи, связанные с его `doctor_id`.
- `readonly_user` может делать только `SELECT`.

Проверено `npm test`: patient видит свою patient-строку и не видит чужую; doctor видит только свои appointments.

## 8. Защита паролей

- Пароли хранятся как bcrypt hash.
- Password/hash не возвращаются из `/auth/login`, `/settings/users` и profile endpoints.
- Проверка `/settings/users`: поля ответа `id`, `name`, `first_name`, `last_name`, `date_of_birth`, `email`, `phone`, `role`, `created_at`; password/token/secret полей нет.
- `data.xlsx` перезаписан безопасным export: лист `Users` не содержит password/token/secret колонок.

## 9. JWT и сессии

- `JWT_EXPIRES_IN=1h`.
- JWT содержит `exp`, `token_version`, `sid`.
- `user_sessions` хранит только hash session id в поле `refresh_token_hash`.
- `POST /auth/logout` отзывает текущую сессию.
- `POST /auth/logout-all` отзывает все сессии пользователя и увеличивает `users.token_version`.
- `POST /settings/users/:id/logout-all` позволяет admin завершить сессии пользователя.

Проверено: после `logout-all` старый JWT получает `401`.

## 10. Rate limiting

На `/auth/login` включён лимит через `express-rate-limit`: не более 10 попыток за 15 минут с одного IP. При превышении возвращается `429`, событие пишется как `LOGIN_RATE_LIMITED`.

## 11. Account lockout

В `users` добавлены:

- `failed_login_attempts`
- `locked_until`
- `last_failed_login_at`
- `token_version`

После 5 неверных паролей аккаунт временно блокируется на 15 минут. Проверено на тестовом аккаунте: 5 ответов `401`, затем корректный пароль получает `429`.

## 12. Audit logs

Таблица `audit_logs` содержит:

- `id`, `user_id`, `role`, `action`, `entity_type`, `entity_id`
- `ip_address`, `user_agent`, `success`, `details`, `created_at`

Логируются:

- `LOGIN_SUCCESS`, `LOGIN_FAILED`, `LOGIN_RATE_LIMITED`, `ACCOUNT_LOCKED`
- `ROLE_CHANGED`
- `PAYMENT_CREATED`, `PAYMENT_PAID`, `PAYMENT_STATUS_CHANGED`, `PAYMENT_CANCELLED`
- `PAYMENT_ACCESS_DENIED`, `PAYMENT_INVALID_OPERATION`
- `ACCESS_DENIED`
- `SESSIONS_REVOKED`

Пароли, JWT, refresh/session tokens и секреты фильтруются в `sanitizeDetails`.

## 13. Шифрование медицинских данных

Используется AES-256-GCM на backend. Ключ хранится в `.env` как `ENCRYPTION_KEY` и не логируется. Если ключ отсутствует, сервер не стартует.

Шифруются:

- `patients.diagnosis`, `patients.notes`
- `medical_records.complaints`, `diagnosis`, `prescriptions`, `recommendations`, `notes`
- `medical_documents.content`, `diagnosis`, `recommendations`

Формат в БД: `enc:v1:<iv>:<tag>:<ciphertext>`. Повторное шифрование предотвращается проверкой префикса. Существующие данные были мигрированы: `patients=354`, `medical_records=1`, `medical_documents=4`.

## 14. Защита от SQL Injection

Все проверенные пользовательские входы проходят через параметризованные SQL-запросы (`$1`, `$2`, ...). Для сортировок используется whitelist через `normalizeSort`.

Проверены payloads:

- `' OR '1'='1`
- `%' OR 1=1 --`
- `1 OR 1=1`
- `name; DROP TABLE users;`

Endpoints: login, patients search, services search, appointments search, payments search. Результат: нет `500`, доступ не появился, таблицы сохранены.

## 15. Защита от XSS

Frontend использует `escapeHtml` и `textContent` для пользовательских данных в карточках, деталях, документах, уведомлениях и поиске. Проверка в браузере: ввод `<script>alert(1)</script>` в global search отображается как значение/текст, console errors отсутствуют, alert не исполняется.

## 16. Защита платежей

- `patient` получает только свои платежи.
- `patient` не может оплатить чужой payment по ID.
- `amount` считается backend из цены услуги.
- Оплачивать можно только `pending`.
- `paid/cancelled/refunded` не оплачиваются повторно.
- Admin может менять статус.
- Попытка оплатить чужой payment логируется как `PAYMENT_ACCESS_DENIED`.

Проверено: новый patient получил 0 своих платежей, попытка оплатить чужой `payment_id=317` вернула `404`, audit log содержит `PAYMENT_ACCESS_DENIED`.

## 17. Защита медицинских документов

- `/patient/documents` возвращает только документы текущего patient.
- Patient не может открыть чужой документ.
- Doctor работает только со своими/связанными пациентами.
- Admin видит все документы.
- PDF/document endpoints защищены JWT и RBAC.
- `content`, `diagnosis`, `recommendations` шифруются в БД.

Проверено: новый patient видит 0 документов, чужой document endpoint возвращает `404`.

## 18. Backup и restore

Добавлено:

- `npm run db:backup`
- `npm run db:restore -- /path/to/backup.sql --yes`

Backup сохраняется в `backups/`, не в frontend. Папка добавлена в `.gitignore`. Проверено создание файла: `backups/medsecure-2026-05-11T09-42-18-167Z.sql`, размер 758223 bytes. Restore без `--yes` не выполняется и показывает предупреждение.

## 19. Проверка атак

Проверены:

- SQL Injection payloads на login/search/filter endpoints.
- XSS payload в global search.
- Попытка patient оплатить чужой payment.
- Попытка patient открыть чужой medical document.
- Проверка `app_user` на DROP/TRUNCATE/ALTER/CREATE DATABASE.
- Проверка `readonly_user` на запрет INSERT/UPDATE/DELETE/DROP.
- Проверка JWT logout-all.
- Проверка account lockout.

## 20. Как продемонстрировать защиту

1. Войти как patient и открыть dashboard/profile: видны только свои данные.
2. Войти как doctor и открыть `/doctor/patients`: видны связанные пациенты.
3. Войти как admin и открыть dashboard/payments/documents: видны все данные.
4. Попробовать patient оплатить чужой payment через API: ответ `404`, audit log `PAYMENT_ACCESS_DENIED`.
5. Ввести SQL Injection payload в login/search: доступа нет, таблицы не удаляются.
6. Ввести `<script>alert(1)</script>` в поиск: скрипт не исполняется.
7. Показать `audit_logs`: события login, denied, sessions, payments.
8. Выполнить `npm test`: показать запрет DROP/TRUNCATE/ALTER для `app_user`.
9. В PostgreSQL выполнить `SELECT diagnosis FROM patients WHERE diagnosis LIKE 'enc:v1:%' LIMIT 1;`.
10. Выполнить `npm run db:backup`.
11. Показать команду restore: `npm run db:restore -- backups/<file>.sql --yes`.

## 21. Ограничения и дальнейшие улучшения

- Refresh token как отдельный browser cookie не внедрён; учебная реализация использует JWT `sid`, hash session id в `user_sessions` и `token_version`.
- Login rate-limit in-memory; для production лучше Redis/DB store.
- Поиск по зашифрованным diagnosis/notes ограничен, потому что данные больше не хранятся открытым текстом.
- В текущей рабочей папке нет `.git`, поэтому предварительный commit перед изменениями выполнить было невозможно.
