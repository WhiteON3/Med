(function () {
  const STORAGE_KEY = "medsecure.settings";

  const defaults = {
    clinicName: "WHITE-ONE",
    clinicSubtitle: "медицинская клиника",
    adminName: "Администратор",
    theme: "light",
    accent: "#2f8cff",
    currency: "RUB"
  };

  function getSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      const theme = localStorage.getItem("medsecure.theme") || saved.theme || defaults.theme;
      return { ...defaults, ...saved, theme };
    } catch {
      return { ...defaults };
    }
  }

  function saveSettings(nextSettings) {
    const settings = { ...getSettings(), ...nextSettings };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    applySettings(settings);
    if (window.MedTheme && settings.theme) {
      window.MedTheme.set(settings.theme);
    }
    window.dispatchEvent(new CustomEvent("medsecure:settings", { detail: settings }));
    return settings;
  }

  function getTokenPayload() {
    return window.AuthGuard?.getUser?.() || null;
  }

  function isAdminPage() {
    const path = window.location.pathname;
    return !path.startsWith("/patient-") && !path.startsWith("/doctor-") && !path.startsWith("/patient/");
  }

  function applySettings(settings = getSettings()) {
    if (window.MedTheme && settings.theme) {
      window.MedTheme.apply(settings.theme);
    } else {
      document.documentElement.dataset.theme = settings.theme || "light";
      document.documentElement.style.colorScheme = settings.theme || "light";
    }
    document.documentElement.style.setProperty("--app-accent", settings.accent || defaults.accent);
    document.documentElement.style.setProperty("--green", settings.accent || defaults.accent);

    const logoTitle = document.querySelector(".logo h2, h2.logo");
    if (logoTitle) logoTitle.textContent = settings.clinicName || defaults.clinicName;

    const logoSubtitle = document.querySelector(".logo span");
    if (logoSubtitle) logoSubtitle.textContent = settings.clinicSubtitle || defaults.clinicSubtitle;

    const payload = getTokenPayload();
    const userName = document.getElementById("userName");
    const userEmail = document.getElementById("userEmail") || document.querySelector(".user span");

    if (userName && isAdminPage()) {
      userName.textContent = settings.adminName || defaults.adminName;
    }

    if (userEmail && payload?.email) {
      userEmail.textContent = payload.email;
    }

    const currentPath = window.location.pathname;
    document.querySelectorAll(".menu-item").forEach((link) => {
      const href = link.getAttribute("href");
      if (!href || href === "#") return;
      link.classList.toggle("active", new URL(link.href).pathname === currentPath);
    });

    const logoutBtn = document.getElementById("logout");
    if (logoutBtn && !logoutBtn.dataset.settingsBound) {
      logoutBtn.dataset.settingsBound = "true";
      logoutBtn.addEventListener("click", () => {
        localStorage.removeItem("token");
        localStorage.removeItem("role");
        localStorage.removeItem("user");
        window.location.href = "/login.html";
      });
    }
  }

  function navigate(url) {
    const page = document.getElementById("pageContent") || document.querySelector(".main") || document.querySelector(".content");

    if (!page) {
      window.location.href = url;
      return;
    }

    page.classList.add("page-leave");
    setTimeout(() => {
      window.location.href = url;
    }, 170);
  }

  function bindNavigation() {
    if (document.body.dataset.navigationBound) return;
    document.body.dataset.navigationBound = "true";

    document.addEventListener("click", (e) => {
      const target = e.target.closest("[data-href]");
      if (!target) return;

      const url = target.getAttribute("data-href");
      if (!url) return;

      e.preventDefault();
      navigate(url);
    });
  }

  function formatCurrency(value) {
    const settings = getSettings();
    const currency = settings.currency || defaults.currency;

    return Number(value || 0).toLocaleString("ru-RU", {
      style: "currency",
      currency,
      maximumFractionDigits: 0
    });
  }

  window.MedSettings = {
    defaults,
    get: getSettings,
    save: saveSettings,
    apply: applySettings,
    formatCurrency,
    navigate
  };

  applySettings();
  document.addEventListener("DOMContentLoaded", () => {
    applySettings();
    bindNavigation();
  });
})();
