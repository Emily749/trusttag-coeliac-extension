// Popup logic for the TrustTag Coeliac AI mockup.
//
// Storage: uses chrome.storage.local when loaded as an unpacked extension,
// and falls back to window.localStorage when popup.html is just opened
// directly in a browser tab — so this file is easy to preview without
// installing anything.

const STORAGE_KEY = "trusttag-coeliac-profile";

const storage = {
  async get() {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      return new Promise((resolve) => {
        chrome.storage.local.get([STORAGE_KEY], (result) => resolve(result[STORAGE_KEY] || null));
      });
    }
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  async set(value) {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      return new Promise((resolve) => {
        chrome.storage.local.set({ [STORAGE_KEY]: value }, () => resolve());
      });
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  },
};

const DEFAULT_PROFILE = {
  email: null,
  diagnosis: "diagnosed",
  traceSensitivity: "strict",
  oatsPolicy: "certified-gf-only",
  notes: "",
};

let profile = { ...DEFAULT_PROFILE };

function renderDiagnosis() {
  document.querySelectorAll("#diagnosis-options .option").forEach((el) => {
    const active = el.dataset.value === profile.diagnosis;
    el.classList.toggle("active", active);
    el.querySelector("input").checked = active;
  });
}

function renderChoiceGroup(containerId, value) {
  document.querySelectorAll(`#${containerId} .choice`).forEach((el) => {
    el.classList.toggle("active", el.dataset.value === value);
  });
}

function renderSync() {
  const signedOut = document.getElementById("sync-signed-out");
  const signedIn = document.getElementById("sync-signed-in");
  if (profile.email) {
    signedOut.classList.add("hidden");
    signedIn.classList.remove("hidden");
    document.getElementById("sync-email").textContent = profile.email;
  } else {
    signedOut.classList.remove("hidden");
    signedIn.classList.add("hidden");
  }
}

function render() {
  renderDiagnosis();
  renderChoiceGroup("trace-options", profile.traceSensitivity);
  renderChoiceGroup("oats-options", profile.oatsPolicy);
  document.getElementById("notes").value = profile.notes || "";
  renderSync();
}

async function init() {
  profile = { ...DEFAULT_PROFILE, ...((await storage.get()) || {}) };
  render();

  document.querySelectorAll("#diagnosis-options .option").forEach((el) => {
    el.addEventListener("click", () => {
      profile.diagnosis = el.dataset.value;
      render();
    });
  });

  document.querySelectorAll("#trace-options .choice").forEach((el) => {
    el.addEventListener("click", () => {
      profile.traceSensitivity = el.dataset.value;
      render();
    });
  });

  document.querySelectorAll("#oats-options .choice").forEach((el) => {
    el.addEventListener("click", () => {
      profile.oatsPolicy = el.dataset.value;
      render();
    });
  });

  document.getElementById("sign-in-btn").addEventListener("click", async () => {
    const email = document.getElementById("auth-email").value.trim();
    if (!email) return;
    // MOCK — there is no real auth backend yet. A real implementation
    // would call the TrustTag Coeliac web app's session API here.
    profile.email = email;
    await storage.set(profile);
    render();
  });

  document.getElementById("sign-out-btn").addEventListener("click", async () => {
    profile.email = null;
    await storage.set(profile);
    render();
  });

  document.getElementById("save-btn").addEventListener("click", async () => {
    profile.notes = document.getElementById("notes").value;
    await storage.set(profile);
    const note = document.getElementById("saved-note");
    note.classList.remove("hidden");
    window.setTimeout(() => note.classList.add("hidden"), 1800);
  });
}

init();
