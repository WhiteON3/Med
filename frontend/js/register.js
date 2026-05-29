document.addEventListener("DOMContentLoaded", () => {
  const form = document.querySelector("#registerForm");
  const inputs = Array.from(form.querySelectorAll("input"));
  const button = form.querySelector('button[type="submit"]');
  const namePattern = /^[A-Za-zА-Яа-яЁё]+(?:[ -][A-Za-zА-Яа-яЁё]+)*$/u;

  const birthDateInput = form.querySelector('input[name="date_of_birth"]');
  const consentInput = form.querySelector('input[name="consent_to_personal_data"]');
  birthDateInput.max = todayInput();
  syncSubmitState();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();

    clearErrors();

    const payload = {
      first_name: form.first_name.value.trim(),
      last_name: form.last_name.value.trim(),
      date_of_birth: form.date_of_birth.value,
      email: form.email.value.trim().toLowerCase(),
      password: form.password.value.trim(),
      consent_to_personal_data: consentInput.checked
    };

    const invalidField = validatePayload(payload);
    if (invalidField) return;

    try {
      window.MedUI?.setButtonLoading?.(button, true, "Создаём...");

      const res = await fetch("/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      const data = await res.json();

      if (!res.ok) {
        showServerError(data.error || "Ошибка регистрации");
        window.MedUI?.setButtonLoading?.(button, false);
        return;
      }

      successAnimation();
      window.MedUI?.showToast?.("Аккаунт создан", "success");

      setTimeout(() => {
        window.location.href = "/login.html";
      }, 900);
    } catch (err) {
      console.error("REGISTER ERROR:", err);
      window.MedUI?.showToast?.("Ошибка сервера", "error");
      window.MedUI?.setButtonLoading?.(button, false);
    }
  });

  inputs.forEach((input) => {
    input.addEventListener("input", () => clearError(input));
    input.addEventListener("change", () => {
      clearError(input);
      if (input === consentInput) syncSubmitState();
    });
  });

  function validatePayload(payload) {
    if (!validName(payload.first_name)) {
      showError(form.first_name, "Имя может содержать только буквы, пробел и дефис");
      return form.first_name;
    }

    if (!validName(payload.last_name)) {
      showError(form.last_name, "Фамилия может содержать только буквы, пробел и дефис");
      return form.last_name;
    }

    if (!validBirthDate(payload.date_of_birth)) {
      showError(form.date_of_birth, "Введите корректную дату рождения");
      return form.date_of_birth;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
      showError(form.email, "Неверный email");
      return form.email;
    }

    const passwordError = passwordValidationError(payload.password);
    if (passwordError) {
      showError(form.password, passwordError);
      return form.password;
    }

    if (!payload.consent_to_personal_data) {
      showError(consentInput, "Необходимо согласие на обработку персональных данных");
      syncSubmitState();
      return consentInput;
    }

    return null;
  }

  function syncSubmitState() {
    button.disabled = !consentInput.checked;
  }

  function validName(value) {
    const normalized = String(value || "").trim().replace(/\s+/g, " ");
    const lettersCount = (normalized.match(/[A-Za-zА-Яа-яЁё]/gu) || []).length;
    return lettersCount >= 2 && namePattern.test(normalized);
  }

  function validBirthDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

    const date = new Date(`${value}T00:00:00`);
    const today = new Date(`${todayInput()}T00:00:00`);
    return !Number.isNaN(date.getTime()) && date <= today && date.getFullYear() >= 1900;
  }

  function passwordValidationError(value) {
    if (!value) return "Пароль не может быть пустым";
    if (value.length < 6) return "Пароль минимум 6 символов";
    if (!/[A-Za-zА-Яа-яЁё]/u.test(value) || !/\d/.test(value)) {
      return "Пароль должен содержать букву и цифру";
    }
    return "";
  }

  function todayInput() {
    const date = new Date();
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 10);
  }

  function showServerError(message) {
    if (message.includes("Имя")) return showError(form.first_name, message);
    if (message.includes("Фамилия")) return showError(form.last_name, message);
    if (message.includes("дату рождения")) return showError(form.date_of_birth, message);
    if (message.toLowerCase().includes("email") || message.includes("Пользователь")) return showError(form.email, message);
    if (message.includes("Пароль")) return showError(form.password, message);
    if (message.includes("согласие") || message.includes("персональных данных")) return showError(consentInput, message);
    window.MedUI?.showToast?.(message, "error");
  }

  function showError(input, message) {
    window.MedUI?.showFieldError?.(input, message);
    input.classList.add("error");
    window.MedUI?.showToast?.("Проверьте поля формы", "warning");
    input.focus();
  }

  function clearError(input) {
    input.classList.remove("error");
    input.closest("label")?.classList.remove("has-field-error");
    const error = (input.closest("label") || input.parentNode).querySelector(".field-error-text, .error-text");
    if (error) error.remove();
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
  }

  function clearErrors() {
    inputs.forEach(clearError);
  }

  function successAnimation() {
    button.innerText = "✓ Аккаунт создан";
    button.classList.add("success");

    setTimeout(() => {
      button.classList.remove("success");
    }, 150);
  }
});
