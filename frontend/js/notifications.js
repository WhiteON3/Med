(function () {
  "use strict";

  const typeLabels = {
    appointment_created: "Запись создана",
    appointment_cancelled: "Запись отменена",
    appointment_completed: "Приём завершён",
    new_payment: "Новый платёж",
    payment_paid: "Платёж оплачен",
    payment_cancelled: "Платёж отменён",
    doctor_new_appointment: "Новая запись",
    system_notification: "Система"
  };

  const typeIcons = {
    appointment_created: "calendar-check",
    appointment_cancelled: "calendar-x",
    appointment_completed: "badge-check",
    new_payment: "receipt",
    payment_paid: "credit-card",
    payment_cancelled: "receipt-text",
    doctor_new_appointment: "user-round-plus",
    system_notification: "info"
  };

  const state = {
    notifications: [],
    loading: true,
    timer: null
  };

  let els = {};

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.AuthGuard?.requireAuth?.()) return;

    const user = window.AuthGuard.getUser() || {};
    document.body.dataset.sidebarRole = user.role || localStorage.getItem("role") || "patient";

    cacheElements();
    setUserInfo(user);
    bindEvents();
    loadNotifications();
    state.timer = window.setInterval(loadNotifications, 15000);
  });

  function cacheElements() {
    els = {
      list: document.getElementById("notificationsList"),
      unread: document.getElementById("notificationsUnreadCount"),
      total: document.getElementById("notificationsTotalCount"),
      last: document.getElementById("notificationsLastTime"),
      markAll: document.getElementById("markAllNotificationsBtn"),
      refresh: document.getElementById("refreshNotificationsBtn")
    };
  }

  function setUserInfo(user) {
    const userName = document.getElementById("userName");
    const userEmail = document.getElementById("userEmail");
    if (userName) userName.textContent = user.name || user.email || "Пользователь";
    if (userEmail) userEmail.textContent = user.email || "";
  }

  function bindEvents() {
    els.refresh?.addEventListener("click", () => loadNotifications({ toast: true }));
    els.markAll?.addEventListener("click", markAllRead);

    els.list?.addEventListener("click", async (event) => {
      const readButton = event.target.closest("[data-notification-read]");
      const deleteButton = event.target.closest("[data-notification-delete]");
      const card = event.target.closest("[data-notification-id]");

      if (readButton) {
        event.preventDefault();
        event.stopPropagation();
        await markRead(readButton.dataset.notificationRead);
        return;
      }

      if (deleteButton) {
        event.preventDefault();
        event.stopPropagation();
        await deleteNotification(deleteButton.dataset.notificationDelete);
        return;
      }

      if (card) {
        const item = findNotification(card.dataset.notificationId);
        if (item) await openNotification(item);
      }
    });

    els.list?.addEventListener("keydown", async (event) => {
      if (!["Enter", " "].includes(event.key)) return;
      const card = event.target.closest("[data-notification-id]");
      if (!card) return;

      event.preventDefault();
      const item = findNotification(card.dataset.notificationId);
      if (item) await openNotification(item);
    });

    window.addEventListener("medsecure:notifications", (event) => {
      if (state.loading || !Array.isArray(state.notifications)) return;
      const count = Number(event.detail?.count);
      if (count === 0 && state.notifications.some((item) => !item.is_read)) {
        state.notifications = state.notifications.map((item) => ({ ...item, is_read: true }));
        renderNotifications(0);
      }
    });
  }

  async function api(url, options = {}) {
    const response = await window.AuthGuard.authFetch(url, options);
    if (!response) return null;

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json")
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const error = new Error(payload?.error || "Ошибка запроса");
      error.status = response.status;
      throw error;
    }

    return payload;
  }

  async function loadNotifications(options = {}) {
    if (!els.list) return;

    if (state.loading) renderSkeleton();

    try {
      const [notifications, unread] = await Promise.all([
        api("/notifications?limit=100"),
        api("/notifications/unread?limit=5")
      ]);

      state.notifications = Array.isArray(notifications) ? notifications : [];
      state.loading = false;
      renderNotifications(Number(unread?.count || 0));
      window.dispatchEvent(new CustomEvent("medsecure:notifications-refresh"));

      if (options.toast) {
        window.MedUI?.showToast?.("Уведомления обновлены", "success");
      }
    } catch (err) {
      state.loading = false;
      renderError(err.message || "Не удалось загрузить уведомления");
    }
  }

  function renderSkeleton() {
    clearNode(els.list);
    for (let i = 0; i < 5; i += 1) {
      const row = document.createElement("div");
      row.className = "notification-skeleton";
      row.innerHTML = `
        <span class="skel-icon"></span>
        <span class="skel-lines">
          <span></span>
          <span></span>
          <span></span>
        </span>
        <span></span>
      `;
      els.list.appendChild(row);
    }
  }

  function renderNotifications(unreadCount) {
    clearNode(els.list);
    const notifications = state.notifications;
    const unread = Number.isFinite(unreadCount)
      ? unreadCount
      : notifications.filter((item) => !item.is_read).length;

    els.unread.textContent = String(unread);
    els.total.textContent = String(notifications.length);
    els.last.textContent = notifications[0]?.created_at
      ? shortDate(notifications[0].created_at)
      : "—";
    if (els.markAll) els.markAll.disabled = unread <= 0;

    if (!notifications.length) {
      renderEmpty();
      refreshIcons();
      return;
    }

    notifications.forEach((item) => {
      els.list.appendChild(createNotificationCard(item));
    });

    refreshIcons();
  }

  function createNotificationCard(item) {
    const type = item.type || "system_notification";
    const card = document.createElement("article");
    card.className = `notification-card notification-${type} ${item.is_read ? "" : "is-unread"}`;
    card.dataset.notificationId = String(item.id);
    card.tabIndex = 0;

    const icon = document.createElement("span");
    icon.className = "notification-type-icon";
    icon.innerHTML = `<i data-lucide="${typeIcons[type] || typeIcons.system_notification}"></i>`;

    const copy = document.createElement("div");
    copy.className = "notification-card-copy";

    const title = document.createElement("h2");
    title.textContent = item.title || "Уведомление";

    const message = document.createElement("p");
    message.textContent = item.message || "";

    const meta = document.createElement("div");
    meta.className = "notification-card-meta";

    const typeNode = document.createElement("span");
    typeNode.textContent = typeLabels[type] || typeLabels.system_notification;

    const timeNode = document.createElement("span");
    timeNode.textContent = formatDate(item.created_at);

    meta.append(typeNode, timeNode);
    copy.append(title, message, meta);

    const actions = document.createElement("div");
    actions.className = "notification-actions";

    if (!item.is_read) {
      const read = document.createElement("button");
      read.className = "notification-icon-btn";
      read.type = "button";
      read.title = "Прочитать";
      read.dataset.notificationRead = String(item.id);
      read.innerHTML = '<i data-lucide="check"></i>';
      actions.appendChild(read);
    }

    const remove = document.createElement("button");
    remove.className = "notification-icon-btn is-danger";
    remove.type = "button";
    remove.title = "Удалить";
    remove.dataset.notificationDelete = String(item.id);
    remove.innerHTML = '<i data-lucide="trash-2"></i>';
    actions.appendChild(remove);

    card.append(icon, copy, actions);
    return card;
  }

  function renderEmpty() {
    const empty = document.createElement("section");
    empty.className = "card notifications-empty";

    const icon = document.createElement("i");
    icon.dataset.lucide = "bell-off";

    const title = document.createElement("h2");
    title.textContent = "Уведомлений пока нет";

    const text = document.createElement("p");
    text.textContent = "Когда появятся записи, оплаты или системные события, они будут здесь.";

    empty.append(icon, title, text);
    els.list.appendChild(empty);
  }

  function renderError(message) {
    clearNode(els.list);
    const error = document.createElement("section");
    error.className = "card notifications-empty";

    const icon = document.createElement("i");
    icon.dataset.lucide = "circle-alert";

    const title = document.createElement("h2");
    title.textContent = "Не удалось загрузить";

    const text = document.createElement("p");
    text.textContent = message;

    error.append(icon, title, text);
    els.list.appendChild(error);
    refreshIcons();
  }

  async function markRead(id) {
    const button = els.list?.querySelector(`[data-notification-read="${cssEscape(id)}"]`);
    window.MedUI?.setButtonLoading?.(button, true, "");

    try {
      await api(`/notifications/${encodeURIComponent(id)}/read`, { method: "PUT" });
      await loadNotifications();
    } catch (err) {
      window.MedUI?.showToast?.(err.message || "Не удалось прочитать уведомление", "error");
      window.MedUI?.setButtonLoading?.(button, false);
    }
  }

  async function markAllRead() {
    window.MedUI?.setButtonLoading?.(els.markAll, true, "Готовлю...");

    try {
      await api("/notifications/read-all", { method: "PUT" });
      await loadNotifications();
      window.MedUI?.showToast?.("Все уведомления прочитаны", "success");
    } catch (err) {
      window.MedUI?.showToast?.(err.message || "Не удалось обновить уведомления", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(els.markAll, false);
    }
  }

  async function deleteNotification(id) {
    try {
      await api(`/notifications/${encodeURIComponent(id)}`, { method: "DELETE" });
      await loadNotifications();
      window.MedUI?.showToast?.("Уведомление удалено", "success");
    } catch (err) {
      window.MedUI?.showToast?.(err.message || "Не удалось удалить уведомление", "error");
    }
  }

  async function openNotification(item) {
    if (!item.is_read) {
      await api(`/notifications/${encodeURIComponent(item.id)}/read`, { method: "PUT" });
    }

    const target = window.MedNotifications?.targetFor?.(item) || targetFor(item);
    if (target && target !== "/notifications.html") {
      window.location.href = target;
      return;
    }

    await loadNotifications();
  }

  function targetFor(item) {
    if (!item?.entity_id) return "/notifications.html";
    if (item.entity_type === "appointment") return `/appointment-details.html?id=${encodeURIComponent(item.entity_id)}`;
    if (item.entity_type === "payment") return `/payment-details.html?id=${encodeURIComponent(item.entity_id)}`;
    return "/notifications.html";
  }

  function findNotification(id) {
    return state.notifications.find((item) => String(item.id) === String(id));
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(String(value).includes("T") ? value : `${value}Z`);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function shortDate(value) {
    if (!value) return "—";
    const date = new Date(String(value).includes("T") ? value : `${value}Z`);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "short"
    });
  }

  function clearNode(node) {
    while (node?.firstChild) node.removeChild(node.firstChild);
  }

  function cssEscape(value) {
    return window.CSS?.escape ? window.CSS.escape(String(value)) : String(value).replace(/"/g, '\\"');
  }

  function refreshIcons() {
    if (window.lucide) window.lucide.createIcons();
  }
})();
