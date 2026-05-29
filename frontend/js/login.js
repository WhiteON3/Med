document.addEventListener("DOMContentLoaded", () => {

  const form = document.getElementById("loginForm");
  const inputs = document.querySelectorAll("input");
  const btn = document.querySelector(".btn");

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

  function redirectByRole(role) {
    if (role === "admin") {
      window.location.href = "/dashboard.html";
      return;
    }

    if (role === "doctor") {
      window.location.href = "/doctor-dashboard.html";
      return;
    }

    if (role === "patient") {
      window.location.href = "/patient-dashboard.html";
      return;
    }

    localStorage.removeItem("token");
    localStorage.removeItem("role");
    localStorage.removeItem("user");
    window.MedUI?.showToast?.("Неизвестная роль пользователя", "error");
    window.location.href = "/login.html";
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();

    let valid = true;

    window.MedUI?.clearFormErrors?.(form);

    inputs.forEach(input => {
      input.classList.remove("error");

      if (!input.value.trim()) {
        input.classList.add("error");
        window.MedUI?.showFieldError?.(input, input.name === "email" ? "Введите email" : "Введите пароль");
        valid = false;
      }
    });

    if (!valid) {
      window.MedUI?.showToast?.("Проверьте поля формы", "warning");
      return;
    }

    const email = form.email.value.trim();
    const password = form.password.value.trim();

    try {
      window.MedUI?.setButtonLoading?.(btn, true, "Вход...");

      const res = await fetch("/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ email, password })
      });

      const data = await res.json();

      if (!res.ok) {
        window.MedUI?.showFieldError?.(form.email, data.error || "Ошибка входа");
        window.MedUI?.showToast?.(data.error || "Ошибка входа", "error");
        window.MedUI?.setButtonLoading?.(btn, false);
        return;
      }

      const user = data.user || parseJwt(data.token);
      const allowedRoles = new Set(["admin", "doctor", "patient"]);

      if (!data.token || !allowedRoles.has(user?.role)) {
        localStorage.removeItem("token");
        localStorage.removeItem("role");
        localStorage.removeItem("user");
        window.MedUI?.showToast?.("Ошибка роли пользователя", "error");
        window.MedUI?.setButtonLoading?.(btn, false);
        return;
      }

      localStorage.setItem("token", data.token);
      localStorage.setItem("role", user.role);
      localStorage.setItem("user", JSON.stringify(user));

      btn.innerText = "✓ Успешно";
      window.MedUI?.showToast?.("Вход выполнен", "success");

      setTimeout(() => {
        redirectByRole(user.role);
      }, 800);

    } catch (err) {
      console.error("LOGIN ERROR:", err);
      window.MedUI?.showToast?.("Ошибка сети", "error");
      window.MedUI?.setButtonLoading?.(btn, false);
    }

  });

});
