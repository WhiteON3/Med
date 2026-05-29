document.addEventListener("DOMContentLoaded", () => {
  if (!window.requireRole?.("admin")) return;

  const state = {
    adminProfile: null,
    clinic: null,
    users: []
  };

  const loading = document.getElementById("settingsLoading");
  const errorBox = document.getElementById("settingsError");
  const content = document.getElementById("settingsContent");

  const adminProfileForm = document.getElementById("adminProfileForm");
  const passwordForm = document.getElementById("passwordForm");
  const clinicSettingsForm = document.getElementById("clinicSettingsForm");
  const usersTable = document.getElementById("usersTable");

  adminProfileForm.addEventListener("submit", saveAdminProfile);
  passwordForm.addEventListener("submit", changePassword);
  clinicSettingsForm.addEventListener("submit", saveClinicSettings);
  usersTable.addEventListener("change", changeUserRole);

  document.getElementById("themeSelect").addEventListener("change", previewAppearance);
  document.getElementById("accentInput").addEventListener("input", previewAppearance);

  loadSettings();

  async function loadSettings() {
    loading.hidden = false;
    errorBox.hidden = true;
    content.hidden = true;

    try {
      const [adminProfile, clinic, users] = await Promise.all([
        apiJson("/settings/admin-profile"),
        apiJson("/settings/clinic"),
        apiJson("/settings/users")
      ]);

      state.adminProfile = adminProfile;
      state.clinic = clinic;
      state.users = users;

      fillAdminProfile(adminProfile);
      fillClinicSettings(clinic);
      renderUsers(users);
      applyLocalSettings();

      loading.hidden = true;
      content.hidden = false;
    } catch (err) {
      console.error("SETTINGS LOAD ERROR:", err);
      loading.hidden = true;
      showErrorPage(err.message || "Не удалось загрузить настройки");
    } finally {
      if (window.lucide) window.lucide.createIcons();
    }
  }

  async function saveAdminProfile(event) {
    event.preventDefault();
    const submit = adminProfileForm.querySelector('button[type="submit"]');
    const message = document.getElementById("adminProfileMessage");
    const payload = {
      email: document.getElementById("adminEmail").value.trim().toLowerCase(),
      phone: document.getElementById("adminPhone").value.trim()
    };
    window.MedUI?.clearFormErrors?.(adminProfileForm);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
      window.MedUI?.showFieldError?.(document.getElementById("adminEmail"), "Некорректный email");
      showToast("Проверьте поля формы", "warning");
      return showMessage(message, "Неверный email", "error");
    }

    await withBusy(submit, "Сохраняю...", async () => {
      state.adminProfile = await apiJson("/settings/admin-profile", {
        method: "PUT",
        body: JSON.stringify(payload)
      });
      fillAdminProfile(state.adminProfile);
      updateStoredUser(state.adminProfile);
      applyLocalSettings();
      showMessage(message, "Профиль сохранён", "success");
      showToast("Профиль администратора сохранён", "success");
    }, message);
  }

  async function changePassword(event) {
    event.preventDefault();
    const submit = passwordForm.querySelector('button[type="submit"]');
    const message = document.getElementById("passwordMessage");
    const payload = {
      current_password: document.getElementById("currentPassword").value,
      new_password: document.getElementById("newPassword").value,
      confirm_password: document.getElementById("confirmPassword").value
    };
    window.MedUI?.clearFormErrors?.(passwordForm);

    if (!payload.current_password || !payload.new_password || !payload.confirm_password) {
      if (!payload.current_password) window.MedUI?.showFieldError?.(document.getElementById("currentPassword"), "Введите текущий пароль");
      if (!payload.new_password) window.MedUI?.showFieldError?.(document.getElementById("newPassword"), "Введите новый пароль");
      if (!payload.confirm_password) window.MedUI?.showFieldError?.(document.getElementById("confirmPassword"), "Повторите пароль");
      showToast("Проверьте поля формы", "warning");
      return showMessage(message, "Заполните все поля", "error");
    }

    const passwordError = passwordValidationError(payload.new_password);
    if (passwordError) {
      window.MedUI?.showFieldError?.(document.getElementById("newPassword"), passwordError);
      showToast("Проверьте поля формы", "warning");
      return showMessage(message, passwordError, "error");
    }

    if (payload.new_password !== payload.confirm_password) {
      window.MedUI?.showFieldError?.(document.getElementById("confirmPassword"), "Пароли не совпадают");
      showToast("Проверьте поля формы", "warning");
      return showMessage(message, "Новые пароли не совпадают", "error");
    }

    await withBusy(submit, "Проверяю...", async () => {
      await apiJson("/settings/password", {
        method: "PUT",
        body: JSON.stringify(payload)
      });
      passwordForm.reset();
      showMessage(message, "Пароль изменён", "success");
      showToast("Пароль изменён", "success");
    }, message);
  }

  function passwordValidationError(value) {
    if (!value) return "Новый пароль не может быть пустым";
    if (value.length < 6) return "Новый пароль минимум 6 символов";
    if (!/[A-Za-zА-Яа-яЁё]/u.test(value) || !/\d/.test(value)) {
      return "Новый пароль должен содержать букву и цифру";
    }
    return "";
  }

  async function saveClinicSettings(event) {
    event.preventDefault();
    const submit = clinicSettingsForm.querySelector('button[type="submit"]');
    const message = document.getElementById("clinicMessage");
    const payload = readClinicSettings();
    window.MedUI?.clearFormErrors?.(clinicSettingsForm);

    if (payload.workdayStart >= payload.workdayEnd) {
      window.MedUI?.showFieldError?.(document.getElementById("workdayEnd"), "Конец рабочего дня должен быть позже начала");
      showToast("Проверьте поля формы", "warning");
      return showMessage(message, "Начало рабочего дня должно быть раньше конца", "error");
    }

    if (!payload.workingDays.length) {
      showToast("Выберите рабочие дни недели", "warning");
      return showMessage(message, "Выберите рабочие дни недели", "error");
    }

    await withBusy(submit, "Сохраняю...", async () => {
      state.clinic = await apiJson("/settings/clinic", {
        method: "PUT",
        body: JSON.stringify(payload)
      });
      fillClinicSettings(state.clinic);
      applyLocalSettings();
      showMessage(message, "Настройки клиники сохранены", "success");
      showToast("Настройки клиники сохранены", "success");
    }, message);
  }

  async function changeUserRole(event) {
    const select = event.target.closest("[data-role-select]");
    if (!select) return;

    const id = Number(select.dataset.userId);
    const previousRole = select.dataset.previousRole;
    const nextRole = select.value;
    const message = document.getElementById("rolesMessage");
    const user = state.users.find((item) => item.id === id);
    const adminsCount = state.users.filter((item) => item.role === "admin").length;

    if (previousRole === "admin" && nextRole !== "admin" && adminsCount <= 1) {
      select.value = previousRole;
      showMessage(message, "Нельзя снять роль у последнего администратора", "error");
      showToast("Нельзя оставить систему без администратора", "error");
      return;
    }

    const confirmed = await window.MedUI?.showConfirmModal?.({
      title: "Сменить роль?",
      description: "После смены роли изменится доступ пользователя к разделам системы.",
      warning: "Проверьте, что новая роль выбрана намеренно.",
      confirmText: "Сменить роль",
      cancelText: "Отмена",
      type: "warning",
      details: [
        { label: "Пользователь", value: user?.email || user?.name || `#${id}` },
        { label: "Текущая роль", value: roleLabel(previousRole) },
        { label: "Новая роль", value: roleLabel(nextRole) }
      ]
    });

    if (!confirmed) {
      select.value = previousRole;
      return;
    }

    try {
      select.disabled = true;
      const updated = await apiJson(`/settings/users/${id}/role`, {
        method: "PUT",
        body: JSON.stringify({ role: nextRole })
      });

      state.users = state.users.map((user) => user.id === updated.id ? updated : user);
      renderUsers(state.users);
      showMessage(message, "Роль обновлена", "success");
      showToast("Роль пользователя обновлена", "success");
    } catch (err) {
      select.value = previousRole;
      showMessage(message, err.message || "Не удалось изменить роль", "error");
      showToast(err.message || "Не удалось изменить роль", "error");
    } finally {
      select.disabled = false;
    }
  }

  function fillAdminProfile(profile) {
    document.getElementById("adminFirstName").value = profile.first_name || "";
    document.getElementById("adminLastName").value = profile.last_name || "";
    document.getElementById("adminDateOfBirth").value = profile.date_of_birth || "";
    document.getElementById("adminRole").value = roleLabel(profile.role);
    document.getElementById("adminEmail").value = profile.email || "";
    document.getElementById("adminPhone").value = profile.phone || "";
    document.getElementById("userName").textContent = profile.name || "Администратор";
    document.getElementById("userEmail").textContent = profile.email || "";
    document.getElementById("adminInitials").textContent = initials(profile.name || "Администратор");
  }

  function fillClinicSettings(settings) {
    document.getElementById("clinicName").value = settings.clinicName || "";
    document.getElementById("clinicSubtitle").value = settings.clinicSubtitle || "";
    document.getElementById("clinicDescription").value = settings.clinicDescription || "";
    document.getElementById("clinicPhone").value = settings.clinicPhone || "";
    document.getElementById("clinicEmail").value = settings.clinicEmail || "";
    document.getElementById("clinicAddress").value = settings.clinicAddress || "";
    document.getElementById("clinicSite").value = settings.clinicSite || "";
    document.getElementById("workdayStart").value = settings.workdayStart || "09:00";
    document.getElementById("workdayEnd").value = settings.workdayEnd || "18:00";
    document.getElementById("themeSelect").value = settings.theme || "light";
    document.getElementById("accentInput").value = settings.accent || "#2f8cff";
    document.getElementById("currencySelect").value = settings.currency || "RUB";

    setCheckedDays(settings.workingDays || []);
    setChecked("notificationsEnabled", settings.notificationsEnabled);
    setChecked("emailNotifications", settings.emailNotifications);
    setChecked("smsNotifications", settings.smsNotifications);
    setChecked("appointmentReminders", settings.appointmentReminders);
    setChecked("patientSelfBooking", settings.patientSelfBooking);
    setChecked("patientCanCancel", settings.patientCanCancel);
    setChecked("doctorCanComplete", settings.doctorCanComplete);
    setChecked("strictRoleCheck", settings.strictRoleCheck);
    previewAppearance();
  }

  function readClinicSettings() {
    return {
      clinicName: document.getElementById("clinicName").value.trim(),
      clinicSubtitle: document.getElementById("clinicSubtitle").value.trim(),
      clinicDescription: document.getElementById("clinicDescription").value.trim(),
      clinicPhone: document.getElementById("clinicPhone").value.trim(),
      clinicEmail: document.getElementById("clinicEmail").value.trim().toLowerCase(),
      clinicAddress: document.getElementById("clinicAddress").value.trim(),
      clinicSite: document.getElementById("clinicSite").value.trim(),
      workdayStart: document.getElementById("workdayStart").value,
      workdayEnd: document.getElementById("workdayEnd").value,
      workingDays: checkedDays(),
      theme: document.getElementById("themeSelect").value,
      accent: document.getElementById("accentInput").value,
      currency: document.getElementById("currencySelect").value,
      notificationsEnabled: document.getElementById("notificationsEnabled").checked,
      emailNotifications: document.getElementById("emailNotifications").checked,
      smsNotifications: document.getElementById("smsNotifications").checked,
      appointmentReminders: document.getElementById("appointmentReminders").checked,
      patientSelfBooking: document.getElementById("patientSelfBooking").checked,
      patientCanCancel: document.getElementById("patientCanCancel").checked,
      doctorCanComplete: document.getElementById("doctorCanComplete").checked,
      strictRoleCheck: document.getElementById("strictRoleCheck").checked
    };
  }

  function renderUsers(users) {
    if (!users.length) {
      usersTable.innerHTML = '<div class="empty-state">Пользователи не найдены</div>';
      return;
    }

    usersTable.innerHTML = `
      <div class="roles-row roles-head">
        <span>Имя</span>
        <span>Фамилия</span>
        <span>Email</span>
        <span>Роль</span>
        <span>Дата рождения</span>
        <span>Изменить</span>
      </div>
      ${users.map((user) => `
        <div class="roles-row">
          <span class="roles-name">${escapeHtml(user.first_name || "—")}</span>
          <span class="roles-name">${escapeHtml(user.last_name || "—")}</span>
          <span class="roles-muted">${escapeHtml(user.email || "—")}</span>
          <span class="status-badge ${user.role === "admin" ? "active" : "pending"}">${escapeHtml(roleLabel(user.role))}</span>
          <span class="roles-muted">${escapeHtml(formatDate(user.date_of_birth))}</span>
          <select data-role-select data-user-id="${user.id}" data-previous-role="${escapeHtml(user.role)}" aria-label="Роль ${escapeHtml(user.email || user.name)}">
            <option value="admin" ${user.role === "admin" ? "selected" : ""}>admin</option>
            <option value="doctor" ${user.role === "doctor" ? "selected" : ""}>doctor</option>
            <option value="patient" ${user.role === "patient" ? "selected" : ""}>patient</option>
          </select>
        </div>
      `).join("")}
    `;

    if (window.lucide) window.lucide.createIcons();
  }

  async function apiJson(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(localStorage.getItem("token") ? { Authorization: `Bearer ${localStorage.getItem("token")}` } : {}),
        ...(options.headers || {})
      }
    });

    if (response.status === 401 || response.status === 403) {
      window.AuthGuard?.logout?.();
      return null;
    }

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || "Ошибка запроса");
    }

    return payload;
  }

  async function withBusy(button, text, task, messageNode) {
    const previous = button.innerHTML;
    button.disabled = true;
    button.textContent = text;

    try {
      await task();
    } catch (err) {
      console.error("SETTINGS SAVE ERROR:", err);
      showMessage(messageNode, err.message || "Не удалось сохранить", "error");
    } finally {
      button.disabled = false;
      button.innerHTML = previous;
      if (window.lucide) window.lucide.createIcons();
    }
  }

  function applyLocalSettings() {
    const profile = state.adminProfile || {};
    const clinic = state.clinic || {};
    window.MedSettings?.save?.({
      clinicName: clinic.clinicName,
      clinicSubtitle: clinic.clinicSubtitle,
      adminName: profile.name || "Администратор",
      theme: clinic.theme || "light",
      accent: clinic.accent || "#2f8cff",
      currency: clinic.currency || "RUB"
    });
  }

  function previewAppearance() {
    const theme = document.getElementById("themeSelect").value;
    const accent = document.getElementById("accentInput").value;

    if (window.MedTheme) {
      window.MedTheme.apply(theme);
    } else {
      document.documentElement.dataset.theme = theme;
    }
    document.documentElement.style.setProperty("--app-accent", accent);
    document.documentElement.style.setProperty("--green", accent);
  }

  function updateStoredUser(profile) {
    try {
      const savedUser = JSON.parse(localStorage.getItem("user") || "{}");
      localStorage.setItem("user", JSON.stringify({
        ...savedUser,
        name: profile.name,
        first_name: profile.first_name,
        last_name: profile.last_name,
        date_of_birth: profile.date_of_birth,
        email: profile.email,
        phone: profile.phone,
        role: profile.role
      }));
    } catch {
      localStorage.setItem("user", JSON.stringify(profile));
    }
  }

  function setChecked(id, value) {
    document.getElementById(id).checked = value !== false;
  }

  function checkedDays() {
    return Array.from(document.querySelectorAll("#workingDaysGroup input:checked"))
      .map((input) => input.value);
  }

  function setCheckedDays(days) {
    const selected = new Set(days);
    document.querySelectorAll("#workingDaysGroup input").forEach((input) => {
      input.checked = selected.has(input.value);
    });
  }

  function showErrorPage(message) {
    errorBox.className = "error-state";
    errorBox.innerHTML = `<h3>${escapeHtml(message)}</h3><p>Обновите страницу или проверьте сервер.</p>`;
    errorBox.hidden = false;
  }

  function showMessage(node, text, type = "success") {
    node.textContent = text;
    node.className = `settings-message ${type}`;
    window.clearTimeout(node.timer);
    node.timer = window.setTimeout(() => {
      node.textContent = "";
      node.className = "settings-message";
    }, 2600);
  }

  function showToast(message, type = "info") {
    window.MedUI?.showToast?.(message, type);
  }

  function roleLabel(role) {
    return {
      admin: "Администратор",
      doctor: "Врач",
      patient: "Пациент"
    }[role] || role || "—";
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("ru-RU");
  }

  function initials(name) {
    return String(name || "А")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "А";
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#039;"
    }[char]));
  }
});
