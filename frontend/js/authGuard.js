(function () {
  const VALID_ROLES = new Set(["admin", "doctor", "patient"]);
  const ROLE_HOME = {
    admin: "/dashboard.html",
    doctor: "/doctor-dashboard.html",
    patient: "/patient-dashboard.html"
  };

  function parseJwt(token) {
    try {
      const payload = token.split(".")[1];
      const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
      const padded = base64.padEnd(base64.length + ((4 - base64.length % 4) % 4), "=");
      const json = decodeURIComponent(
        atob(padded)
          .split("")
          .map((char) => `%${char.charCodeAt(0).toString(16).padStart(2, "0")}`)
          .join("")
      );

      return JSON.parse(json);
    } catch {
      try {
        const payload = token.split(".")[1];
        const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
        const padded = base64.padEnd(base64.length + ((4 - base64.length % 4) % 4), "=");
        return JSON.parse(atob(padded));
      } catch {
        return null;
      }
    }
  }

  function clearAuth() {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    localStorage.removeItem("user");
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith("medsecure.ai.chat.") || key.startsWith("medsecure.ai.context."))
      .forEach((key) => sessionStorage.removeItem(key));
  }

  function loginPath() {
    return "/login.html";
  }

  function safeReplace(url) {
    if (window.location.pathname !== url) {
      window.location.replace(url);
    }
  }

  function redirectByRole(role) {
    const target = ROLE_HOME[role];
    if (!target) return false;
    safeReplace(target);
    return true;
  }

  function getUser() {
    const token = localStorage.getItem("token");
    if (!token) return null;

    let savedUser = null;
    try {
      savedUser = JSON.parse(localStorage.getItem("user") || "null");
    } catch {
      savedUser = null;
    }

    const payload = parseJwt(token);
    const role = payload?.role;

    if (!payload?.id || !payload?.exp) {
      return null;
    }

    if (Date.now() >= Number(payload.exp) * 1000) {
      return null;
    }

    if (!VALID_ROLES.has(role)) {
      return null;
    }

    const user = { ...(savedUser || {}), id: payload.id, role };
    localStorage.setItem("role", role);
    return user;
  }

  function logout() {
    clearAuth();
    safeReplace(loginPath());
  }

  function requireAuth() {
    const token = localStorage.getItem("token");
    const user = getUser();

    if (!token || !user?.role) {
      logout();
      return false;
    }

    return true;
  }

  function requireRole(role) {
    if (!requireAuth()) return false;

    const allowedRoles = Array.isArray(role) ? role : [role];
    const user = getUser();

    if (!user || !allowedRoles.includes(user.role)) {
      if (!redirectByRole(user?.role)) logout();
      return false;
    }

    return true;
  }

  function requireAdmin() {
    return requireRole("admin");
  }

  function requireDoctor() {
    return requireRole("doctor");
  }

  function requirePatient() {
    return requireRole("patient");
  }

  function authHeaders(extraHeaders = {}) {
    const token = localStorage.getItem("token");

    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extraHeaders
    };
  }

  async function authFetch(url, options = {}) {
    const res = await fetch(url, {
      ...options,
      headers: authHeaders(options.headers || {})
    });

    if (res.status === 401) {
      logout();
      return null;
    }

    if (res.status === 403) {
      const user = getUser();
      if (!redirectByRole(user?.role)) logout();
      return null;
    }

    return res;
  }

  function setActiveMenu() {
    const currentPath = window.location.pathname;
    document.querySelectorAll(".menu-item").forEach((link) => {
      const href = link.getAttribute("href");
      if (!href || href === "#") return;
      link.classList.toggle("active", new URL(link.href).pathname === currentPath);
    });
  }

  function autoGuard() {
    const role = document.body?.dataset.requiredRole;
    if (role) requireRole(role);
    setActiveMenu();
  }

  window.AuthGuard = {
    parseJwt,
    getUser,
    requireAuth,
    requireRole,
    requireAdmin,
    requireDoctor,
    requirePatient,
    authHeaders,
    authFetch,
    logout,
    redirectByRole,
    setActiveMenu
  };

  window.requireAuth = requireAuth;
  window.requireRole = requireRole;
  window.requireAdmin = requireAdmin;
  window.requireDoctor = requireDoctor;
  window.requirePatient = requirePatient;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", autoGuard);
  } else {
    autoGuard();
  }
})();
