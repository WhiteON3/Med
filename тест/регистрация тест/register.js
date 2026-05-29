/* ===== INIT ===== */
document.addEventListener("DOMContentLoaded", () => {

  const form = document.querySelector("form");
  const inputs = document.querySelectorAll(".input-group input");

  /* ===== VALIDATION ===== */
  form.addEventListener("submit", (e) => {
    e.preventDefault();

    let isValid = true;

    inputs.forEach(input => {
      const value = input.value.trim();

      /* REMOVE OLD ERROR */
      input.classList.remove("error");

      if (!value) {
        showError(input, "Required field");
        isValid = false;
        return;
      }

      /* EMAIL CHECK */
      if (input.type === "email") {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

        if (!emailRegex.test(value)) {
          showError(input, "Invalid email");
          isValid = false;
        }
      }

      /* PASSWORD CHECK */
      if (input.type === "password") {
        if (value.length < 6) {
          showError(input, "Min 6 characters");
          isValid = false;
        }
      }
    });

    if (isValid) {
      successAnimation();
    }
  });

  /* ===== SHOW ERROR ===== */
  function showError(input, message) {
    input.classList.add("error");

    let error = document.createElement("span");
    error.className = "error-text";
    error.innerText = message;

    input.parentNode.appendChild(error);

    setTimeout(() => {
      error.remove();
    }, 2500);
  }

  /* ===== LIVE INPUT FIX ===== */
  inputs.forEach(input => {
    input.addEventListener("input", () => {
      input.classList.remove("error");
    });
  });

  /* ===== SUCCESS ANIMATION ===== */
  function successAnimation() {
    const button = document.querySelector(".btn");

    button.innerText = "✓ Success";
    button.style.background = "#22c55e";

    button.style.transform = "scale(0.96)";

    setTimeout(() => {
      button.style.transform = "scale(1)";
    }, 150);

    setTimeout(() => {
      button.innerText = "Create Account";
    }, 2000);
  }

});