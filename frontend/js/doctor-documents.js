document.addEventListener("DOMContentLoaded", () => {
  window.MedDocumentsPage?.init({
    role: "doctor",
    basePath: "/doctor/documents",
    optionsPath: "/doctor/documents/options",
    canCreate: true,
    canEdit: true,
    canCancel: false,
    canGenerate: true,
    allowedTypes: ["doctor_conclusion", "medical_certificate", "patient_extract"]
  });
});
