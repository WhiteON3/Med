function canUseDoctorPage() {
  return window.AuthGuard?.requireDoctor?.() === true;
}

document.addEventListener("DOMContentLoaded", () => {
  if (!canUseDoctorPage()) return;

  const token = localStorage.getItem("token");
  const editCard = document.getElementById("profileEditCard");
  const editButton = document.getElementById("editProfileBtn");
  const cancelButton = document.getElementById("cancelProfileEdit");
  const form = document.getElementById("doctorProfileForm");
  let currentProfile = null;

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function statusText(status) {
    const labels = {
      active: "Работает",
      inactive: "Не работает",
      vacation: "В отпуске",
      sick_leave: "Больничный"
    };

    return labels[status] || status || "—";
  }

  function initials(name) {
    return String(name || "Д")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "Д";
  }

  function showToast(message, type = "info") {
    window.MedUI?.showToast?.(message, type);
  }

  async function api(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(options.headers || {})
      }
    });

    if (response.status === 401 || response.status === 403) {
      window.location.href = "/login.html";
      return null;
    }

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Ошибка запроса");
    }

    return response.json();
  }

  function fillForm(profile) {
    document.getElementById("doctorName").value = profile.name || "";
    document.getElementById("doctorEmail").value = profile.email || "";
    document.getElementById("doctorSpecialization").value = profile.specialization || "";
    document.getElementById("doctorExperience").value = Number(profile.experience || 0);
    document.getElementById("doctorProfileStatus").value = profile.availability_status || "active";
    document.getElementById("doctorInactiveUntil").value = profile.inactive_until || "";
    document.getElementById("doctorInactiveReason").value = profile.inactive_reason || "";
    updateAvailabilityInputs();
  }

  function renderProfile(profile) {
    const status = profile.availability_status || "active";
    const name = profile.name || "Врач";

    document.getElementById("profileName").textContent = name;
    document.getElementById("profileFirstName").textContent = profile.first_name || "—";
    document.getElementById("profileLastName").textContent = profile.last_name || "—";
    document.getElementById("profileDateOfBirth").textContent = formatDate(profile.date_of_birth);
    document.getElementById("profileRole").textContent = roleLabel(profile.role || "doctor");
    document.getElementById("profileEmail").textContent = profile.email || "—";
    document.getElementById("profileSpecialization").textContent = profile.specialization || "—";
    document.getElementById("profileExperience").textContent =
      `${Number(profile.experience || 0)} лет`;

    const statusNode = document.getElementById("profileStatus");
    statusNode.textContent = profile.availability_label || statusText(status);
    statusNode.className = `status-badge ${status === "active" ? "active" : "inactive"}`;
    document.getElementById("profileInactiveUntil").textContent = profile.inactive_until || "—";

    document.getElementById("profileInitials").textContent = initials(name);
    document.getElementById("doctorInitials").textContent = initials(name);
    document.getElementById("userName").textContent = name;
    document.getElementById("userEmail").textContent = profile.email || "";

    fillForm(profile);

    try {
      const savedUser = JSON.parse(localStorage.getItem("user") || "{}");
      localStorage.setItem("user", JSON.stringify({
        ...savedUser,
        name,
        email: profile.email,
        role: "doctor"
      }));
    } catch {
      localStorage.setItem("user", JSON.stringify({
        name,
        email: profile.email,
        role: "doctor"
      }));
    }
  }

  async function loadProfile() {
    try {
      currentProfile = await api("/doctor/profile");
      if (!currentProfile) return;
      renderProfile(currentProfile);
      if (window.lucide) window.lucide.createIcons();
    } catch (error) {
      console.error("DOCTOR PROFILE ERROR:", error);
      showToast("Не удалось загрузить профиль", "error");
    }
  }

  function todayInput(offsetDays = 0) {
    const date = new Date();
    date.setDate(date.getDate() + offsetDays);
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 10);
  }

  function updateAvailabilityInputs() {
    const status = document.getElementById("doctorProfileStatus").value;
    const until = document.getElementById("doctorInactiveUntil");
    const reason = document.getElementById("doctorInactiveReason");
    const isActive = status === "active";

    until.disabled = isActive;
    until.required = !isActive;
    until.min = todayInput();
    until.max = todayInput(14);
    reason.disabled = isActive;

    if (isActive) {
      until.value = "";
      reason.value = "";
    }
  }

  editButton.addEventListener("click", () => {
    editCard.hidden = false;
    fillForm(currentProfile || {});
  });

  cancelButton.addEventListener("click", () => {
    editCard.hidden = true;
    fillForm(currentProfile || {});
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const submit = form.querySelector('button[type="submit"]');
    window.MedUI?.setButtonLoading?.(submit, true, "Сохранение...");

    try {
      const updated = await api("/doctor/profile", {
        method: "PUT",
        body: JSON.stringify({
          specialization: document.getElementById("doctorSpecialization").value.trim(),
          experience: Number(document.getElementById("doctorExperience").value) || 0
        })
      });

      const availabilityStatus = document.getElementById("doctorProfileStatus").value;
      await api("/doctor/availability", {
        method: "PUT",
        body: JSON.stringify({
          availability_status: availabilityStatus,
          is_active: availabilityStatus === "active",
          inactive_until: document.getElementById("doctorInactiveUntil").value || null,
          inactive_reason: document.getElementById("doctorInactiveReason").value.trim()
        })
      });

      currentProfile = await api("/doctor/profile");

      renderProfile(currentProfile);
      editCard.hidden = true;
      showToast("Профиль обновлён", "success");
    } catch (error) {
      console.error("DOCTOR PROFILE UPDATE ERROR:", error);
      showToast(error.message || "Не удалось сохранить профиль", "error");
    } finally {
      window.MedUI?.setButtonLoading?.(submit, false);
    }
  });

  document.getElementById("doctorProfileStatus").addEventListener("change", updateAvailabilityInputs);
  loadProfile();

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
});
