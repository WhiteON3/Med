(function () {
  const sidebars = {
    admin: [
      ["home", "Главная", "/dashboard.html"],
      ["bell", "Уведомления", "/notifications.html"],
      ["calendar", "Записи", "/calendar.html"],
      ["users", "Пациенты", "/human.html"],
      ["user-check", "Врачи", "/doctors.html"],
      ["stethoscope", "Услуги и цены", "/moneysevice.html"],
      ["file-text", "Документы", "/documents.html"],
      ["credit-card", "Платежи", "/payments.html"],
      ["bar-chart", "Отчёты", "/report.html"],
      ["settings", "Настройки", "/seting.html"]
    ],
    doctor: [
      ["home", "Главная", "/doctor-dashboard.html"],
      ["bell", "Уведомления", "/notifications.html"],
      ["calendar-days", "Моё расписание", "/doctor-schedule.html"],
      ["users", "Мои пациенты", "/doctor-patients.html"],
      ["file-text", "Документы", "/doctor-documents.html"],
      ["user", "Профиль", "/doctor-profile.html"]
    ],
    patient: [
      ["home", "Главная", "/patient-dashboard.html"],
      ["bell", "Уведомления", "/notifications.html"],
      ["calendar", "Мои записи", "/patient-appointments.html"],
      ["clipboard-list", "Медкарта", "/patient-medical-card.html"],
      ["file-text", "Документы", "/patient-documents.html"],
      ["stethoscope", "Услуги и цены", "/patient-services.html"],
      ["credit-card", "Мои платежи", "/patient-payments.html"],
      ["user", "Профиль", "/patient-profile.html"]
    ]
  };

  function getSettings() {
    return window.MedSettings?.get?.() || {
      clinicName: "WHITE-ONE",
      clinicSubtitle: "медицинская клиника"
    };
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function inferRole() {
    const bodyRole = document.body?.dataset.sidebarRole || document.body?.dataset.requiredRole;
    if (bodyRole) return bodyRole;

    const path = window.location.pathname;
    if (path.startsWith("/doctor-")) return "doctor";
    if (path.startsWith("/patient-")) return "patient";
    return "admin";
  }

  function renderSidebar(role = inferRole()) {
    const sidebar = document.querySelector(".sidebar");
    if (!sidebar || !sidebars[role]) return;

    const settings = getSettings();
    const currentPath = window.location.pathname;

    sidebar.innerHTML = `
      <div class="logo">
        <div class="logo-mark" aria-hidden="true">
          <i data-lucide="heart-pulse"></i>
        </div>
        <div>
          <h2>${escapeHtml(settings.clinicName || "WHITE-ONE")}</h2>
          <span>${escapeHtml(settings.clinicSubtitle || "медицинская клиника")}</span>
        </div>
      </div>

      <nav class="menu">
        ${sidebars[role].map(([icon, label, href]) => `
          <a href="${href}" class="menu-item ${href === currentPath ? "active" : ""}">
            <i data-lucide="${icon}"></i>
            <span>${escapeHtml(label)}</span>
            ${href === "/notifications.html" ? '<span class="menu-count" data-notification-count hidden>0</span>' : ""}
          </a>
        `).join("")}
      </nav>

      <div class="sidebar-help">
        <i data-lucide="headphones"></i>
        <b>Нужна помощь?</b>
        <span>Свяжитесь с поддержкой</span>
      </div>

      <button id="logout" class="logout-btn" type="button">
        <i data-lucide="log-out"></i>
        Выйти
      </button>
    `;
  }

  function setUserInfo() {
    const user = window.AuthGuard?.getUser?.();
    const userName = document.getElementById("userName");
    const userEmail = document.getElementById("userEmail") || document.querySelector(".user span");

    if (userName && user?.name) userName.textContent = user.name;
    if (userEmail && user?.email) userEmail.textContent = user.email;
  }

  function bindLogout() {
    const logoutBtn = document.getElementById("logout");
    if (!logoutBtn || logoutBtn.dataset.bound === "true") return;

    logoutBtn.dataset.bound = "true";
    logoutBtn.addEventListener("click", () => {
      if (window.AuthGuard) {
        window.AuthGuard.logout();
      } else {
        localStorage.removeItem("token");
        localStorage.removeItem("role");
        localStorage.removeItem("user");
        window.location.href = "/login.html";
      }
    });
  }

  function bindNavigation() {
    if (document.body.dataset.layoutNavigationBound === "true") return;
    document.body.dataset.layoutNavigationBound = "true";

    document.addEventListener("click", (event) => {
      const target = event.target.closest("[data-href]");
      if (!target) return;

      const url = target.getAttribute("data-href");
      if (!url) return;

      event.preventDefault();
      window.location.href = url;
    });
  }

  function bindGlobalSearch() {
    const input = document.querySelector("[data-global-search-input]");
    const panel = document.querySelector("[data-global-search-panel]");
    const spinner = document.querySelector("[data-global-search-spinner]");

    if (!input || !panel || input.dataset.globalSearchBound === "true") return;
    input.dataset.globalSearchBound = "true";

    let controller = null;

    function closePanel() {
      panel.hidden = true;
      panel.innerHTML = "";
    }

    function setLoading(loading) {
      if (spinner) spinner.hidden = !loading;
      input.closest(".topbar-search")?.classList.toggle("is-searching", loading);
    }

    function itemHtml(item) {
      return `
        <a class="global-search-item" href="${escapeHtml(item.url || "#")}">
          <span>
            <b>${escapeHtml(item.title || "Результат")}</b>
            <small>${escapeHtml(item.subtitle || item.meta || "")}</small>
          </span>
          <i data-lucide="arrow-up-right"></i>
        </a>
      `;
    }

    function renderResults(groups, query) {
      const safeGroups = Array.isArray(groups) ? groups : [];

      if (!query.trim()) {
        closePanel();
        return;
      }

      panel.hidden = false;
      panel.innerHTML = safeGroups.length
        ? safeGroups.map((group) => `
            <section class="global-search-group">
              <h3>${escapeHtml(group.label || "Результаты")}</h3>
              ${(group.items || []).map(itemHtml).join("")}
            </section>
          `).join("")
        : `
            <div class="global-search-empty">
              <i data-lucide="search-x"></i>
              <b>Ничего не найдено</b>
              <span>Попробуйте другой запрос</span>
            </div>
          `;

      if (window.lucide) window.lucide.createIcons();
    }

    async function runSearch() {
      const query = input.value.trim();

      if (query.length < 2) {
        closePanel();
        return;
      }

      if (controller) controller.abort();
      controller = new AbortController();
      setLoading(true);

      try {
        const response = await window.AuthGuard?.authFetch?.(`/search?q=${encodeURIComponent(query)}`, {
          signal: controller.signal
        });
        if (!response) return;
        const payload = await response.json();

        if (!response.ok) {
          throw new Error(payload?.error || "Ошибка поиска");
        }

        renderResults(payload, query);
      } catch (err) {
        if (err.name === "AbortError") return;
        panel.hidden = false;
        panel.innerHTML = `
          <div class="global-search-empty">
            <i data-lucide="circle-alert"></i>
            <b>Поиск недоступен</b>
            <span>${escapeHtml(err.message || "Попробуйте позже")}</span>
          </div>
        `;
      } finally {
        setLoading(false);
      }
    }

    const debouncedSearch = window.MedData?.debounce?.(runSearch, 380) || ((event) => runSearch(event));
    input.addEventListener("input", debouncedSearch);
    input.addEventListener("focus", () => {
      if (input.value.trim().length >= 2) runSearch();
    });

    document.addEventListener("keydown", (event) => {
      const isSearchShortcut = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (isSearchShortcut) {
        event.preventDefault();
        input.focus();
        input.select();
      }
      if (event.key === "Escape" && document.activeElement === input) {
        closePanel();
        input.blur();
      }
    });

    document.addEventListener("click", (event) => {
      if (event.target.closest(".topbar-search")) return;
      closePanel();
    });
  }

  const notificationState = {
    items: [],
    unreadCount: 0,
    timer: null,
    refreshing: false
  };

  function ensureNotificationStyles() {
    if (document.querySelector('link[href="/css/notifications.css"]')) return;

    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/css/notifications.css";
    document.head.appendChild(link);
  }

  function notificationIcon(type) {
    const icons = {
      appointment_created: "calendar-check",
      appointment_cancelled: "calendar-x",
      appointment_completed: "badge-check",
      new_payment: "receipt",
      payment_paid: "credit-card",
      payment_cancelled: "receipt-text",
      doctor_new_appointment: "user-round-plus",
      system_notification: "info"
    };

    return icons[type] || icons.system_notification;
  }

  function notificationTarget(item) {
    if (!item?.entity_id) return "/notifications.html";
    if (item.entity_type === "appointment") return `/appointment-details.html?id=${encodeURIComponent(item.entity_id)}`;
    if (item.entity_type === "payment") return `/payment-details.html?id=${encodeURIComponent(item.entity_id)}`;
    return "/notifications.html";
  }

  function formatNotificationDate(value) {
    if (!value) return "";
    const date = new Date(String(value).includes("T") ? value : `${value}Z`);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function clearNode(node) {
    while (node?.firstChild) node.removeChild(node.firstChild);
  }

  async function notificationsRequest(url, options = {}) {
    const response = await window.AuthGuard?.authFetch?.(url, options);
    if (!response) return null;

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json")
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      throw new Error(payload?.error || "Не удалось загрузить уведомления");
    }

    return payload;
  }

  function updateNotificationBadges() {
    const count = Number(notificationState.unreadCount || 0);

    document.querySelectorAll("[data-notification-count]").forEach((badge) => {
      badge.textContent = count > 99 ? "99+" : String(count);
      badge.hidden = count <= 0;
      badge.classList.toggle("is-empty", count <= 0);
    });

    document.querySelectorAll("[data-notification-count-label]").forEach((node) => {
      node.textContent = count ? `${count} непрочитанных` : "Нет непрочитанных";
    });
  }

  function createDropdownItem(item) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = `notification-mini ${item.is_read ? "" : "is-unread"} notification-${item.type || "system_notification"}`;
    row.dataset.notificationOpen = String(item.id);

    const icon = document.createElement("span");
    icon.className = "notification-mini-icon";
    icon.innerHTML = `<i data-lucide="${notificationIcon(item.type)}"></i>`;

    const copy = document.createElement("span");
    copy.className = "notification-mini-copy";

    const title = document.createElement("b");
    title.textContent = item.title || "Уведомление";

    const message = document.createElement("span");
    message.textContent = item.message || "";

    const time = document.createElement("small");
    time.textContent = formatNotificationDate(item.created_at);

    copy.append(title, message, time);
    row.append(icon, copy);
    return row;
  }

  function renderNotificationDropdown() {
    const widget = document.querySelector("[data-notifications-widget]");
    if (!widget) return;

    const list = widget.querySelector("[data-notification-list]");
    if (!list) return;

    clearNode(list);

    if (!notificationState.items.length) {
      const empty = document.createElement("div");
      empty.className = "notification-dropdown-empty";
      empty.innerHTML = '<i data-lucide="bell-off"></i><b>Пока тихо</b><span>Новые события появятся здесь.</span>';
      list.appendChild(empty);
    } else {
      notificationState.items.slice(0, 5).forEach((item) => {
        list.appendChild(createDropdownItem(item));
      });
    }

    updateNotificationBadges();
    if (window.lucide) window.lucide.createIcons();
  }

  async function refreshNotifications() {
    const user = window.AuthGuard?.getUser?.();
    if (!user || notificationState.refreshing) return;

    notificationState.refreshing = true;
    try {
      const [items, unread] = await Promise.all([
        notificationsRequest("/notifications?limit=5"),
        notificationsRequest("/notifications/unread?limit=5")
      ]);

      notificationState.items = Array.isArray(items) ? items : [];
      notificationState.unreadCount = Number(unread?.count || 0);
      renderNotificationDropdown();
      window.dispatchEvent(new CustomEvent("medsecure:notifications", {
        detail: {
          count: notificationState.unreadCount,
          items: notificationState.items
        }
      }));
    } catch (err) {
      // Keep the widget quiet on transient auth/network failures; protected pages handle auth redirects.
    } finally {
      notificationState.refreshing = false;
    }
  }

  async function markNotificationRead(id) {
    if (!id) return null;
    const notification = await notificationsRequest(`/notifications/${encodeURIComponent(id)}/read`, {
      method: "PUT"
    });
    await refreshNotifications();
    return notification;
  }

  async function markAllNotificationsRead() {
    await notificationsRequest("/notifications/read-all", { method: "PUT" });
    await refreshNotifications();
  }

  async function deleteNotification(id) {
    if (!id) return;
    await notificationsRequest(`/notifications/${encodeURIComponent(id)}`, {
      method: "DELETE"
    });
    await refreshNotifications();
  }

  function ensureNotificationWidget() {
    if (!window.AuthGuard?.getUser?.()) return;

    ensureNotificationStyles();

    const host =
      document.querySelector(".topbar .top-right") ||
      document.querySelector(".topbar .right") ||
      document.querySelector(".page-top");

    if (!host || host.querySelector("[data-notifications-widget]")) {
      refreshNotifications();
      return;
    }

    const widget = document.createElement("div");
    widget.className = "notifications-widget";
    widget.dataset.notificationsWidget = "true";
    widget.innerHTML = `
      <button class="btn icon-btn notification-trigger" type="button" aria-haspopup="true" aria-expanded="false" title="Уведомления">
        <i data-lucide="bell"></i>
        <span class="notification-count" data-notification-count hidden>0</span>
      </button>
      <div class="notifications-dropdown" hidden>
        <div class="notification-dropdown-head">
          <div>
            <b>Уведомления</b>
            <span data-notification-count-label>Нет непрочитанных</span>
          </div>
          <button class="notification-link-btn" type="button" data-notification-read-all>Прочитать все</button>
        </div>
        <div class="notification-dropdown-list" data-notification-list></div>
        <a class="notification-dropdown-footer" href="/notifications.html">
          <span>Открыть центр</span>
          <i data-lucide="arrow-up-right"></i>
        </a>
      </div>
    `;

    const user = host.querySelector(".user, .user-pill");
    if (user) {
      host.insertBefore(widget, user);
    } else {
      host.appendChild(widget);
    }

    widget.addEventListener("click", async (event) => {
      const trigger = event.target.closest(".notification-trigger");
      const readAll = event.target.closest("[data-notification-read-all]");
      const itemButton = event.target.closest("[data-notification-open]");

      if (trigger) {
        const dropdown = widget.querySelector(".notifications-dropdown");
        const nextOpen = dropdown.hidden;
        dropdown.hidden = !nextOpen;
        trigger.setAttribute("aria-expanded", String(nextOpen));
        if (nextOpen) await refreshNotifications();
        return;
      }

      if (readAll) {
        event.preventDefault();
        await markAllNotificationsRead();
        return;
      }

      if (itemButton) {
        event.preventDefault();
        const id = itemButton.dataset.notificationOpen;
        const item = notificationState.items.find((notification) => String(notification.id) === String(id));
        await markNotificationRead(id);
        window.location.href = notificationTarget(item);
      }
    });

    if (document.body.dataset.notificationOutsideBound !== "true") {
      document.body.dataset.notificationOutsideBound = "true";
      document.addEventListener("click", (event) => {
        const currentWidget = event.target.closest("[data-notifications-widget]");
        if (currentWidget) return;
        document.querySelectorAll(".notifications-dropdown").forEach((dropdown) => {
          dropdown.hidden = true;
        });
        document.querySelectorAll(".notification-trigger[aria-expanded='true']").forEach((button) => {
          button.setAttribute("aria-expanded", "false");
        });
      });
    }

    if (!notificationState.timer) {
      notificationState.timer = window.setInterval(refreshNotifications, 15000);
    }

    if (document.body.dataset.notificationRefreshBound !== "true") {
      document.body.dataset.notificationRefreshBound = "true";
      window.addEventListener("medsecure:notifications-refresh", refreshNotifications);
    }

    refreshNotifications();
  }

  function ensureAIChatAssets() {
    if (!window.AuthGuard?.getUser?.()) return;

    if (!document.querySelector('link[href="/css/ai-chat.css"]')) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/css/ai-chat.css";
      document.head.appendChild(link);
    }

    if (!document.querySelector('script[src="/js/ai-chat.js"]')) {
      const script = document.createElement("script");
      script.src = "/js/ai-chat.js";
      script.defer = true;
      document.body.appendChild(script);
      return;
    }

    window.MedAIChat?.init?.();
  }

  function initLayout() {
    renderSidebar();
    setUserInfo();
    bindLogout();
    bindNavigation();
    bindGlobalSearch();
    ensureNotificationWidget();
    ensureAIChatAssets();

    if (window.lucide) {
      window.lucide.createIcons();
    }
  }

  window.MedLayout = {
    renderSidebar,
    init: initLayout
  };

  window.MedNotifications = {
    refresh: refreshNotifications,
    markRead: markNotificationRead,
    markAllRead: markAllNotificationsRead,
    delete: deleteNotification,
    targetFor: notificationTarget,
    formatDate: formatNotificationDate
  };

  document.addEventListener("DOMContentLoaded", initLayout);
  window.addEventListener("medsecure:settings", initLayout);
})();
