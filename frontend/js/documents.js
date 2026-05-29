document.addEventListener("DOMContentLoaded", () => {
  window.MedDocumentsPage?.init({
    role: "admin",
    basePath: "/documents",
    optionsPath: "/documents/options",
    canCreate: true,
    canEdit: true,
    canCancel: true,
    canGenerate: true,
    allowedTypes: ["patient_extract", "medical_certificate", "doctor_conclusion"]
  });
});
