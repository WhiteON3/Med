document.addEventListener("DOMContentLoaded", () => {
  window.MedDocumentsPage?.init({
    role: "patient",
    basePath: "/patient/documents",
    canCreate: false,
    canEdit: false,
    canCancel: false,
    canGenerate: false,
    allowedTypes: ["patient_extract", "medical_certificate", "doctor_conclusion"]
  });
});
