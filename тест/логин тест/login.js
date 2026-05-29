document.addEventListener("DOMContentLoaded", () => {

  const form = document.querySelector("form");
  const inputs = document.querySelectorAll("input");

  form.addEventListener("submit", (e) => {
    e.preventDefault();

    let valid = true;

    inputs.forEach(input => {
      input.classList.remove("error");

      if (!input.value.trim()) {
        input.classList.add("error");
        valid = false;
      }
    });

    if (valid) {
      const btn = document.querySelector(".btn");

      btn.innerText = "✓ Logged in";
      btn.style.background = "#22c55e";

      setTimeout(() => {
        btn.innerText = "Sign In";
      }, 2000);
    }
  });

});