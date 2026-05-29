(function () {
  "use strict";

  document.addEventListener("DOMContentLoaded", async () => {
    if (!window.AuthGuard?.requirePatient?.()) return;

    const user = window.AuthGuard?.getUser?.() || {};
    const displayName = user.name || "Пациент";

    document.getElementById("userName").textContent = displayName;
    document.getElementById("userEmail").textContent = user.email || "";
    document.getElementById("userInitials").textContent = initials(displayName);

    await window.MedicalCardUI?.initCard?.({
      container: "#patientMedicalCard",
      endpoint: "/patient/medical-card",
      title: "Моя медицинская карта"
    });
  });

  function initials(name) {
    const parts = String(name || "Пациент").trim().split(/\s+/).filter(Boolean);
    return parts.slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "П";
  }
})();
