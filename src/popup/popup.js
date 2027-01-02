/*
 * Codeforces Country & Region Standings — toolbar popup.
 *
 * Detects the active contest, opens the Country & Region view in one click,
 * stores the default view/country, and shows/clears the local cache stats.
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const countries = Array.isArray(self.CFCS_COUNTRIES) ? self.CFCS_COUNTRIES.slice() : [];
  const regionLib = self.CFCSRegionLib || null;
  const VIEW_COUNTRY = "country";
  const VIEW_REGION = "region";

  let activeTab = null;
  let targetContestId = "";

  function storageGet(keys) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(keys, (values) => {
          void chrome.runtime.lastError;
          resolve(values || {});
        });
      } catch (_) {
        resolve({});
      }
    });
  }

  function storageSet(values) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set(values, () => {
          void chrome.runtime.lastError;
          resolve();
        });
      } catch (_) {
        resolve();
      }
    });
  }

  function sendMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          void chrome.runtime.lastError;
          resolve(response || null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function formatCount(value) {
    return Number(value || 0).toLocaleString("en-US");
  }

  function setCurrent(text, ready) {
    const textEl = $("pp-current-text");
    const dot = $("pp-dot");
    textEl.textContent = "";
    if (typeof text === "string") {
      textEl.textContent = text;
    } else {
      for (const part of text) {
        if (part && typeof part === "object" && part.strong) {
          const span = document.createElement("span");
          span.className = "pp-strong";
          span.textContent = part.strong;
          textEl.appendChild(span);
        } else {
          textEl.appendChild(document.createTextNode(String(part)));
        }
      }
    }
    dot.classList.toggle("is-ready", Boolean(ready));
  }

  function updateDefaultsHint() {
    const hint = $("pp-default-hint");
    const view = $("pp-view").value === VIEW_REGION ? VIEW_REGION : VIEW_COUNTRY;
    const country = $("pp-country").value;
    const allParticipants = $("pp-participants").value === "all";
    const participantNote = allParticipants
      ? " All participants is the default (slower: reads extra standings pages)."
      : " Official-only is the default and fastest; switch to All participants on any page.";

    if (view === VIEW_REGION) {
      if (country) {
        const regionId = regionLib ? regionLib.regionForCountry(country) : "";
        const region = regionId && regionLib ? regionLib.get(regionId) : null;
        hint.textContent = (region
          ? `Region view groups countries by ICPC region. ${country} maps to ${region.label} by default.`
          : `Region view groups countries by ICPC region (e.g. ACPC = Africa & Arab). ${country} isn't part of an ICPC region, so you'll pick one on the page.`) + participantNote;
      } else {
        hint.textContent =
          "Region view groups countries by ICPC region (e.g. ACPC = Africa & Arab). Auto-detect picks the region of your Codeforces profile country." +
          participantNote;
      }
      return;
    }

    hint.textContent =
      (country
        ? `Country view opens on ${country} by default. Share links with another country still win.`
        : "Country view shows one country at a time. Auto-detect reads your logged-in Codeforces profile, then falls back to the last country you viewed.") +
      participantNote;
  }

  async function saveDefaults() {
    const view = $("pp-view").value === VIEW_REGION ? VIEW_REGION : VIEW_COUNTRY;
    const defaultParticipants = $("pp-participants").value === "all" ? "all" : "official";
    await storageSet({
      defaultView: view,
      defaultCountry: $("pp-country").value,
      defaultParticipants
    });
    updateDefaultsHint();
  }

  async function refreshStats() {
    const statsEl = $("pp-stats");
    const res = await sendMessage({ type: "getStats" });
    if (!res || typeof res.contests !== "number") {
      statsEl.textContent = "Cache unavailable";
      return;
    }
    const contests = res.contests;
    const users = res.users;
    const parts = [];
    parts.push(`${formatCount(contests)} ${contests === 1 ? "contest" : "contests"}`);
    parts.push(`${formatCount(users)} ${users === 1 ? "profile" : "profiles"}`);
    statsEl.textContent =
      contests === 0 && users === 0 ? "Nothing cached yet" : `${parts[0]} · ${parts[1]} cached`;
  }

  function inspectActiveTab() {
    return new Promise((resolve) => {
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          void chrome.runtime.lastError;
          resolve((tabs && tabs[0]) || null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function updateContestCard() {
    const openButton = $("pp-open");
    const url = (activeTab && activeTab.url) || "";
    const standingsMatch = /^https:\/\/codeforces\.com\/contest\/(\d+)\/standings(?:\/|$|\?)/i.exec(url);
    const contestMatch =
      standingsMatch || /^https:\/\/codeforces\.com\/contest\/(\d+)(?:\/|$|\?)/i.exec(url);

    if (!contestMatch) {
      targetContestId = "";
      openButton.hidden = true;
      setCurrent("Open a Codeforces contest page, then click Country & Region.", false);
      return;
    }

    targetContestId = contestMatch[1];
    openButton.hidden = false;
    openButton.textContent = "Open Country & Region";
    if (standingsMatch) {
      setCurrent(
        [
          "Contest ",
          { strong: `#${targetContestId}` },
          " standings detected. Open the country & region standings in one click."
        ],
        true
      );
    } else {
      setCurrent(
        [
          "Contest ",
          { strong: `#${targetContestId}` },
          " detected. Jump straight to its country & region standings."
        ],
        true
      );
    }
  }

  async function init() {
    const countrySelect = $("pp-country");
    const autoOption = document.createElement("option");
    autoOption.value = "";
    autoOption.textContent = "Auto-detect (profile)";
    countrySelect.appendChild(autoOption);
    for (const country of countries) {
      const option = document.createElement("option");
      option.value = country;
      option.textContent = country;
      countrySelect.appendChild(option);
    }

    const stored = await storageGet(["defaultCountry", "defaultView", "defaultParticipants"]);
    const savedView = stored.defaultView === VIEW_REGION ? VIEW_REGION : VIEW_COUNTRY;
    $("pp-view").value = savedView;
    if (stored.defaultView !== undefined && stored.defaultView !== savedView) {
      await storageSet({ defaultView: VIEW_COUNTRY });
    }

    const savedParticipants = stored.defaultParticipants === "all" ? "all" : "official";
    $("pp-participants").value = savedParticipants;
    if (stored.defaultParticipants !== undefined && stored.defaultParticipants !== savedParticipants) {
      await storageSet({ defaultParticipants: "official" });
    }

    const saved = typeof stored.defaultCountry === "string" ? stored.defaultCountry : "";
    const validSaved = countries.includes(saved) ? saved : "";
    countrySelect.value = validSaved;
    if (saved && !validSaved) await storageSet({ defaultCountry: "" });
    updateDefaultsHint();

    $("pp-view").addEventListener("change", saveDefaults);
    countrySelect.addEventListener("change", saveDefaults);
    $("pp-participants").addEventListener("change", saveDefaults);

    activeTab = await inspectActiveTab();
    updateContestCard();

    $("pp-open").addEventListener("click", () => {
      if (!activeTab || !activeTab.id || !targetContestId) return;
      const url = `https://codeforces.com/contest/${targetContestId}/standings?cs=country`;
      try {
        chrome.tabs.update(activeTab.id, { url }, () => {
          void chrome.runtime.lastError;
          window.close();
        });
      } catch (_) {
        /* ignore */
      }
    });

    const clearButton = $("pp-clear");
    clearButton.addEventListener("click", async () => {
      clearButton.disabled = true;
      clearButton.textContent = "Clearing…";
      const res = await sendMessage({ type: "clearCache" });
      await refreshStats();
      clearButton.textContent = res && res.ok ? "Cleared" : "Retry";
      clearButton.disabled = false;
      setTimeout(() => {
        clearButton.textContent = "Clear";
      }, 1400);
    });

    await refreshStats();
  }

  init();
})();
