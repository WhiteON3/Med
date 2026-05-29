(function () {
  "use strict";

  function normalizeText(value) {
    return String(value || "")
      .toLowerCase()
      .replaceAll("ё", "е")
      .replace(/[^a-zа-я0-9]+/g, " ")
      .trim();
  }

  function dateInput(date = new Date()) {
    const copy = new Date(date);
    copy.setMinutes(copy.getMinutes() - copy.getTimezoneOffset());
    return copy.toISOString().slice(0, 10);
  }

  function addDays(date, days) {
    const copy = new Date(date);
    copy.setDate(copy.getDate() + days);
    return copy;
  }

  function rangeForPreset(preset, customFrom = "", customTo = "") {
    const today = new Date();
    const start = dateInput(today);

    if (preset === "today") return { from: start, to: start };
    if (preset === "tomorrow") {
      const tomorrow = dateInput(addDays(today, 1));
      return { from: tomorrow, to: tomorrow };
    }
    if (preset === "week") return { from: start, to: dateInput(addDays(today, 6)) };
    if (preset === "month") return { from: start, to: dateInput(addDays(today, 30)) };
    if (preset === "year") return { from: start, to: dateInput(addDays(today, 365)) };
    if (preset === "custom") return { from: customFrom || "", to: customTo || "" };
    return { from: "", to: "" };
  }

  function isInDateRange(value, range) {
    const date = String(value || "").slice(0, 10);
    if (!date) return false;
    if (range.from && date < range.from) return false;
    if (range.to && date > range.to) return false;
    return true;
  }

  function compareValues(left, right) {
    const a = left ?? "";
    const b = right ?? "";
    const aNumber = Number(a);
    const bNumber = Number(b);

    if (a !== "" && b !== "" && Number.isFinite(aNumber) && Number.isFinite(bNumber)) {
      return aNumber - bNumber;
    }

    const aDate = /^\d{4}-\d{2}-\d{2}/.test(String(a)) ? Date.parse(String(a)) : NaN;
    const bDate = /^\d{4}-\d{2}-\d{2}/.test(String(b)) ? Date.parse(String(b)) : NaN;
    if (Number.isFinite(aDate) && Number.isFinite(bDate)) return aDate - bDate;

    return String(a).localeCompare(String(b), "ru", { numeric: true, sensitivity: "base" });
  }

  function sortItems(items, sortState, accessors) {
    if (!sortState?.key || !accessors?.[sortState.key]) return [...items];

    const direction = sortState.direction === "desc" ? -1 : 1;
    return [...items].sort((left, right) => {
      const result = compareValues(accessors[sortState.key](left), accessors[sortState.key](right));
      return result * direction;
    });
  }

  function bindSortHeaders(root, sortState, render) {
    const node = typeof root === "string" ? document.querySelector(root) : root;
    if (!node || !sortState || typeof render !== "function") return;

    node.querySelectorAll("[data-sort]").forEach((button) => {
      if (button.dataset.sortBound === "true") return;
      button.dataset.sortBound = "true";
      button.addEventListener("click", () => {
        const key = button.dataset.sort;
        if (!key) return;
        if (sortState.key === key) {
          sortState.direction = sortState.direction === "asc" ? "desc" : "asc";
        } else {
          sortState.key = key;
          sortState.direction = "asc";
        }
        render();
      });
    });
  }

  function updateSortIndicators(root, sortState) {
    const node = typeof root === "string" ? document.querySelector(root) : root;
    if (!node || !sortState) return;

    node.querySelectorAll("[data-sort]").forEach((button) => {
      const active = button.dataset.sort === sortState.key;
      button.classList.toggle("is-sorted", active);
      button.setAttribute("aria-sort", active ? (sortState.direction === "desc" ? "descending" : "ascending") : "none");
      const icon = button.querySelector("[data-sort-icon]");
      if (icon) icon.textContent = active ? (sortState.direction === "desc" ? "↓" : "↑") : "↕";
    });
  }

  function debounce(fn, wait = 180) {
    let timer = null;
    return (...args) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fn(...args), wait);
    };
  }

  window.MedData = {
    addDays,
    bindSortHeaders,
    compareValues,
    dateInput,
    debounce,
    isInDateRange,
    normalizeText,
    rangeForPreset,
    sortItems,
    updateSortIndicators
  };
})();
