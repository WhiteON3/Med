(function () {
  const STORAGE_PREFIX = "medsecure.ai.chat.";
  const CONTEXT_PREFIX = "medsecure.ai.context.";

  let root = null;
  let messagesNode = null;
  let form = null;
  let input = null;
  let sendButton = null;
  let statusNode = null;
  let typingNode = null;
  let quickPromptsNode = null;
  let clearButton = null;
  let initialized = false;
  let isOpen = false;
  let isBusy = false;
  let status = { enabled: true, available: false };
  let context = {};

  function userKey() {
    const user = window.AuthGuard?.getUser?.();
    return user?.id ? String(user.id) : "guest";
  }

  function storageKey() {
    return `${STORAGE_PREFIX}${userKey()}`;
  }

  function contextKey() {
    return `${CONTEXT_PREFIX}${userKey()}`;
  }

  function escapeText(value) {
    return String(value ?? "");
  }

  function currentRole() {
    return window.AuthGuard?.getUser?.()?.role || localStorage.getItem("role") || "patient";
  }

  function placeholderForRole() {
    const role = currentRole();
    if (role === "doctor") return "Спросите про расписание, пациента или черновик...";
    if (role === "admin") return "Спросите про сводку, выручку или оплаты...";
    return "Спросите про запись, услуги или документы...";
  }

  function welcomeForRole() {
    const role = currentRole();
    if (role === "doctor") {
      return "Здравствуйте. Я помогу с вашим расписанием, пациентами, краткими сводками и черновиками медицинских текстов. Черновики не сохраняются без вашей проверки.";
    }
    if (role === "admin") {
      return "Здравствуйте. Я помогу со сводкой клиники, выручкой, оплатами, отменами и загрузкой врачей. Опасные действия выполняются только после подтверждения.";
    }
    return "Здравствуйте. Я могу помочь с услугами, записью, врачами, платежами, документами и общей медицинской информацией клиники.";
  }

  function quickPromptsForRole() {
    const role = currentRole();
    if (role === "doctor") {
      return [
        "Покажи моё расписание",
        "Кратко перескажи пациента",
        "Создай черновик заключения",
        "Помоги оформить рекомендации",
        "Покажи ближайшие приёмы"
      ];
    }
    if (role === "admin") {
      return [
        "Сводка за день",
        "Выручка за месяц",
        "Покажи неоплаченные платежи",
        "Кто из врачей перегружен?",
        "Покажи отменённые записи"
      ];
    }
    return [
      "Какие услуги мне доступны?",
      "Запиши меня к врачу",
      "Покажи мои записи",
      "Покажи мои платежи",
      "Объясни подготовку к процедуре"
    ];
  }

  function numberParam(params, name) {
    const value = Number(params.get(name));
    return Number.isInteger(value) && value > 0 ? value : null;
  }

  function collectPageContext() {
    const params = new URLSearchParams(window.location.search);
    const path = window.location.pathname;
    const id = numberParam(params, "id");
    return {
      path,
      patientId: numberParam(params, "patient_id") || numberParam(params, "patientId") || (path.includes("patient") && !path.includes("appointment") ? id : null),
      appointmentId: numberParam(params, "appointment_id") || numberParam(params, "appointmentId") || (path.includes("appointment") ? id : null),
      doctorId: numberParam(params, "doctor_id") || numberParam(params, "doctorId"),
      serviceId: numberParam(params, "service_id") || numberParam(params, "serviceId")
    };
  }

  function requestContext(override = null) {
    const base = override && typeof override === "object" ? override : context || {};
    return {
      ...base,
      page: collectPageContext()
    };
  }

  function loadMessages() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey()) || "[]");
      return Array.isArray(saved) ? saved.slice(-30) : [];
    } catch {
      return [];
    }
  }

  function saveMessages(items) {
    sessionStorage.setItem(storageKey(), JSON.stringify(items.slice(-30)));
  }

  function loadContext() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(contextKey()) || "{}");
      context = saved && typeof saved === "object" ? saved : {};
    } catch {
      context = {};
    }
  }

  function saveContext(nextContext) {
    context = nextContext && typeof nextContext === "object" ? nextContext : {};
    sessionStorage.setItem(contextKey(), JSON.stringify(context));
  }

  function createIcon(name) {
    const icon = document.createElement("i");
    icon.dataset.lucide = name;
    return icon;
  }

  function buildWidget() {
    const wrapper = document.createElement("div");
    wrapper.className = "ai-chat";
    wrapper.dataset.aiChat = "true";
    wrapper.innerHTML = `
      <button class="ai-chat-fab" type="button" aria-expanded="false" aria-label="Открыть AI-помощника">
        <i data-lucide="sparkles"></i>
        <span class="ai-chat-fab-label">AI</span>
        <span class="ai-chat-fab-status" aria-hidden="true"></span>
      </button>
      <section class="ai-chat-panel" aria-label="AI-помощник medsecure" hidden>
        <header class="ai-chat-header">
          <div class="ai-chat-title">
            <span class="ai-chat-orb"><i data-lucide="bot"></i></span>
            <span>
              <b>AI-помощник</b>
              <small data-ai-status>Проверяю Ollama...</small>
            </span>
          </div>
          <div class="ai-chat-header-actions">
            <button class="ai-chat-clear" type="button" aria-label="Очистить историю" title="Очистить историю">
              <i data-lucide="trash-2"></i>
            </button>
            <button class="ai-chat-close" type="button" aria-label="Закрыть AI-чат" title="Закрыть">
              <i data-lucide="x"></i>
            </button>
          </div>
        </header>
        <div class="ai-chat-messages" data-ai-messages></div>
        <div class="ai-chat-typing" data-ai-typing hidden>
          <b>AI печатает</b>
          <span></span><span></span><span></span>
        </div>
        <div class="ai-chat-prompts" data-ai-prompts></div>
        <form class="ai-chat-form" data-ai-form>
          <textarea data-ai-input rows="1" maxlength="1000" placeholder="Спросите про запись, услуги или документы..." aria-label="Сообщение AI-помощнику"></textarea>
          <button class="ai-chat-send" type="submit" aria-label="Отправить">
            <i data-lucide="send-horizontal"></i>
          </button>
        </form>
      </section>
    `;
    document.body.appendChild(wrapper);
    return wrapper;
  }

  function renderStatus() {
    if (!statusNode || !root) return;

    root.classList.toggle("is-ai-available", Boolean(status.available));
    root.classList.toggle("is-ai-loading", Boolean(status.installing || status.pulling));
    root.classList.toggle("is-ai-unavailable", !status.available);

    if (!status.enabled) {
      statusNode.textContent = "AI отключён";
    } else if (status.available) {
      statusNode.textContent = `Локально: ${status.model || "Ollama"}`;
    } else if (status.installing) {
      statusNode.textContent = "Устанавливаю Ollama...";
    } else if (status.pulling) {
      statusNode.textContent = "Скачиваю модель...";
    } else {
      statusNode.textContent = "Ollama недоступна";
    }

    if (input) {
      input.disabled = !status.available || isBusy;
      input.placeholder = status.available
        ? placeholderForRole()
        : "AI-помощник временно недоступен";
    }
    if (sendButton) sendButton.disabled = !status.available || isBusy;
  }

  async function refreshStatus(showMessage = false) {
    try {
      const response = await fetch("/ai/status");
      const payload = await response.json();
      status = payload || { enabled: true, available: false };
      renderStatus();

      if (showMessage && !status.available) {
        addMessage("assistant", status.message || "AI-помощник временно недоступен. Проверьте, запущена ли Ollama.");
      }
    } catch {
      status = { enabled: true, available: false, message: "AI-помощник временно недоступен" };
      renderStatus();
      if (showMessage) addMessage("assistant", "AI-помощник временно недоступен. Проверьте, запущена ли Ollama.");
    }
  }

  function renderMessages() {
    messagesNode.innerHTML = "";
    const items = loadMessages();

    if (!items.length) {
      addMessage("assistant", welcomeForRole(), [], false);
      return;
    }

    items.forEach((item) => appendMessage(item, false));
  }

  function appendMessage(item, persist = true) {
    const message = document.createElement("article");
    message.className = `ai-chat-message is-${item.role}`;

    const bubble = document.createElement("div");
    bubble.className = "ai-chat-bubble";
    bubble.textContent = escapeText(item.text);

    message.appendChild(bubble);

    if (Array.isArray(item.actions) && item.actions.length) {
      const actions = document.createElement("div");
      actions.className = "ai-chat-actions";

      item.actions.forEach((action) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ai-chat-action";
        if (action.dangerous) button.classList.add("is-dangerous");
        if (action.type === "navigate") button.classList.add("is-navigation");
        button.textContent = action.label || "Выбрать";
        button.addEventListener("click", () => handleAction(action));
        actions.appendChild(button);
      });

      message.appendChild(actions);
    }

    messagesNode.appendChild(message);
    messagesNode.scrollTop = messagesNode.scrollHeight;

    if (persist) {
      const items = loadMessages();
      items.push(item);
      saveMessages(items);
    }
  }

  function addMessage(role, text, actions = [], persist = true) {
    appendMessage({
      role,
      text,
      actions,
      createdAt: new Date().toISOString()
    }, persist);
  }

  function setBusy(nextBusy) {
    isBusy = nextBusy;
    if (typingNode) typingNode.hidden = !nextBusy;
    renderStatus();
  }

  function renderQuickPrompts() {
    if (!quickPromptsNode) return;
    quickPromptsNode.innerHTML = "";

    quickPromptsForRole().forEach((prompt) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ai-chat-prompt";
      button.textContent = prompt;
      button.addEventListener("click", () => sendMessage(prompt));
      quickPromptsNode.appendChild(button);
    });
  }

  function clearHistory() {
    sessionStorage.removeItem(storageKey());
    sessionStorage.removeItem(contextKey());
    saveContext({});
    renderMessages();
  }

  async function sendMessage(text, options = {}) {
    const message = String(text || "").trim();
    if (!message || isBusy) return;

    if (!options.silentUser) addMessage("user", message);
    setBusy(true);

    try {
      const response = await window.AuthGuard?.authFetch?.("/ai/chat", {
        method: "POST",
        body: JSON.stringify({
          message,
          context: requestContext(options.context)
        })
      });
      if (!response) return;

      const payload = await response.json();
      if (payload?.context) saveContext(payload.context);

      if (!response.ok) {
        addMessage("assistant", payload?.reply || payload?.error || "AI-помощник временно недоступен.");
        await refreshStatus(false);
        return;
      }

      addMessage("assistant", payload.reply || "Готово.", payload.actions || []);
    } catch (err) {
      addMessage("assistant", err.message || "AI-помощник временно недоступен.");
    } finally {
      setBusy(false);
    }
  }

  function handleAction(action) {
    if ((action.type === "confirm_appointment" || action.type === "confirm_action") && action.payload) {
      showConfirmCard(action);
      return;
    }

    if (action.type === "execute_confirmed_action" && action.payload) {
      const pendingContext = { pendingAction: action.payload };
      saveContext(pendingContext);
      sendMessage(`Подтверждаю: ${action.summary || action.label}`, {
        context: pendingContext
      });
      return;
    }

    if (action.type === "cancel_pending") {
      saveContext({});
      addMessage("assistant", "Действие отменено. Я ничего не изменил.");
      return;
    }

    if (action.type === "navigate" && action.href) {
      window.location.href = action.href;
      return;
    }

    if (action.message) {
      sendMessage(action.message);
    }
  }

  function showConfirmCard(action) {
    const pending = action.payload;
    const details = formatConfirmDetails(pending);
    addMessage("assistant", [
      "Проверьте действие перед выполнением.",
      details,
      "Я выполню его только после подтверждения."
    ].filter(Boolean).join("\n\n"), [
      {
        type: "execute_confirmed_action",
        label: action.type === "confirm_appointment" ? "Подтвердить запись" : "Подтвердить",
        dangerous: true,
        summary: action.summary || pending.summary,
        payload: pending
      },
      {
        type: "cancel_pending",
        label: action.type === "confirm_appointment" ? "Отмена" : "Не выполнять"
      }
    ]);
  }

  function formatConfirmDetails(pending) {
    const display = pending?.display || {};
    const payload = pending?.payload || {};

    if (pending?.type === "createAppointment") {
      const price = display.price
        ? `${Number(display.price).toLocaleString("ru-RU")} ${display.currency === "RUB" ? "₽" : display.currency || "RUB"}`
        : "уточняется";
      return [
        `Услуга: ${display.service || `#${payload.service_id || "—"}`}`,
        `Врач: ${display.doctor || `#${payload.doctor_id || "—"}`}`,
        `Дата: ${display.date || payload.date || "—"}`,
        `Время: ${display.time || payload.time || "—"}`,
        `Цена: ${price}`,
        display.duration ? `Длительность: ${display.duration} мин` : ""
      ].filter(Boolean).join("\n");
    }

    if (pending?.type === "cancelAppointment") {
      return [
        `Запись: #${payload.appointment_id || payload.appointmentId || "—"}`,
        "Последствия: запись станет cancelled, связанные ожидающие платежи будут обновлены, если это настроено."
      ].join("\n");
    }

    if (pending?.type === "saveConclusionDraft") {
      return [
        `Пациент: #${payload.patient_id || "—"}`,
        payload.appointment_id ? `Приём: #${payload.appointment_id}` : "",
        "Документ сохранится в статусе draft. Врач должен проверить текст перед выдачей."
      ].filter(Boolean).join("\n");
    }

    return pending?.summary || "";
  }

  function bindEvents() {
    const fab = root.querySelector(".ai-chat-fab");
    const panel = root.querySelector(".ai-chat-panel");
    const close = root.querySelector(".ai-chat-close");

    fab.addEventListener("click", async () => {
      isOpen = !isOpen;
      panel.hidden = !isOpen;
      fab.setAttribute("aria-expanded", String(isOpen));
      root.classList.toggle("is-open", isOpen);
      if (isOpen) {
        await refreshStatus(true);
        input?.focus();
      }
    });

    close.addEventListener("click", () => {
      isOpen = false;
      panel.hidden = true;
      fab.setAttribute("aria-expanded", "false");
      root.classList.remove("is-open");
    });

    clearButton?.addEventListener("click", clearHistory);

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = input.value.trim();
      input.value = "";
      await sendMessage(text);
    });

    input.addEventListener("input", () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(input.scrollHeight, 96)}px`;
    });
  }

  function init() {
    if (initialized) return;
    if (!window.AuthGuard?.getUser?.()) return;

    root = document.querySelector("[data-ai-chat]") || buildWidget();
    messagesNode = root.querySelector("[data-ai-messages]");
    form = root.querySelector("[data-ai-form]");
    input = root.querySelector("[data-ai-input]");
    sendButton = root.querySelector(".ai-chat-send");
    statusNode = root.querySelector("[data-ai-status]");
    typingNode = root.querySelector("[data-ai-typing]");
    quickPromptsNode = root.querySelector("[data-ai-prompts]");
    clearButton = root.querySelector(".ai-chat-clear");

    loadContext();
    renderMessages();
    renderQuickPrompts();
    bindEvents();
    refreshStatus(false);

    if (window.lucide) window.lucide.createIcons();
    initialized = true;
  }

  window.MedAIChat = { init };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
