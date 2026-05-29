(function () {
  const THEME_KEY = "medsecure.theme";
  const SETTINGS_KEY = "medsecure.settings";
  const THEMES = ["light", "dark"];

  function normalize(theme) {
    return THEMES.includes(theme) ? theme : "light";
  }

  function readSettings() {
    try {
      return JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    } catch {
      return {};
    }
  }

  function writeSettingsTheme(theme) {
    const settings = readSettings();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, theme }));
  }

  function getTheme() {
    const direct = localStorage.getItem(THEME_KEY);
    if (direct) return normalize(direct);
    return normalize(readSettings().theme);
  }

  function paintMeta(theme) {
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "theme-color");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", theme === "dark" ? "#07111f" : "#f6fbff");
  }

  function refreshControls(theme) {
    document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
      const isDark = theme === "dark";
      button.setAttribute("aria-label", isDark ? "Включить светлую тему" : "Включить тёмную тему");
      button.setAttribute("title", isDark ? "Светлая тема" : "Тёмная тема");
      button.innerHTML = `
        <i data-lucide="${isDark ? "sun" : "moon"}"></i>
        <span class="theme-toggle-text">${isDark ? "Светлая" : "Тёмная"}</span>
      `;
    });

    document.querySelectorAll("[data-theme-option]").forEach((option) => {
      option.classList.toggle("active", option.dataset.themeOption === theme);
    });

    document.querySelectorAll('input[name="themeChoice"]').forEach((input) => {
      input.checked = input.value === theme;
    });

    const select = document.getElementById("themeSelect");
    if (select && select.value !== theme) select.value = theme;

    if (window.lucide) window.lucide.createIcons();
  }

  function applyTheme(nextTheme) {
    const theme = normalize(nextTheme);
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    paintMeta(theme);
    refreshControls(theme);
    return theme;
  }

  function setTheme(nextTheme, options = {}) {
    const theme = applyTheme(nextTheme);
    if (options.persist !== false) {
      localStorage.setItem(THEME_KEY, theme);
      writeSettingsTheme(theme);
      window.dispatchEvent(new CustomEvent("medsecure:theme", { detail: { theme } }));
      window.dispatchEvent(new CustomEvent("medsecure:settings", { detail: readSettings() }));
    }
    return theme;
  }

  function toggleTheme() {
    return setTheme(getTheme() === "dark" ? "light" : "dark");
  }

  function createTopbarSearch(topbar) {
    if (!topbar || topbar.querySelector(".topbar-search")) return;

    const search = document.createElement("label");
    search.className = "topbar-search";
    search.innerHTML = `
      <i data-lucide="search"></i>
      <input data-global-search-input type="search" placeholder="Поиск по сайту..." aria-label="Глобальный поиск" autocomplete="off">
      <span class="topbar-search-spinner" data-global-search-spinner hidden></span>
      <kbd>⌘K</kbd>
      <div class="global-search-panel" data-global-search-panel hidden></div>
    `;

    const rightSide = topbar.querySelector(".top-right, .right");
    topbar.insertBefore(search, rightSide || topbar.firstChild);
  }

  function createTopbarToggle() {
    const topbar = document.querySelector(".topbar");
    createTopbarSearch(topbar);

    if (document.querySelector("[data-theme-toggle]")) return;

    const host =
      topbar?.querySelector(".top-right, .right") ||
      topbar ||
      document.querySelector(".page-top");

    if (!host) return;

    const button = document.createElement("button");
    button.className = "btn icon-btn theme-toggle";
    button.type = "button";
    button.dataset.themeToggle = "true";
    button.addEventListener("click", toggleTheme);

    const user = host.querySelector(".user, .user-pill");
    if (user) {
      host.insertBefore(button, user);
    } else {
      host.appendChild(button);
    }
  }

  function bindThemeInputs() {
    document.addEventListener("click", (event) => {
      const option = event.target.closest("[data-theme-option]");
      if (!option) return;
      const theme = normalize(option.dataset.themeOption);
      setTheme(theme);
    });

    document.addEventListener("change", (event) => {
      const target = event.target;
      if (!target) return;

      if (target.matches('input[name="themeChoice"]')) {
        setTheme(target.value);
      }

      if (target.matches("#themeSelect")) {
        setTheme(target.value);
      }
    });
  }

  window.MedTheme = {
    get: getTheme,
    apply: applyTheme,
    set: setTheme,
    toggle: toggleTheme
  };

  applyTheme(getTheme());

  document.addEventListener("DOMContentLoaded", () => {
    createTopbarToggle();
    bindThemeInputs();
    refreshControls(getTheme());
  });
})();
