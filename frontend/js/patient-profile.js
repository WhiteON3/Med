(function () {
  "use strict";

  let profile = null;

  document.addEventListener("DOMContentLoaded", () => {
    if (!window.requirePatient?.()) return;

    setupShell();
    bindNavigation();
    bindEditProfile();
    loadProfile();
  });

  function setupShell(profileData) {
    const user = window.AuthGuard?.getUser?.() || {};
    const displayName = profileData?.name || user.name || "Пациент";
    const email = profileData?.email || user.email || "";

    document.getElementById("userName").textContent = displayName;
    document.getElementById("userEmail").textContent = email;
    document.getElementById("userInitials").textContent = initials(displayName);

    document.querySelectorAll(".menu-item").forEach((link) => {
      const linkPath = new URL(link.href, window.location.origin).pathname;
      link.classList.toggle("active", linkPath === window.location.pathname);
    });

    const logoutBtn = document.getElementById("logout");
    if (logoutBtn && logoutBtn.dataset.bound !== "true") {
      logoutBtn.dataset.bound = "true";
      logoutBtn.addEventListener("click", () => {
        localStorage.removeItem("token");
        localStorage.removeItem("role");
        localStorage.removeItem("user");
        window.location.href = "/login.html";
      });
    }

    if (window.lucide) window.lucide.createIcons();
  }

  function bindNavigation() {
    document.addEventListener("click", (event) => {
      const target = event.target.closest("[data-href]");
      if (!target) return;
      event.preventDefault();
      window.location.href = target.dataset.href;
    });
  }

  function bindEditProfile() {
    const modal = document.getElementById("editProfileModal");
    const form = document.getElementById("editProfileForm");

    document.getElementById("openEditProfileBtn")?.addEventListener("click", openEditProfile);
    document.getElementById("closeEditProfileBtn")?.addEventListener("click", closeEditProfile);
    document.getElementById("cancelEditProfileBtn")?.addEventListener("click", closeEditProfile);

    modal?.addEventListener("click", (event) => {
      if (event.target === modal) closeEditProfile();
    });

    form?.addEventListener("submit", submitEditProfile);
  }

  async function loadProfile() {
    const loading = document.getElementById("profileLoading");
    const error = document.getElementById("profileError");
    const content = document.getElementById("profileContent");

    loading.hidden = false;
    error.hidden = true;
    content.hidden = true;

    try {
      profile = await patientFetch("/patient/profile");
      if (!profile) return;

      setupShell(profile);
      renderProfile();

      loading.hidden = true;
      content.hidden = false;
    } catch (err) {
      console.error("PATIENT PROFILE LOAD ERROR:", err);
      if (err.status === 404) {
        showEmpty(error, "Профиль пациента не найден");
      } else {
        showError(error, "Не удалось загрузить профиль пациента");
      }
      loading.hidden = true;
    } finally {
      if (window.lucide) window.lucide.createIcons();
    }
  }

  function renderProfile() {
    document.getElementById("profileFirstName").textContent = profile.first_name || "—";
    document.getElementById("profileLastName").textContent = profile.last_name || "—";
    document.getElementById("profileName").textContent = profile.name || "—";
    document.getElementById("profileDateOfBirth").textContent = formatDate(profile.date_of_birth);
    document.getElementById("profileEmail").textContent = profile.email || "—";
    document.getElementById("profilePhone").textContent = profile.phone || "—";
    document.getElementById("profileAge").textContent = profile.age ? `${profile.age}` : "—";
    document.getElementById("profileRole").textContent = roleLabel(profile.role || "patient");
    document.getElementById("profileDiagnosis").textContent = profile.diagnosis || "Нет";
    document.getElementById("profileNotes").textContent = profile.notes || "—";
    document.getElementById("profileVisits").textContent = profile.visits ?? 0;
    document.getElementById("profileCreatedAt").textContent = formatDate(profile.created_at);
  }

  function openEditProfile() {
    if (!profile) return;
    document.getElementById("editFirstName").value = profile.first_name || "";
    document.getElementById("editLastName").value = profile.last_name || "";
    document.getElementById("editDateOfBirth").value = profile.date_of_birth || "";
    document.getElementById("editEmail").value = profile.email || "";
    document.getElementById("editPhone").value = profile.phone || "";
    document.getElementById("editProfileMessage").textContent = "";
    document.getElementById("editProfileModal").hidden = false;
  }

  function closeEditProfile() {
    document.getElementById("editProfileModal").hidden = true;
    document.getElementById("editProfileMessage").textContent = "";
  }

  async function submitEditProfile(event) {
    event.preventDefault();

    const form = event.currentTarget;
    const submitButton = form.querySelector("button[type='submit']");
    const message = document.getElementById("editProfileMessage");
    const payload = {
      email: document.getElementById("editEmail").value.trim().toLowerCase(),
      phone: document.getElementById("editPhone").value.trim()
    };

    message.textContent = "";
    window.MedUI?.clearFormErrors?.(form);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
      message.textContent = "Неверный email";
      window.MedUI?.showFieldError?.(document.getElementById("editEmail"), "Некорректный email");
      showToast("Проверьте поля формы", "warning");
      return;
    }

    window.MedUI?.setButtonLoading?.(submitButton, true, "Сохранение...");

    try {
      profile = await patientFetch("/patient/profile", {
        method: "PUT",
        body: JSON.stringify(payload)
      });

      renderProfile();
      setupShell(profile);
      updateStoredUser(profile);
      closeEditProfile();
      showToast("Профиль обновлён", "success");
    } catch (err) {
      console.error("PATIENT PROFILE UPDATE ERROR:", err);
      message.textContent = err.message || "Не удалось обновить профиль";
      showToast(err.message || "Не удалось обновить профиль", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(submitButton, false);
    }
  }

  async function patientFetch(url, options = {}) {
    const token = localStorage.getItem("token");
    const response = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
      }
    });

    if (response.status === 401 || response.status === 403) {
      window.AuthGuard?.logout?.();
      return null;
    }

    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json") ? await response.json() : await response.text();

    if (!response.ok) {
      const error = new Error(payload?.error || "Request failed");
      error.status = response.status;
      throw error;
    }

    return payload;
  }

  function showError(container, message) {
    container.className = "error-state";
    container.innerHTML = `<h3>${escapeHtml(message)}</h3><p>Попробуйте обновить страницу.</p>`;
    container.hidden = false;
  }

  function showEmpty(container, message) {
    container.className = "empty-state";
    container.innerHTML = `<i data-lucide="user-x"></i><h3>${escapeHtml(message)}</h3><p>Обратитесь в клинику, чтобы привязать профиль к аккаунту.</p>`;
    container.hidden = false;
  }

  function showToast(message, type = "info") {
    window.MedUI?.showToast?.(message, type);
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("ru-RU");
  }

  function roleLabel(role) {
    return {
      admin: "Администратор",
      doctor: "Врач",
      patient: "Пациент"
    }[role] || role || "—";
  }

  function updateStoredUser(nextProfile) {
    try {
      const savedUser = JSON.parse(localStorage.getItem("user") || "{}");
      localStorage.setItem("user", JSON.stringify({
        ...savedUser,
        name: nextProfile.name,
        first_name: nextProfile.first_name,
        last_name: nextProfile.last_name,
        date_of_birth: nextProfile.date_of_birth,
        email: nextProfile.email,
        role: nextProfile.role || "patient"
      }));
    } catch {
      localStorage.setItem("user", JSON.stringify({
        name: nextProfile.name,
        email: nextProfile.email,
        role: nextProfile.role || "patient"
      }));
    }
  }

  function initials(name) {
    const parts = String(name || "Пациент").trim().split(/\s+/).filter(Boolean);
    return parts.slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "П";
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
})();
