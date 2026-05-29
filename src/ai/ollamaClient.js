const { execFile, spawn } = require("child_process");

const DEFAULT_BASE_URL = "http://localhost:11434";
const DEFAULT_MODEL = "llama3";
const FALLBACK_MODELS = ["llama3", "llama3.2", "mistral", "phi3"];

let setupPromise = null;
let serveProcess = null;

const state = {
  enabled: envBool("AI_ENABLED", true),
  available: false,
  installing: false,
  pulling: false,
  model: process.env.OLLAMA_MODEL || DEFAULT_MODEL,
  baseUrl: process.env.OLLAMA_BASE_URL || DEFAULT_BASE_URL,
  message: "AI ещё не проверен",
  lastCheckedAt: null,
  lastError: null
};

function envBool(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === "") return fallback;
  return !["0", "false", "off", "no"].includes(String(value).toLowerCase());
}

function config() {
  return {
    enabled: envBool("AI_ENABLED", true),
    autoSetup: envBool("AI_AUTO_SETUP", true),
    autoInstall: envBool("AI_AUTO_INSTALL", true),
    autoPull: envBool("AI_AUTO_PULL", true),
    baseUrl: (process.env.OLLAMA_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    model: process.env.OLLAMA_MODEL || state.model || DEFAULT_MODEL,
    timeoutMs: Number(process.env.OLLAMA_TIMEOUT_MS || 90000),
    setupTimeoutMs: Number(process.env.OLLAMA_SETUP_TIMEOUT_MS || 30 * 60 * 1000)
  };
}

function updateState(patch = {}) {
  Object.assign(state, patch, {
    enabled: config().enabled,
    baseUrl: config().baseUrl,
    model: patch.model || state.model || config().model,
    lastCheckedAt: new Date().toISOString()
  });
  return getAIStatus();
}

function getAIStatus() {
  return {
    enabled: Boolean(state.enabled),
    available: Boolean(state.available),
    installing: Boolean(state.installing),
    pulling: Boolean(state.pulling),
    model: state.model || config().model,
    baseUrl: state.baseUrl || config().baseUrl,
    message: state.message,
    lastCheckedAt: state.lastCheckedAt,
    lastError: state.lastError
  };
}

function createAIError(code, message, status = 503) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.publicMessage = message;
  return error;
}

function execFilePromise(command, args = [], options = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, {
      timeout: options.timeout || 30000,
      maxBuffer: options.maxBuffer || 1024 * 1024
    }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve({ stdout, stderr });
    });

    child.on("error", reject);
  });
}

async function commandExists(command) {
  try {
    await execFilePromise(command, ["--version"], { timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}

async function installOllamaIfPossible() {
  const cfg = config();
  if (!cfg.autoInstall) {
    throw createAIError("OLLAMA_NOT_INSTALLED", "Ollama не установлена. Установите Ollama и запустите сервер.");
  }

  if (process.platform !== "darwin") {
    throw createAIError("OLLAMA_NOT_INSTALLED", "Ollama не установлена. Автоустановка поддержана только для macOS.");
  }

  const hasBrew = await commandExists("brew");
  if (!hasBrew) {
    throw createAIError(
      "HOMEBREW_NOT_FOUND",
      "Homebrew не найден. Установите Homebrew или Ollama вручную с официального сайта."
    );
  }

  updateState({
    installing: true,
    available: false,
    message: "Ollama устанавливается через Homebrew"
  });

  await execFilePromise("brew", ["install", "ollama"], {
    timeout: cfg.setupTimeoutMs,
    maxBuffer: 8 * 1024 * 1024
  });

  updateState({
    installing: false,
    message: "Ollama установлена"
  });
}

async function fetchOllama(path, options = {}) {
  const cfg = config();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || cfg.timeoutMs);

  try {
    const response = await fetch(`${cfg.baseUrl}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });

    const text = await response.text();
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = text;
    }

    if (!response.ok) {
      const message = payload?.error || payload?.message || `Ollama вернула HTTP ${response.status}`;
      const code = /not\s+found|model/i.test(message) ? "OLLAMA_MODEL_NOT_FOUND" : "OLLAMA_ERROR";
      throw createAIError(code, message, response.status);
    }

    return payload;
  } catch (err) {
    if (err.name === "AbortError") {
      throw createAIError("OLLAMA_TIMEOUT", "AI-помощник отвечает слишком долго. Попробуйте ещё раз.");
    }

    if (err.code && err.publicMessage) throw err;
    throw createAIError("OLLAMA_UNAVAILABLE", "Ollama недоступна");
  } finally {
    clearTimeout(timeout);
  }
}

async function checkOllamaStatus() {
  const cfg = config();
  state.enabled = cfg.enabled;
  state.baseUrl = cfg.baseUrl;
  state.model = cfg.model;

  if (!cfg.enabled) {
    return updateState({
      available: false,
      installing: false,
      pulling: false,
      message: "AI отключён через AI_ENABLED=false",
      lastError: null
    });
  }

  try {
    const tags = await fetchOllama("/api/tags", { method: "GET", timeoutMs: 5000 });
    const models = Array.isArray(tags?.models) ? tags.models : [];
    const modelAvailable = models.some((item) => {
      const name = String(item.name || "");
      return name === cfg.model || name.startsWith(`${cfg.model}:`);
    });

    return updateState({
      available: modelAvailable,
      installing: false,
      pulling: false,
      message: modelAvailable ? "Ollama доступна" : `Модель ${cfg.model} не найдена`,
      lastError: modelAvailable ? null : "model_not_found"
    });
  } catch (err) {
    return updateState({
      available: false,
      installing: false,
      pulling: false,
      message: err.publicMessage || "Ollama недоступна",
      lastError: err.code || err.message
    });
  }
}

async function waitForOllama(timeoutMs = 30000) {
  const startedAt = Date.now();
  let lastStatus = null;

  while (Date.now() - startedAt < timeoutMs) {
    lastStatus = await checkOllamaStatus();
    if (lastStatus.message !== "Ollama недоступна" && lastStatus.lastError !== "OLLAMA_UNAVAILABLE") {
      return lastStatus;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  return lastStatus || getAIStatus();
}

async function startOllamaServer() {
  if (serveProcess) return;
  if (!(await commandExists("ollama"))) return;

  serveProcess = spawn("ollama", ["serve"], {
    detached: true,
    stdio: "ignore"
  });
  serveProcess.unref();
}

async function listModels() {
  const tags = await fetchOllama("/api/tags", { method: "GET", timeoutMs: 10000 });
  return Array.isArray(tags?.models) ? tags.models.map((item) => String(item.name || "")) : [];
}

function hasModel(models, model) {
  return models.some((name) => name === model || name.startsWith(`${model}:`));
}

async function pullModel(model) {
  const cfg = config();
  updateState({
    available: false,
    pulling: true,
    model,
    message: `Скачивается модель Ollama: ${model}`
  });

  await execFilePromise("ollama", ["pull", model], {
    timeout: cfg.setupTimeoutMs,
    maxBuffer: 16 * 1024 * 1024
  });
}

async function ensureModel() {
  const cfg = config();
  let models = await listModels();

  if (hasModel(models, cfg.model)) {
    updateState({ model: cfg.model, pulling: false, message: "Модель Ollama найдена" });
    return cfg.model;
  }

  if (!cfg.autoPull) {
    throw createAIError(
      "OLLAMA_MODEL_NOT_FOUND",
      `Модель Ollama не найдена. Скачайте модель командой ollama pull ${cfg.model}.`
    );
  }

  const candidates = Array.from(new Set([cfg.model, ...FALLBACK_MODELS]));
  let lastError = null;

  for (const candidate of candidates) {
    try {
      await pullModel(candidate);
      models = await listModels();
      if (hasModel(models, candidate)) {
        process.env.OLLAMA_MODEL = candidate;
        updateState({
          model: candidate,
          pulling: false,
          message: `Модель ${candidate} готова`
        });
        return candidate;
      }
    } catch (err) {
      lastError = err;
      updateState({
        pulling: false,
        message: `Не удалось скачать модель ${candidate}`,
        lastError: err.message
      });
    }
  }

  throw createAIError(
    "OLLAMA_MODEL_PULL_FAILED",
    lastError?.message || `Модель Ollama не найдена. Скачайте модель командой ollama pull ${cfg.model}.`
  );
}

async function ensureOllamaReady() {
  if (setupPromise) return setupPromise;

  setupPromise = (async () => {
    const cfg = config();
    if (!cfg.enabled) return checkOllamaStatus();

    try {
      if (!(await commandExists("ollama"))) {
        await installOllamaIfPossible();
      }

      let status = await checkOllamaStatus();
      if (status.lastError === "OLLAMA_UNAVAILABLE" || status.message === "Ollama недоступна") {
        await startOllamaServer();
        status = await waitForOllama(30000);
      }

      if (status.lastError === "OLLAMA_UNAVAILABLE" || status.message === "Ollama недоступна") {
        return updateState({
          available: false,
          message: "Ollama недоступна",
          lastError: "OLLAMA_UNAVAILABLE"
        });
      }

      const model = await ensureModel();
      await callOllama("Ответь одним коротким словом: готов.");

      return updateState({
        available: true,
        installing: false,
        pulling: false,
        model,
        message: "Ollama доступна"
      });
    } catch (err) {
      return updateState({
        available: false,
        installing: false,
        pulling: false,
        message: err.publicMessage || err.message || "Ollama недоступна",
        lastError: err.code || err.message
      });
    } finally {
      setupPromise = null;
    }
  })();

  return setupPromise;
}

function initializeAI() {
  const cfg = config();
  if (!cfg.enabled) {
    updateState({
      available: false,
      message: "AI отключён через AI_ENABLED=false"
    });
    return Promise.resolve(getAIStatus());
  }

  if (!cfg.autoSetup) {
    return checkOllamaStatus();
  }

  return ensureOllamaReady().catch((err) => {
    updateState({
      available: false,
      installing: false,
      pulling: false,
      message: err.publicMessage || err.message || "Ollama недоступна",
      lastError: err.code || err.message
    });
    return getAIStatus();
  });
}

async function generateAIResponse(messages = [], options = {}) {
  const cfg = config();
  if (!cfg.enabled) {
    throw createAIError("AI_DISABLED", "AI-помощник отключён.");
  }

  const status = await checkOllamaStatus();
  if (!status.available) {
    const message = status.lastError === "model_not_found"
      ? `Модель Ollama не найдена. Скачайте модель командой ollama pull ${cfg.model}.`
      : "AI-помощник временно недоступен. Проверьте, запущена ли Ollama.";
    throw createAIError(status.lastError || "OLLAMA_UNAVAILABLE", message);
  }

  const payload = await fetchOllama("/api/chat", {
    method: "POST",
    timeoutMs: options.timeoutMs || cfg.timeoutMs,
    body: JSON.stringify({
      model: cfg.model,
      messages,
      stream: false,
      options: {
        temperature: 0.2,
        top_p: 0.85
      }
    })
  });

  const reply = payload?.message?.content || payload?.response || "";
  if (!reply) {
    throw createAIError("OLLAMA_EMPTY_RESPONSE", "AI-помощник не вернул ответ.");
  }

  updateState({ available: true, message: "Ollama доступна", lastError: null });
  return reply;
}

async function callOllama(prompt) {
  const cfg = config();
  const payload = await fetchOllama("/api/generate", {
    method: "POST",
    timeoutMs: cfg.timeoutMs,
    body: JSON.stringify({
      model: cfg.model,
      prompt,
      stream: false,
      options: {
        temperature: 0.1,
        top_p: 0.8
      }
    })
  });

  return payload?.response || "";
}

module.exports = {
  callOllama,
  checkOllamaStatus,
  generateAIResponse,
  getAIStatus,
  initializeAI,
  ensureOllamaReady
};
