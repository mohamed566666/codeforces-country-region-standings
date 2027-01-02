/*
 * Codeforces Country & Region Standings — content script.
 *
 * On a contest standings page it injects a "Country & Region" tab. The view
 * replaces the native paginated table with standings filtered by either a
 * single country or an ICPC region (e.g. ACPC = Africa & Arab), loading once
 * through the background worker and filtering/paginating locally afterwards.
 */
(function () {
  "use strict";

  if (self.__cfcsContentLoaded) return;
  self.__cfcsContentLoaded = true;

  const Lib = self.CFCSLib;
  const RegionLib = self.CFCSRegionLib || null;
  const ICPC_REGIONS = RegionLib ? RegionLib.list : [];
  const BASE_COUNTRIES = Array.isArray(self.CFCS_COUNTRIES) ? self.CFCS_COUNTRIES.slice() : [];
  const COUNTRY_CODES = self.CFCS_COUNTRY_CODES || {};
  const DEFAULT_PAGE_SIZE = 30;
  const PAGE_SIZE_OPTIONS = [30, 50, 100, 200];
  const MODE_COUNTRY = "country";
  const MODE_REGION = "region";
  const VIEW_COUNTRY = "country";
  const VIEW_REGION = "region";

  function canonicalRegion(value) {
    return RegionLib ? RegionLib.canonicalId(value) : "";
  }

  function regionForCountry(country) {
    return RegionLib && country ? RegionLib.regionForCountry(country) : "";
  }

  function getRegion(value) {
    return RegionLib ? RegionLib.get(value) : null;
  }

  function countryFlagCode(country) {
    return COUNTRY_CODES[String(country || "").trim()] || "";
  }

  function extensionAssetUrl(path) {
    try {
      if (typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.getURL === "function") {
        return chrome.runtime.getURL(path);
      }
    } catch (_) {
      /* ignore */
    }
    return path;
  }

  function countryFlagUrl(country) {
    const code = countryFlagCode(country);
    return code ? extensionAssetUrl("assets/flags/" + code + ".png") : "";
  }

  // -------------------------------------------------------------------------
  // Tiny DOM helpers (all untrusted text goes through textContent / text nodes)
  // -------------------------------------------------------------------------

  function append(parent, children) {
    if (children === null || children === undefined || children === false) return;
    if (Array.isArray(children)) {
      for (const child of children) append(parent, child);
      return;
    }
    parent.appendChild(children instanceof Node ? children : document.createTextNode(String(children)));
  }

  function h(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      for (const key of Object.keys(props)) {
        const value = props[key];
        if (value === null || value === undefined || value === false) continue;
        if (key === "class") node.className = value;
        else if (key === "text") node.textContent = String(value);
        else if (key === "html") node.innerHTML = String(value); // static trusted icons only
        else if (key === "on") {
          for (const eventName of Object.keys(value)) node.addEventListener(eventName, value[eventName]);
        } else if (key === "attrs") {
          for (const attrName of Object.keys(value)) {
            const attrValue = value[attrName];
            if (attrValue === null || attrValue === undefined || attrValue === false) continue;
            node.setAttribute(attrName, attrValue === true ? "" : String(attrValue));
          }
        } else if (key === "dataset") {
          for (const dataKey of Object.keys(value)) node.dataset[dataKey] = String(value[dataKey]);
        } else {
          try {
            node[key] = value;
          } catch (_) {
            node.setAttribute(key, value === true ? "" : String(value));
          }
        }
      }
    }
    append(node, children);
    return node;
  }

  const ICONS = {
    globe:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>',
    refresh:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.8-3.2M4 3.5V8h4.5M4 13a8 8 0 0 0 14.8 3.2M20 20.5V16h-4.5"/></svg>',
    search:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.2 4.2"/></svg>',
    user:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.8-3.7 3.8-6 7.5-6s6.7 2.3 7.5 6"/></svg>',
    info:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.2"/></svg>',
    alert:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 2.8 19.5h18.4L12 3.5z"/><path d="M12 10v4.5M12 17.2v.2"/></svg>'
  };

  function icon(name) {
    const span = document.createElement("span");
    span.className = "cfcs-icon cfcs-icon-" + name;
    span.innerHTML = ICONS[name] || "";
    return span;
  }

  // -------------------------------------------------------------------------
  // Page helpers
  // -------------------------------------------------------------------------

  function isCountryMode() {
    return new URLSearchParams(location.search).get("cs") === MODE_COUNTRY;
  }

  function getContestIdFromPath(pathname) {
    const match = /^\/contest\/(\d+)\/standings(?:\/|$)/i.exec(pathname || "");
    return match ? match[1] : "";
  }

  function getLoggedInHandle() {
    const header = document.querySelector("#header");
    if (!header) return "";
    for (const link of header.querySelectorAll("a[href]")) {
      const href = link.getAttribute("href") || "";
      const match = /^(?:https?:\/\/codeforces\.com)?\/profile\/([^/?#]+)/i.exec(href);
      if (match && match[1]) {
        try {
          return decodeURIComponent(match[1]);
        } catch (_) {
          return match[1];
        }
      }
    }
    return "";
  }

  function injectTab(cid) {
    const menuList = document.querySelector(".second-level-menu .second-level-menu-list");
    if (!menuList || menuList.querySelector("[data-cfcs-tab]")) return;
    menuList.appendChild(h("li", { class: "noLava" }, [h("a", { text: "|" })]));
    const link = h("a", {
      href: "/contest/" + cid + "/standings?cs=country",
      text: "Country & Region",
      attrs: { "data-cfcs-tab": "1" }
    });
    menuList.appendChild(h("li", { class: "cfcs-tab-item" }, [link]));
  }

  function markTabActive(active) {
    const menu = document.querySelector(".second-level-menu");
    const tab = document.querySelector("[data-cfcs-tab]");
    if (!tab) return;
    if (active) {
      const list = tab.closest("ul");
      if (list) {
        list.querySelectorAll("li").forEach((li) => li.classList.remove("current", "selectedLava"));
      }
      const item = tab.closest("li");
      if (item) item.classList.add("current", "selectedLava");
      if (menu) menu.classList.add("cfcs-menu-active");
    } else if (menu) {
      menu.classList.remove("cfcs-menu-active");
    }
  }

  /** Hide the server-rendered standings, pagination, toggle and hint. */
  function hideNativeStandings() {
    const table = document.querySelector("div.datatable table.standings");
    if (!table) return null;
    const datatable = table.closest("div.datatable");
    if (datatable) datatable.classList.add("cfcs-native-hidden");
    document
      .querySelectorAll(".custom-links-pagination, form.toggle-show-unofficial")
      .forEach((node) => node.classList.add("cfcs-native-hidden"));

    const pageContent = document.querySelector("#pageContent");
    if (pageContent) {
      for (const child of Array.from(pageContent.children)) {
        if (child === datatable || child.id === "cfcs-root" || child.tagName !== "DIV") continue;
        const style = child.getAttribute("style") || "";
        if (
          /text-align\s*:\s*right/i.test(style) &&
          !child.querySelector("table, form, input, select, button")
        ) {
          child.classList.add("cfcs-native-hidden");
        }
      }
    }
    return datatable;
  }

  // -------------------------------------------------------------------------
  // Extension storage & messaging
  // -------------------------------------------------------------------------

  function getSettings() {
    const fallback = {
      defaultCountry: "",
      lastCountry: "",
      defaultView: VIEW_COUNTRY,
      lastRegion: "",
      defaultParticipants: "official",
      pageSize: DEFAULT_PAGE_SIZE
    };
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(
          [
            "defaultCountry",
            "lastCountry",
            "defaultView",
            "lastRegion",
            "defaultParticipants",
            "pageSize"
          ],
          (values) => {
            void chrome.runtime.lastError;
            const v = values || {};
            const savedPageSize = Number(v.pageSize);
            resolve({
              defaultCountry: typeof v.defaultCountry === "string" ? v.defaultCountry : "",
              lastCountry: typeof v.lastCountry === "string" ? v.lastCountry : "",
              defaultView: v.defaultView === VIEW_REGION ? VIEW_REGION : VIEW_COUNTRY,
              lastRegion: typeof v.lastRegion === "string" ? canonicalRegion(v.lastRegion) : "",
              defaultParticipants: v.defaultParticipants === "all" ? "all" : "official",
              pageSize: PAGE_SIZE_OPTIONS.includes(savedPageSize)
                ? savedPageSize
                : DEFAULT_PAGE_SIZE
            });
          }
        );
      } catch (_) {
        resolve(fallback);
      }
    });
  }

  function persistSettings(values) {
    try {
      chrome.storage.local.set(values, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {
      /* ignore storage failures */
    }
  }

  function fetchCountryForHandle(handle) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(""), 20000);
      try {
        chrome.runtime.sendMessage({ type: "getUserCountry", handle }, (response) => {
          void chrome.runtime.lastError;
          finish(response && typeof response.country === "string" ? response.country : "");
        });
      } catch (_) {
        finish("");
      }
    });
  }

  function requestContestData(contestId, force, onProgress, onPartial, priorityHandle) {
    return new Promise((resolve, reject) => {
      let port = null;
      let settled = false;
      let timer = null;

      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        try {
          if (port) port.disconnect();
        } catch (_) {
          /* ignore */
        }
        callback(value);
      };

      try {
        port = chrome.runtime.connect({ name: "cfcs-load" });
      } catch (_) {
        reject(new Error("The extension was reloaded. Refresh the page and try again."));
        return;
      }

      timer = setTimeout(
        () => finish(reject, new Error("Loading timed out. Please try again.")),
        180000
      );

      port.onMessage.addListener((msg) => {
        if (settled || !msg) return;
        if (msg.type === "progress") {
          try {
            if (onProgress) onProgress(msg);
          } catch (_) {
            /* ignore */
          }
        } else if (msg.type === "partial") {
          try {
            if (onPartial) onPartial({ data: msg.data, done: msg.done || 0, total: msg.total || 0 });
          } catch (_) {
            /* ignore preview errors */
          }
        } else if (msg.type === "result") {
          finish(resolve, msg.data);
        } else if (msg.type === "error") {
          finish(reject, new Error(msg.error || "Couldn't load standings."));
        }
      });

      port.onDisconnect.addListener(() => {
        if (settled) return;
        void chrome.runtime.lastError;
        finish(reject, new Error("Lost the connection to the extension. Refresh the page and try again."));
      });

      try {
        port.postMessage({
          type: "load",
          contestId,
          force: Boolean(force),
          priorityHandle: String(priorityHandle || "")
        });
      } catch (_) {
        finish(reject, new Error("Couldn't reach the extension. Refresh the page and try again."));
      }
    });
  }

  function sendRuntimeMessage(message) {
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

  // -------------------------------------------------------------------------
  // State & data helpers
  // -------------------------------------------------------------------------

  const state = {
    contestId: "",
    data: null,
    mode: MODE_COUNTRY,
    country: "",
    region: "",
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    search: "",
    settings: {
      defaultCountry: "",
      lastCountry: "",
      defaultView: VIEW_COUNTRY,
      lastRegion: "",
      defaultParticipants: "official",
      pageSize: DEFAULT_PAGE_SIZE
    },
    initialMode: "",
    initialUrlCountry: "",
    initialUrlRegion: "",
    initialParticipants: "",
    initialPage: 1,
    loggedHandle: "",
    countryList: [],
    own: null,
    participants: "official",
    isPartial: false,
    profileProgress: null,
    unofficialProgress: null,
    unofficialError: "",
    unofficialAbort: null,
    unofficialRunId: 0,
    loadSeq: 0
  };

  let rootEl = null;
  let ui = null;

  function hasUnofficialData(data) {
    return Boolean(data && Array.isArray(data.unofficialRows));
  }

  function showingAllParticipants() {
    return state.participants === "all" && hasUnofficialData(state.data);
  }

  function activeRows() {
    const data = state.data;
    if (!data) return [];
    if (state.participants === "all" && Array.isArray(data.unofficialRows)) {
      return data.unofficialRows;
    }
    return data.rows || [];
  }

  function rowsForCountry(country) {
    if (!country || !state.data) return [];
    const target = country.toLowerCase();
    const out = [];
    const rows = activeRows();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const members = row.members || [];
      for (let j = 0; j < members.length; j++) {
        const memberCountry = members[j][1];
        if (memberCountry && String(memberCountry).toLowerCase() === target) {
          out.push(row);
          break;
        }
      }
    }
    return out;
  }

  function rowsForRegion(regionId) {
    const region = getRegion(regionId);
    if (!region || !state.data) return [];
    const keys = region.countrySet;
    const out = [];
    const rows = activeRows();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const members = row.members || [];
      for (let j = 0; j < members.length; j++) {
        const memberCountry = members[j][1];
        if (memberCountry && keys.has(String(memberCountry).toLowerCase())) {
          out.push(row);
          break;
        }
      }
    }
    return out;
  }

  function rowsForScope() {
    return state.mode === MODE_REGION ? rowsForRegion(state.region) : rowsForCountry(state.country);
  }

  function currentScopeLabel() {
    if (state.mode === MODE_REGION) {
      const region = getRegion(state.region);
      return region ? region.label : "the selected region";
    }
    return state.country;
  }

  function scopeShortLabel() {
    if (state.mode === MODE_REGION) {
      const region = getRegion(state.region);
      return region ? region.short : "this region";
    }
    return state.country || "this country";
  }

  function filterRows(rows, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      if (row.teamName && row.teamName.toLowerCase().includes(q)) return true;
      return (row.members || []).some((member) => String(member[0]).toLowerCase().includes(q));
    });
  }

  function sortCountries(list) {
    return list.sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
  }

  function buildCountryList(data, extras) {
    const set = new Set(BASE_COUNTRIES);
    if (data) {
      for (const list of [data.rows, data.unofficialRows]) {
        for (const row of list || []) {
          for (const member of row.members || []) {
            if (member[1]) set.add(member[1]);
          }
        }
      }
    }
    for (const extra of extras || []) {
      if (extra && BASE_COUNTRIES.includes(extra)) set.add(extra);
    }
    return sortCountries(Array.from(set));
  }

  function canonicalizeCountry(input, list) {
    const value = String(input || "").trim();
    if (!value) return "";
    if (list.includes(value)) return value;
    const lower = value.toLowerCase();
    return list.find((country) => country.toLowerCase() === lower) || value;
  }

  function ensureCountryInList(country) {
    if (country && !state.countryList.includes(country)) {
      state.countryList.push(country);
      sortCountries(state.countryList);
    }
  }

  function findOwnParticipant(rows, handle) {
    if (!handle || !Array.isArray(rows)) return null;
    const key = handle.toLowerCase();
    for (const row of rows) {
      for (const member of row.members || []) {
        if (String(member[0]).toLowerCase() === key) {
          return { row, country: member[1] || "" };
        }
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // URL
  // -------------------------------------------------------------------------

  function buildShareUrl(cid, mode, country, regionId, page, participants) {
    const current = new URL(location.href);
    const params = new URLSearchParams();
    for (const key of ["locale", "mobile"]) {
      const value = current.searchParams.get(key);
      if (value !== null) params.set(key, value);
    }
    params.set("cs", MODE_COUNTRY);
    if (mode === MODE_REGION) {
      params.set("view", VIEW_REGION);
      if (regionId) params.set("region", regionId);
    } else if (country) {
      params.set("country", country);
    }
    if (participants === "all") params.set("participants", "all");
    if (page > 1) params.set("page", String(page));
    return `/contest/${cid}/standings?${params.toString()}`;
  }

  function syncUrl() {
    if (!state.contestId || !state.data) return;
    const relative = buildShareUrl(
      state.contestId,
      state.mode,
      state.country,
      state.region,
      state.page,
      state.participants === "all" ? "all" : ""
    );
    if (location.pathname + location.search !== relative) {
      try {
        history.replaceState(history.state, "", relative);
      } catch (_) {
        /* ignore */
      }
    }
    const tab = document.querySelector("[data-cfcs-tab]");
    if (tab) tab.setAttribute("href", relative);
  }

  // -------------------------------------------------------------------------
  // Loading / error states
  // -------------------------------------------------------------------------

  function progressPercent(update) {
    if (!update) return 8;
    if (update.stage === "standings") return 12;
    if (update.stage === "profiles") {
      const total = Number(update.total) || 0;
      const done = Number(update.done) || 0;
      return 15 + 80 * (total > 0 ? Math.min(1, done / total) : 0);
    }
    if (update.stage === "finalize") return 97;
    if (update.stage === "done") return 100;
    return 8;
  }

  function renderLoading(title, text) {
    ui = null;
    if (!rootEl) return;
    rootEl.textContent = "";
    rootEl.appendChild(
      h("div", { class: "cfcs-panel cfcs-state-panel" }, [
        h("div", { class: "cfcs-state-row" }, [
          h("span", { class: "cfcs-spinner", attrs: { "aria-hidden": "true" } }),
          h("div", { class: "cfcs-state-copy" }, [
            h("div", { class: "cfcs-state-title", text: title }),
            h("div", {
              class: "cfcs-state-text",
              text,
              attrs: { "data-cfcs": "progress-text", "aria-live": "polite" }
            })
          ])
        ]),
        h("div", { class: "cfcs-progress" }, [
          h("div", { class: "cfcs-progress-bar", attrs: { "data-cfcs": "progress-bar" } })
        ]),
        h("div", {
          class: "cfcs-loading-note",
          text: "The first visit loads the contest once — usually a few seconds even for huge rounds. After that, switching countries and searching are instant."
        })
      ])
    );
  }

  function updateLoadingProgress(update) {
    if (!rootEl) return;
    const textEl = rootEl.querySelector('[data-cfcs="progress-text"]');
    const barEl = rootEl.querySelector('[data-cfcs="progress-bar"]');
    if (textEl && update && update.text) textEl.textContent = update.text;
    if (barEl) barEl.style.width = Math.round(progressPercent(update)) + "%";
  }

  function renderError(message) {
    ui = null;
    if (!rootEl) return;
    const hasData = Boolean(state.data);
    rootEl.textContent = "";
    rootEl.appendChild(
      h("div", { class: "cfcs-panel cfcs-state-panel cfcs-error-panel" }, [
        h("div", { class: "cfcs-state-row" }, [
          h("span", { class: "cfcs-error-icon" }, [icon("alert")]),
          h("div", { class: "cfcs-state-copy" }, [
            h("div", { class: "cfcs-state-title", text: "Couldn't load standings" }),
            h("div", { class: "cfcs-state-text", text: message, attrs: { role: "alert" } })
          ])
        ]),
        h("div", { class: "cfcs-error-actions" }, [
          h("button", {
            type: "button",
            class: "cfcs-btn cfcs-btn-primary",
            text: "Try again",
            on: { click: () => loadAndShow({ force: true, preserve: hasData }) }
          }),
          h("a", {
            class: "cfcs-btn",
            href: `/contest/${state.contestId}/standings`,
            text: "Back to common standings"
          })
        ]),
        h("div", {
          class: "cfcs-loading-note",
          text: "Only official standings of public Codeforces contests are available through the public API."
        })
      ])
    );
  }

  // -------------------------------------------------------------------------
  // Loading pipeline
  // -------------------------------------------------------------------------

  async function detectProfileCountry() {
    if (!state.loggedHandle) return "";
    if (state.own) return state.own.country || "";
    return fetchCountryForHandle(state.loggedHandle);
  }

  function chooseInitialCountry(profileCountry) {
    const list = state.countryList;
    if (state.initialUrlCountry) return canonicalizeCountry(state.initialUrlCountry, list);
    if (state.settings.defaultCountry && BASE_COUNTRIES.includes(state.settings.defaultCountry)) {
      return canonicalizeCountry(state.settings.defaultCountry, list);
    }
    if (profileCountry) return canonicalizeCountry(profileCountry, list);
    if (state.settings.lastCountry) return canonicalizeCountry(state.settings.lastCountry, list);
    return "";
  }

  function chooseInitialRegion(profileCountry) {
    const explicit = canonicalRegion(state.initialUrlRegion);
    if (explicit) return explicit;

    if (state.initialUrlCountry) {
      const fromUrl = regionForCountry(
        canonicalizeCountry(state.initialUrlCountry, state.countryList)
      );
      if (fromUrl) return fromUrl;
    }

    const defaultCountry = state.settings.defaultCountry;
    if (defaultCountry && BASE_COUNTRIES.includes(defaultCountry)) {
      const fromDefault = regionForCountry(canonicalizeCountry(defaultCountry, state.countryList));
      if (fromDefault) return fromDefault;
    }

    const fromProfile = regionForCountry(
      canonicalizeCountry(profileCountry, state.countryList)
    );
    if (fromProfile) return fromProfile;

    const lastRegion = canonicalRegion(state.settings.lastRegion);
    if (lastRegion) return lastRegion;
    return regionForCountry(state.country) || "";
  }

  async function resolveInitialState() {
    const profileCountry = await detectProfileCountry();
    state.country = canonicalizeCountry(chooseInitialCountry(profileCountry), state.countryList);
    ensureCountryInList(state.country);
    state.mode =
      state.initialMode ||
      (state.settings.defaultView === VIEW_REGION ? MODE_REGION : MODE_COUNTRY);
    if (state.mode === MODE_REGION) {
      state.region = chooseInitialRegion(profileCountry);
    } else {
      state.region =
        regionForCountry(state.country) ||
        regionForCountry(canonicalizeCountry(profileCountry, state.countryList)) ||
        canonicalRegion(state.settings.lastRegion);
    }
  }

  function absorbContestData(data) {
    state.data = data;
    state.own = findOwnParticipant(activeRows(), state.loggedHandle);
    state.countryList = buildCountryList(data, [
      state.settings.defaultCountry,
      state.settings.lastCountry,
      state.initialUrlCountry,
      state.country
    ]);
  }

  function canonicalizeCurrentSelection() {
    if (state.mode === MODE_REGION) {
      state.region = canonicalRegion(state.region) || "";
      state.country = canonicalizeCountry(state.country, state.countryList);
      ensureCountryInList(state.country);
    } else {
      state.country = canonicalizeCountry(state.country, state.countryList);
      ensureCountryInList(state.country);
      state.region = canonicalRegion(state.region) || "";
    }
  }

  function setUnofficialProgress(update) {
    const progress = state.unofficialProgress;
    if (!progress || !update) return;
    if (update.phase === "checking") {
      progress.label = "Preparing to load all participants…";
      progress.percent = null;
    } else if (update.phase === "pages") {
      const done = Number(update.done) || 0;
      const total = Number(update.total) || 0;
      progress.label =
        total > 0
          ? `Loading all participants (rated, unrated & out-of-competition)… ${Math.min(done, total)} / ${total} pages — click Official to cancel.`
          : "Loading all participants (rated, unrated & out-of-competition)… — click Official to cancel.";
      progress.percent = total > 0 ? Math.round((done / total) * 100) : null;
    }
  }

  function cancelUnofficialCollection() {
    state.unofficialRunId++;
    if (state.unofficialAbort) {
      try {
        state.unofficialAbort.abort();
      } catch (_) {
        /* ignore */
      }
      state.unofficialAbort = null;
    }
    state.unofficialProgress = null;
  }

  function setParticipantsMode(mode) {
    const target = mode === "all" ? "all" : "official";
    if (target === "official") {
      if (state.participants === "official") {
        if (state.unofficialError) {
          state.unofficialError = "";
          renderLoaded();
        }
        return;
      }
      // Switching away from All participants cancels any in-progress load.
      cancelUnofficialCollection();
      state.participants = "official";
      state.unofficialError = "";
      state.own = findOwnParticipant(activeRows(), state.loggedHandle);
      renderLoaded();
      return;
    }

    if (state.participants === "all" && (hasUnofficialData(state.data) || state.unofficialProgress)) {
      return;
    }
    state.participants = "all";
    state.unofficialError = "";
    state.own = findOwnParticipant(activeRows(), state.loggedHandle);
    if (hasUnofficialData(state.data)) {
      // The merged rows are already cached in memory: switch instantly.
      renderLoaded();
      return;
    }
    if (!state.data) return;
    if (state.unofficialProgress) {
      // A background prefetch is already running; show it and wait for it.
      renderLoaded();
      return;
    }
    if (!state.isPartial) {
      state.unofficialProgress = { label: "Preparing to load all participants…", percent: null };
    }
    renderLoaded();
    if (state.isPartial) return; // wait for the final official snapshot first
    void runUnofficialCollection(state.loadSeq, state.data);
  }

  async function runUnofficialCollection(seq, data) {
    if (!data || state.isPartial || hasUnofficialData(data)) return;
    if (seq !== state.loadSeq) return;
    if (state.unofficialProgress && state.unofficialAbort) return; // already running
    const contestId = state.contestId;
    const mod = self.CFCSunofficial;
    const problemIndexes = (data.problems || []).map((problem) => String(problem[0] || ""));
    const runId = ++state.unofficialRunId;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    state.unofficialAbort = controller;
    const current = () => seq === state.loadSeq && runId === state.unofficialRunId;
    const stopped = () => !current() || Boolean(controller && controller.signal.aborted);

    const fail = () => {
      if (!current()) return;
      state.unofficialRunId++;
      if (controller) {
        try {
          controller.abort();
        } catch (_) {
          /* ignore */
        }
      }
      state.unofficialAbort = null;
      state.unofficialProgress = null;
      void sendRuntimeMessage({ type: "unofficialCancel", contestId });
      if (state.participants === "all") {
        // The user was waiting for All participants: fall back to Official
        // with a visible warning and let them retry by clicking it again.
        state.unofficialError = "Unofficial participants couldn't be loaded right now.";
        state.participants = "official";
        state.own = findOwnParticipant(activeRows(), state.loggedHandle);
        renderLoaded();
      } else {
        // Background prefetch failed while the fast Official view is shown:
        // stay quiet; clicking All participants will retry.
        state.unofficialError = "";
        if (ui && ui.allBtn) {
          ui.allBtn.classList.remove("is-loading");
          ui.allBtn.title =
            "Include unrated and out-of-competition participants (reads extra Codeforces standings pages)";
        }
        updatePartialStrip();
      }
    };

    if (!mod || typeof mod.collect !== "function" || !problemIndexes.length) {
      state.unofficialProgress = { label: "Preparing to load all participants…", percent: null };
      return fail();
    }

    state.unofficialProgress = { label: "Preparing to load all participants…", percent: null };
    state.unofficialError = "";
    updatePartialStrip();

    let result = null;
    try {
      result = await mod.collect({
        contestId,
        problemIndexes,
        signal: controller ? controller.signal : undefined,
        onProgress: (update) => {
          if (!current()) return;
          setUnofficialProgress(update);
          updatePartialStrip();
        },
        shouldStop: stopped
      });
    } catch (_) {
      result = null;
    }
    if (!current()) return;

    if (!result || !result.ok) {
      if (result && result.reason === "stopped") return;
      return fail();
    }
    if (!Array.isArray(result.rows) || !result.rows.length) {
      return fail();
    }

    state.unofficialProgress = {
      label: "Loading profiles of unrated & out-of-competition participants…",
      percent: null
    };
    updatePartialStrip();

    const began = await sendRuntimeMessage({ type: "unofficialBegin", contestId });
    if (!current()) {
      void sendRuntimeMessage({ type: "unofficialCancel", contestId });
      return;
    }
    if (!began || !began.ok) return fail();

    const rows = result.rows;
    const CHUNK = 3000;
    for (let offset = 0; offset < rows.length; offset += CHUNK) {
      if (!current()) {
        void sendRuntimeMessage({ type: "unofficialCancel", contestId });
        return;
      }
      const response = await sendRuntimeMessage({
        type: "unofficialChunk",
        contestId,
        rows: rows.slice(offset, offset + CHUNK)
      });
      if (!current()) {
        void sendRuntimeMessage({ type: "unofficialCancel", contestId });
        return;
      }
      if (!response || !response.ok) return fail();
    }

    const finished = await sendRuntimeMessage({ type: "unofficialFinish", contestId });
    if (seq !== state.loadSeq) return;
    if (finished && finished.ok && finished.data) {
      if (!current()) {
        // Cancelled while the worker was merging: keep the merged rows on the
        // in-memory snapshot so switching back to All participants is instant.
        if (state.data && Array.isArray(finished.data.unofficialRows)) {
          state.data.unofficialRows = finished.data.unofficialRows;
          state.data.unofficialAt = finished.data.unofficialAt;
        }
        return;
      }
      state.unofficialProgress = null;
      state.unofficialAbort = null;
      state.unofficialError = "";
      absorbContestData(finished.data);
      canonicalizeCurrentSelection();
      if (state.participants === "all") {
        renderLoaded();
      } else if (ui && ui.allBtn) {
        // Official view stays untouched; All participants is now ready instantly.
        ui.allBtn.classList.remove("is-loading");
        ui.allBtn.title = "All participants are loaded — click to view";
        updatePartialStrip();
      }
      return;
    }
    if (!current()) return;
    return fail();
  }

  function syncParticipantsWithData(seq, data) {
    if (!data || state.isPartial || hasUnofficialData(data)) return;
    // Always prefetch in the background right after the official standings
    // render, so opening All participants never has to wait for the download.
    void runUnofficialCollection(seq, data);
  }

  async function loadAndShow({ force = false, preserve = false } = {}) {
    const seq = ++state.loadSeq;
    state.unofficialRunId++;
    if (state.unofficialAbort) {
      try {
        state.unofficialAbort.abort();
      } catch (_) {
        /* ignore */
      }
      state.unofficialAbort = null;
    }
    state.isPartial = false;
    state.profileProgress = null;
    state.unofficialProgress = null;
    state.unofficialError = "";
    const preserveSelection = Boolean(
      preserve && (state.country || (state.mode === MODE_REGION && state.region))
    );
    let partialActive = false;
    let selectionReady = preserveSelection;
    let initPromise = null;

    const ensureInitialSelection = () => {
      if (!initPromise) {
        initPromise = resolveInitialState().then(() => {
          selectionReady = true;
        });
      }
      return initPromise;
    };

    renderLoading(
      force ? "Refreshing Country & Region Standings" : "Loading Country & Region Standings",
      preserve ? "Contacting Codeforces…" : "Connecting to Codeforces…"
    );

    // Early preview: show whatever profiles are resolved after the quick batch
    // while the remaining batches keep loading in the background.
    const handlePartial = (preview) => {
      if (seq !== state.loadSeq || preserve || partialActive) return;
      const previewData = preview && preview.data;
      if (!previewData || !Array.isArray(previewData.rows)) return;

      partialActive = true;
      state.isPartial = true;
      state.profileProgress = { done: preview.done || 0, total: preview.total || 0 };
      absorbContestData(previewData);

      if (!selectionReady) {
        state.page = state.initialPage;
        state.search = "";
      }

      const show = () => {
        if (seq !== state.loadSeq || !state.isPartial) return;
        renderLoaded();
      };
      if (selectionReady) show();
      else ensureInitialSelection().then(show).catch(show);
    };

    try {
      const data = await requestContestData(
        state.contestId,
        force,
        (update) => {
          if (seq !== state.loadSeq) return;
          if (state.isPartial) {
            state.profileProgress = {
              done: Number(update.done) || 0,
              total: Number(update.total) || 0
            };
            updatePartialStrip();
          } else {
            updateLoadingProgress(update);
          }
        },
        handlePartial,
        state.loggedHandle
      );
      if (seq !== state.loadSeq) return;
      if (!data || !Array.isArray(data.rows)) {
        throw new Error("Unexpected data received. Refresh the page and try again.");
      }

      const searchHadFocus = Boolean(
        document.activeElement &&
          document.activeElement.matches &&
          document.activeElement.matches(".cfcs-search-input")
      );

      absorbContestData(data);
      state.isPartial = false;
      state.profileProgress = null;

      if (preserveSelection) {
        canonicalizeCurrentSelection();
      } else if (partialActive) {
        if (!selectionReady) {
          await ensureInitialSelection();
          if (seq !== state.loadSeq) return;
        }
        canonicalizeCurrentSelection();
      } else {
        state.page = state.initialPage;
        state.search = "";
        await ensureInitialSelection();
        if (seq !== state.loadSeq) return;
        canonicalizeCurrentSelection();
      }

      if (!hasUnofficialData(data) && !state.isPartial) {
        state.unofficialProgress = { label: "Preparing to load all participants…", percent: null };
      }
      renderLoaded();
      if (searchHadFocus && ui && ui.search) {
        ui.search.focus();
        try {
          const end = ui.search.value.length;
          ui.search.setSelectionRange(end, end);
        } catch (_) {
          /* ignore */
        }
      }
      syncParticipantsWithData(seq, data);
    } catch (err) {
      if (seq !== state.loadSeq) return;
      if (partialActive && state.data) {
        // Keep the visible preview rather than throwing it away; the footer
        // will explain that some profiles could not be loaded.
        state.isPartial = false;
        state.profileProgress = null;
        state.data.complete = false;
        canonicalizeCurrentSelection();
        renderLoaded();
        return;
      }
      renderError((err && err.message) || "Couldn't load standings.");
    }
  }

  // -------------------------------------------------------------------------
  // Loaded view
  // -------------------------------------------------------------------------

  function buildFooter() {
    const data = state.data;
    const contest = data.contest || {};
    const nodes = [];
    if (data.complete === false && !state.isPartial) {
      nodes.push(
        h("div", {
          class: "cfcs-warn",
          text: "Some Codeforces profiles couldn't be loaded, so this list may be incomplete. Refresh to try again."
        })
      );
    }
    if (
      state.participants === "official" &&
      !state.isPartial &&
      !state.unofficialProgress &&
      state.unofficialError
    ) {
      nodes.push(
        h("div", {
          class: "cfcs-warn",
          text: "Unrated and out-of-competition participants couldn't be loaded right now. Official standings are shown — click All participants to try again."
        })
      );
    }
    if (contest.phase && contest.phase !== "FINISHED") {
      nodes.push(
        h("div", {
          class: "cfcs-warn",
          text: "This contest isn't finished yet, so the standings can still change."
        })
      );
    }
    const all = showingAllParticipants();
    const loadingAll =
      state.participants === "all" && (Boolean(state.unofficialProgress) || state.isPartial);
    nodes.push(
      h("div", {
        text: all
          ? "Standings include rated, unrated and out-of-competition participants from Codeforces. Participants without a country on their Codeforces profile aren't included."
          : loadingAll
            ? "Official standings are shown while unrated and out-of-competition participants load."
            : "Official standings from the Codeforces API. Use All participants to include unrated and out-of-competition participants. Participants without a country on their Codeforces profile aren't included."
      })
    );
    return h("div", { class: "cfcs-footer" }, nodes);
  }

  function renderLoaded() {
    const data = state.data;
    if (!data || !rootEl) return;

    const contest = data.contest || {};
    const isICPC = String(contest.type || "").toUpperCase() === "ICPC";

    state.country = canonicalizeCountry(state.country, state.countryList);
    ensureCountryInList(state.country);
    state.search = String(state.search || "");
    rootEl.textContent = "";

    const refreshButton = h(
      "button",
      {
        type: "button",
        class: "cfcs-icon-btn",
        title: "Refresh standings",
        attrs: { "aria-label": "Refresh standings", "data-cfcs": "refresh" },
        on: { click: () => loadAndShow({ force: true, preserve: true }) }
      },
      [icon("refresh")]
    );

    const titleText = document.createTextNode("Country Standings");
    const logo = h("span", { class: "cfcs-logo", attrs: { "aria-hidden": "true" } }, [icon("globe")]);
    const acpcLogo = h("img", {
      class: "cfcs-acpc-logo",
      src: extensionAssetUrl("assets/icons/ACPC.png"),
      alt: "ACPC logo",
      title: "Africa & Arab Collegiate Programming Championship (ACPC)",
      hidden: true
    });
    const countryLogoImg = document.createElement("img");
    countryLogoImg.className = "cfcs-country-logo-img";
    countryLogoImg.alt = "";
    const countryLogo = h(
      "span",
      { class: "cfcs-country-logo", attrs: { "aria-hidden": "true" }, hidden: true },
      [countryLogoImg]
    );
    const showingAll = state.participants === "all";
    const officialBtn = h("button", {
      type: "button",
      class: "cfcs-participants-btn" + (!showingAll ? " is-active" : ""),
      text: "Official",
      title: "Official standings from the Codeforces API (fastest)",
      attrs: {
        "data-cfcs": "participants-official",
        "aria-pressed": !showingAll ? "true" : "false"
      },
      on: { click: () => setParticipantsMode("official") }
    });
    const allBtn = h("button", {
      type: "button",
      class:
        "cfcs-participants-btn" +
        (showingAll ? " is-active" : "") +
        (state.unofficialProgress || (showingAll && state.isPartial) ? " is-loading" : ""),
      text: "All participants",
      title: hasUnofficialData(data)
        ? "All participants are loaded — click to view"
        : "Include unrated and out-of-competition participants (reads extra Codeforces standings pages)",
      attrs: {
        "data-cfcs": "participants-all",
        "aria-pressed": showingAll ? "true" : "false"
      },
      on: { click: () => setParticipantsMode("all") }
    });
    const participantsSwitch = h(
      "div",
      {
        class: "cfcs-participants-switch",
        attrs: {
          role: "group",
          "aria-label": "Participants shown",
          "data-cfcs": "participants-switch"
        }
      },
      [officialBtn, allBtn]
    );
    const head = h("div", { class: "cfcs-head" }, [
      h("div", { class: "cfcs-head-left" }, [
        logo,
        acpcLogo,
        countryLogo,
        h("div", { class: "cfcs-head-copy" }, [
          h("div", { class: "cfcs-title" }, [titleText, participantsSwitch]),
          h("div", {
            class: "cfcs-subtitle",
            text: `${contest.name || "Contest"} · ${isICPC ? "ICPC scoring" : "points scoring"}`,
            title: contest.name || ""
          })
        ])
      ]),
      h("div", { class: "cfcs-head-actions" }, [refreshButton])
    ]);

    const modeCountryButton = h("button", {
      type: "button",
      class: "cfcs-mode-btn",
      text: "Country",
      attrs: {
        "data-cfcs": "mode-country",
        "aria-pressed": state.mode === MODE_COUNTRY ? "true" : "false"
      },
      on: { click: () => setMode(MODE_COUNTRY) }
    });
    const modeRegionButton = h("button", {
      type: "button",
      class: "cfcs-mode-btn",
      text: "ICPC Region",
      attrs: {
        "data-cfcs": "mode-region",
        "aria-pressed": state.mode === MODE_REGION ? "true" : "false"
      },
      on: { click: () => setMode(MODE_REGION) }
    });
    const modeSwitch = h(
      "div",
      {
        class: "cfcs-mode-switch",
        attrs: { role: "group", "aria-label": "Classify standings by" }
      },
      [modeCountryButton, modeRegionButton]
    );

    const select = h("select", {
      id: "cfcs-scope-select",
      class: "cfcs-select",
      attrs: { "data-cfcs": "scope-select" }
    });
    select.addEventListener("change", () => onScopeSelectChange(select.value));

    const countEl = h("span", { class: "cfcs-count", attrs: { "aria-live": "polite" } });

    const searchInput = h("input", {
      type: "search",
      class: "cfcs-search-input",
      placeholder: "Search handle…",
      attrs: {
        "aria-label": "Search participants by handle",
        autocomplete: "off",
        spellcheck: "false",
        "data-cfcs": "search"
      }
    });
    searchInput.value = state.search;
    searchInput.addEventListener("input", () => {
      state.search = searchInput.value;
      state.page = 1;
      renderResults();
    });
    searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && searchInput.value) {
        event.preventDefault();
        searchInput.value = "";
        state.search = "";
        state.page = 1;
        renderResults();
      }
    });

    const controls = h("div", { class: "cfcs-controls" }, [
      h("span", { class: "cfcs-control-label", text: "Classify by" }),
      modeSwitch,
      h("span", { class: "cfcs-select-wrap" }, [select]),
      countEl,
      h("span", { class: "cfcs-spacer" }),
      h("span", { class: "cfcs-search-wrap" }, [icon("search"), searchInput])
    ]);

    const scopeNote = h("div", {
      class: "cfcs-scope-note",
      attrs: { "data-cfcs": "scope-note" }
    });
    const partialStrip = h("div", {
      class: "cfcs-partial-strip",
      attrs: { "data-cfcs": "partial-strip", "aria-live": "polite" }
    });
    const banner = h("div", { class: "cfcs-banner-slot" });
    const results = h("div", { class: "cfcs-results" });
    const panel = h("div", { class: "cfcs-panel" }, [
      head,
      controls,
      scopeNote,
      partialStrip,
      banner,
      results,
      buildFooter()
    ]);

    rootEl.appendChild(panel);
    ui = {
      root: rootEl,
      select,
      count: countEl,
      search: searchInput,
      banner,
      results,
      scopeNote,
      partialStrip,
      modeCountryButton,
      modeRegionButton,
      officialBtn,
      allBtn,
      titleText,
      logo,
      acpcLogo,
      countryLogo,
      countryLogoImg
    };
    renderResults();
  }

  function updatePartialStrip() {
    if (!ui || !ui.partialStrip) return;
    const strip = ui.partialStrip;
    strip.textContent = "";
    const showUnofficial = Boolean(state.unofficialProgress) && state.participants === "all";
    if (!state.isPartial && !showUnofficial) return;

    let text = "";
    let width = 0;
    if (state.isPartial) {
      const progress = state.profileProgress || { done: 0, total: 0 };
      const total = Number(progress.total) || 0;
      const done = Number(progress.done) || 0;
      const percent = total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 0;
      width = percent;
      text = `Loading remaining Codeforces profiles… ${percent}% — standings update automatically.`;
    } else {
      const progress = state.unofficialProgress || {};
      text = progress.label || "Loading all participants…";
      width = progress.percent == null ? 100 : Math.max(0, Math.min(100, progress.percent));
    }
    // (when Official is shown, any background prefetch stays silent)
    const bar = h("div", { class: "cfcs-partial-track-fill" });
    bar.style.width = width + "%";

    strip.append(
      h("span", { class: "cfcs-spinner cfcs-partial-spinner", attrs: { "aria-hidden": "true" } }),
      h("span", { class: "cfcs-partial-text", text }),
      h("div", { class: "cfcs-partial-track" }, [bar])
    );
  }

  function buildPromptState() {
    if (state.mode === MODE_REGION) {
      return h("div", { class: "cfcs-empty" }, [
        h("div", { class: "cfcs-empty-icon" }, [icon("globe")]),
        h("div", { class: "cfcs-empty-title", text: "Choose an ICPC region to get started" }),
        h("div", {
          class: "cfcs-empty-text",
          text: "Pick an ICPC region above to see every participant from its countries. For example, Africa & Arab (ACPC) includes Arab countries and all African countries."
        })
      ]);
    }
    return h("div", { class: "cfcs-empty" }, [
      h("div", { class: "cfcs-empty-icon" }, [icon("globe")]),
      h("div", { class: "cfcs-empty-title", text: "Choose a country to get started" }),
      h("div", {
        class: "cfcs-empty-text",
        text: state.loggedHandle
          ? "Pick a country above to see its standings. Tip: set your country on your Codeforces profile and it will be selected automatically."
          : "Pick a country above to see its standings. If you're logged in to Codeforces, your profile country is detected automatically — or set a default country from the extension popup."
      })
    ]);
  }

  function buildEmptyScopeState() {
    const qualifier = state.participants === "all" ? "" : "official ";
    if (state.mode === MODE_REGION) {
      const region = getRegion(state.region);
      if (!region) return buildPromptState();
      return h("div", { class: "cfcs-empty" }, [
        h("div", { class: "cfcs-empty-icon" }, [icon("globe")]),
        h("div", { class: "cfcs-empty-title", text: `No participants from ${region.label}` }),
        h("div", {
          class: "cfcs-empty-text",
          text: `No ${qualifier}participant in this contest has a Codeforces profile country in ${region.title}. Try another region, or refresh if the contest has just finished.`
        })
      ]);
    }
    return h("div", { class: "cfcs-empty" }, [
      h("div", { class: "cfcs-empty-icon" }, [icon("globe")]),
      h("div", { class: "cfcs-empty-title", text: `No participants from ${state.country}` }),
      h("div", {
        class: "cfcs-empty-text",
        text: `No ${qualifier}participant in this contest lists this country on their Codeforces profile. Try another country, or refresh if the contest has just finished.`
      })
    ]);
  }

  function buildPartialWaitingState(query) {
    const scope = currentScopeLabel();
    return h("div", { class: "cfcs-empty" }, [
      h("div", { class: "cfcs-empty-icon" }, [icon("globe")]),
      h("div", {
        class: "cfcs-empty-title",
        text: query ? "Still loading profiles…" : `Loading ${scope} standings…`
      }),
      h("div", {
        class: "cfcs-empty-text",
        text: query
          ? `No handles match “${query}” yet — remaining Codeforces profiles are still loading and results will update automatically.`
          : `Profiles are still loading. Participants from ${scope} will appear here automatically as soon as they are found.`
      })
    ]);
  }

  function buildNoMatchesState(query) {
    return h("div", { class: "cfcs-empty" }, [
      h("div", { class: "cfcs-empty-icon" }, [icon("search")]),
      h("div", { class: "cfcs-empty-title", text: `No handles match “${query}”` }),
      h("div", {
        class: "cfcs-empty-text",
        text: `No participant from ${currentScopeLabel()} has a handle containing that text.`
      }),
      h("button", {
        type: "button",
        class: "cfcs-btn",
        text: "Clear search",
        on: {
          click: () => {
            state.search = "";
            state.page = 1;
            if (ui && ui.search) ui.search.value = "";
            renderResults();
          }
        }
      })
    ]);
  }

  function th(label, opts = {}) {
    return h("th", {
      class: opts.class || "",
      text: label,
      title: opts.title || "",
      attrs: { scope: "col" }
    });
  }

  /** Display label and profile/team link for the first solver row of a problem. */
  function firstSolverLink(row) {
    if (!row) return null;
    const members = row.members || [];
    const isTeam = members.length > 1 || Boolean(row.teamId) || Boolean(row.teamName);
    if (isTeam && row.teamName) {
      return {
        text: String(row.teamName),
        href: row.teamId ? `/team/${encodeURIComponent(row.teamId)}` : ""
      };
    }
    const handle = members.length ? String(members[0][0] || "") : "";
    if (!handle) return null;
    return { text: handle, href: `/profile/${encodeURIComponent(handle)}` };
  }

  function buildTable(pageRows, start, firstRows) {
    const data = state.data;
    const contest = data.contest || {};
    const problems = data.problems || [];
    const isICPC = String(contest.type || "").toUpperCase() === "ICPC";
    const showHacks = !isICPC;
    const showCountry = state.mode === MODE_REGION;
    const ownKey = state.loggedHandle ? state.loggedHandle.toLowerCase() : "";

    const table = h("table", { class: "cfcs-table" });
    const thead = h("thead");
    const headRow = h("tr");
    headRow.append(
      th("#", {
        class: "cfcs-col-rank",
        title: showCountry ? "Rank within the selected ICPC region" : "Rank within the selected country"
      })
    );
    headRow.append(th("Global", { class: "cfcs-col-global", title: "Overall contest rank" }));
    headRow.append(th("Who", { class: "cfcs-col-who" }));
    if (showCountry) {
      headRow.append(th("Country", { class: "cfcs-col-country", title: "Participant's Codeforces profile country" }));
    }
    headRow.append(th("=", { class: "cfcs-col-score", title: isICPC ? "Solved" : "Points" }));
    if (isICPC) headRow.append(th("Penalty", { class: "cfcs-col-penalty" }));
    if (showHacks) headRow.append(th("*", { class: "cfcs-col-hacks", title: "Hacks (+ successful / − unsuccessful)" }));
    const leadingColumns = headRow.children.length;

    problems.forEach((problem) => {
      const [problemIndex, problemName, problemRating, problemPoints] = problem;
      const cell = h("th", {
        class: "cfcs-col-prob",
        title: `${problemIndex} — ${problemName}${problemRating ? ` (rating ${problemRating})` : ""}`,
        attrs: { scope: "col" }
      });
      cell.appendChild(
        h("a", {
          href: `/contest/${state.contestId}/problem/${encodeURIComponent(problemIndex)}`,
          text: problemIndex
        })
      );
      if (!isICPC && typeof problemPoints === "number" && problemPoints > 0) {
        cell.appendChild(h("span", { class: "cfcs-maxpts", text: Lib.formatScore(problemPoints) }));
      }
      headRow.append(cell);
    });

    thead.append(headRow);

    // Second header row: the handle (or team) that solved each problem first in
    // the current classification. Shown only once final data is available.
    if (Array.isArray(firstRows) && firstRows.some(Boolean)) {
      const scope = scopeShortLabel();
      const firstRow = h("tr", { class: "cfcs-first-solver-row" });
      const caption = h("th", {
        class: "cfcs-first-solver-caption",
        title: `First participant to solve each problem in ${scope}`,
        attrs: { colspan: String(leadingColumns) }
      });
      caption.appendChild(
        h("span", { class: "cfcs-first-solver-caption-inner" }, [
          h("span", { class: "cfcs-legend-swatch", attrs: { "aria-hidden": "true" } }),
          h("span", { class: "cfcs-first-solver-caption-text", text: `First to solve in ${scope}` })
        ])
      );
      firstRow.appendChild(caption);

      problems.forEach((problem, i) => {
        const problemIndex = problem[0];
        const solverRow = firstRows[i] || null;
        const solver = firstSolverLink(solverRow);
        const result = solverRow && (solverRow.results || [])[i];
        const time =
          result && typeof result[2] === "number" && Number.isFinite(result[2]) ? result[2] : null;
        const cell = h("th", {
          class: "cfcs-col-prob cfcs-first-solver-cell",
          title: solver
            ? `First to solve in ${scope}: ${solver.text}${time != null ? ` · ${Lib.formatTime(time)}` : ""}`
            : `No one in ${scope} solved ${problemIndex}`,
          attrs: { scope: "col" }
        });
        if (solver) {
          const linkOpts = {
            class: "cfcs-first-solver-link",
            text: solver.text,
            attrs: { "data-cfcs": "first-solver", "data-cfcs-problem": String(problemIndex) }
          };
          cell.appendChild(
            solver.href ? h("a", { ...linkOpts, href: solver.href }) : h("span", linkOpts)
          );
        } else {
          cell.appendChild(
            h("span", {
              class: "cfcs-first-solver-empty",
              text: "—",
              attrs: { "aria-hidden": "true" }
            })
          );
        }
        firstRow.appendChild(cell);
      });

      thead.appendChild(firstRow);
    }

    table.appendChild(thead);

    const tbody = h("tbody");
    pageRows.forEach((row, i) => {
      tbody.append(
        buildRow(row, start + i + 1, {
          isICPC,
          showHacks,
          showCountry,
          problemCount: problems.length,
          ownKey,
          contestId: state.contestId,
          problemIndexes: problems.map((problem) => String(problem[0] || "")),
          firstRows: firstRows || []
        })
      );
    });
    table.append(tbody);

    return h("div", { class: "cfcs-table-scroll" }, [table]);
  }

  function buildMemberNode(member, isOwn) {
    const handle = member[0];
    const country = member[1] || "";
    const rating = member[2];
    const rankTitle = member[3];
    const wrap = h("span", { class: "cfcs-user-wrap" });

    const flagSrc = countryFlagUrl(country);
    if (flagSrc) {
      wrap.append(
        h("img", {
          class: "cfcs-flag",
          src: flagSrc,
          alt: "",
          title: country,
          width: 18,
          height: 18,
          attrs: { loading: "lazy" }
        })
      );
    }

    const titleBits = [];
    if (rankTitle) titleBits.push(Lib.capitalize(rankTitle));
    if (typeof rating === "number") titleBits.push(`${rating} at contest`);

    wrap.append(
      h("a", {
        class: "cfcs-user " + Lib.ratingClass(rating),
        href: `/profile/${encodeURIComponent(handle)}`,
        text: handle,
        title: (titleBits.length ? titleBits.join(" · ") + " — " : "") + handle,
        attrs: { "data-cfcs-handle": handle }
      })
    );
    if (typeof rating === "number") {
      wrap.append(
        h("span", {
          class: "cfcs-rating-pill",
          text: String(rating),
          title: `Rating at contest: ${rating}`
        })
      );
    }
    if (isOwn) wrap.append(h("span", { class: "cfcs-you-tag", text: "you" }));
    return wrap;
  }

  function buildTeamNode(row, ownKey) {
    const wrap = h("span", { class: "cfcs-team" });
    if (row.teamName) {
      const nameNode = row.teamId
        ? h("a", {
            class: "cfcs-team-name",
            href: `/team/${encodeURIComponent(row.teamId)}`,
            text: row.teamName
          })
        : h("span", { class: "cfcs-team-name", text: row.teamName });
      wrap.append(h("span", { class: "cfcs-team-title" }, [nameNode]));
    }
    const members = h("span", { class: "cfcs-team-members" });
    for (const member of row.members || []) {
      const memberOwn = Boolean(ownKey) && String(member[0]).toLowerCase() === ownKey;
      members.append(buildMemberNode(member, memberOwn));
    }
    wrap.append(members);
    return wrap;
  }

  function buildRow(row, scopeRank, ctx) {
    const tr = h("tr", {
      attrs: row.participantId ? { participantId: String(row.participantId) } : null
    });
    const ownKey = ctx.ownKey;
    const isOwn =
      Boolean(ownKey) && (row.members || []).some((member) => String(member[0]).toLowerCase() === ownKey);
    if (isOwn) tr.className = "cfcs-own-row";

    tr.append(h("td", { class: "cfcs-col-rank cfcs-rank-cell", text: String(scopeRank) }));
    tr.append(h("td", { class: "cfcs-col-global cfcs-global-rank", text: String(row.rank) }));

    const who = h("td", { class: "cfcs-col-who" });
    const isTeam = (row.members || []).length > 1 || Boolean(row.teamId) || Boolean(row.teamName);
    if (isTeam) who.append(buildTeamNode(row, ownKey));
    else if (row.members && row.members[0]) who.append(buildMemberNode(row.members[0], isOwn));
    tr.append(who);

    if (ctx.showCountry) {
      const countries = [];
      for (const member of row.members || []) {
        const country = member[1] || "";
        if (country && !countries.includes(country)) countries.push(country);
      }
      tr.append(
        h("td", {
          class: "cfcs-col-country",
          text: countries.join(", "),
          title: countries.join(", ")
        })
      );
    }

    tr.append(h("td", { class: "cfcs-col-score cfcs-score-cell", text: Lib.formatScore(row.points) }));

    if (ctx.isICPC) {
      tr.append(
        h("td", {
          class: "cfcs-col-penalty",
          text: row.penalty == null ? "" : Lib.formatScore(row.penalty)
        })
      );
    }

    if (ctx.showHacks) {
      const hacksTd = h("td", { class: "cfcs-col-hacks" });
      const hacks = row.hacks || [0, 0];
      if (hacks[0] > 0) hacksTd.append(h("span", { class: "cfcs-hack-ok", text: `+${hacks[0]}` }));
      if (hacks[1] > 0) hacksTd.append(h("span", { class: "cfcs-hack-bad", text: `−${hacks[1]}` }));
      tr.append(hacksTd);
    }

    const results = row.results || [];
    const problemIndexes = ctx.problemIndexes || [];
    for (let i = 0; i < ctx.problemCount; i++) {
      const result = results[i] || [0, 0, null];
      const points = result[0];
      const rejected = result[1];
      const bestTime = result[2];
      const accepted = points > 0;
      const firstSolver = accepted && Boolean(ctx.firstRows) && ctx.firstRows[i] === row;
      const problemIndex = problemIndexes[i] || "";
      const cellClass =
        "cfcs-col-prob cfcs-prob-cell" +
        (problemIndex ? " cfcs-prob-clickable" : "") +
        (accepted ? " cfcs-prob-accepted" : "") +
        (firstSolver ? " cfcs-first-blood" : "");
      const cellAttrs = { contestId: ctx.contestId };
      if (problemIndex) cellAttrs["data-cfcs-problem"] = problemIndex;
      let cellTitle = problemIndex
        ? accepted
          ? "Click (or double-click / Ctrl+click) to view submissions"
          : "Double-click (or Ctrl+click) to view submission history"
        : "";
      if (firstSolver) {
        cellTitle = `First to solve in ${scopeShortLabel()} · ${cellTitle}`;
      }
      const cell = h("td", {
        class: cellClass,
        title: cellTitle,
        attrs: cellAttrs
      });

      if (accepted) {
        cell.append(
          h("span", {
            class: "cfcs-acc",
            text: ctx.isICPC ? (rejected > 0 ? `+${rejected}` : "+") : Lib.formatScore(points)
          })
        );
        if (bestTime != null) {
          cell.append(h("span", { class: "cfcs-time", text: Lib.formatTime(bestTime) }));
        }
      } else if (rejected > 0) {
        cell.append(h("span", { class: "cfcs-rej", text: `-${rejected}` }));
      }
      tr.append(cell);
    }

    return tr;
  }

  function buildPager(totalItems, start, pageCount, totalPages, currentPage) {
    const page = currentPage || state.page;
    const suffix = state.isPartial ? "+" : "";
    const pageSizeSelect = h("select", {
      class: "cfcs-page-size-select",
      attrs: { "aria-label": "Rows per page", "data-cfcs": "page-size" },
      on: { change: (event) => applyPageSize(Number(event.target.value)) }
    });
    for (const option of PAGE_SIZE_OPTIONS) {
      pageSizeSelect.appendChild(h("option", { value: String(option), text: String(option) }));
    }
    pageSizeSelect.value = String(state.pageSize);

    const info = h("div", { class: "cfcs-pager-info-group" }, [
      h("span", {
        class: "cfcs-pager-info",
        text: `Showing ${Lib.formatCount(start + 1)}–${Lib.formatCount(start + pageCount)} of ${Lib.formatCount(totalItems)}${suffix}`
      }),
      h("label", { class: "cfcs-page-size" }, [
        h("span", { text: "Rows per page" }),
        pageSizeSelect
      ])
    ]);
    const controls = h("div", {
      class: "cfcs-pager-controls",
      attrs: { role: "navigation", "aria-label": "Pagination" }
    });

    const arrowButton = (label, target, opts) =>
      h("button", {
        type: "button",
        class: "cfcs-page-btn cfcs-page-arrow",
        text: label,
        title: opts.title,
        attrs: { "aria-label": opts.title, disabled: opts.disabled || false },
        on: opts.disabled ? null : { click: () => goToPage(target) }
      });

    controls.append(
      arrowButton("«", 1, { title: "First page", disabled: page <= 1 }),
      arrowButton("‹", page - 1, { title: "Previous page", disabled: page <= 1 })
    );

    for (const item of Lib.buildPageList(page, totalPages)) {
      if (item === "…") {
        controls.append(h("span", { class: "cfcs-page-gap", text: "…", attrs: { "aria-hidden": "true" } }));
      } else if (item === page) {
        controls.append(
          h("span", {
            class: "cfcs-page-btn is-active",
            text: String(item),
            attrs: { "aria-current": "page", "aria-label": `Page ${item}, current page` }
          })
        );
      } else {
        controls.append(
          h("button", {
            type: "button",
            class: "cfcs-page-btn",
            text: String(item),
            title: `Page ${item}`,
            attrs: { "aria-label": `Page ${item}` },
            on: { click: () => goToPage(item) }
          })
        );
      }
    }

    controls.append(
      arrowButton("›", page + 1, { title: "Next page", disabled: page >= totalPages }),
      arrowButton("»", totalPages, { title: "Last page", disabled: page >= totalPages })
    );

    return h("div", { class: "cfcs-pager" }, [info, controls]);
  }

  function renderBanner(scopeRows) {
    const slot = ui.banner;
    slot.textContent = "";
    const own = state.own;
    if (!own) return;
    const ownCountry = own.country || "";
    if (!ownCountry) return;

    const ownRegionId = regionForCountry(ownCountry);
    const ownRegion = ownRegionId ? getRegion(ownRegionId) : null;
    const isICPC = String((state.data.contest || {}).type || "").toUpperCase() === "ICPC";
    const performance = (row) =>
      isICPC
        ? `${Lib.formatScore(row.points)} solved · ${Lib.formatScore(row.penalty)} penalty`
        : `${Lib.formatScore(row.points)} points`;

    let same = false;
    let rankScope = "";
    let viewedScope = "";

    if (state.mode === MODE_REGION) {
      const selectedRegion = getRegion(state.region);
      if (!selectedRegion) return;
      same = Boolean(ownRegion) && ownRegion.id === selectedRegion.id;
      rankScope = ownRegion ? ownRegion.short : ownCountry;
      viewedScope = selectedRegion.label;
    } else {
      if (!state.country) return;
      same = ownCountry.toLowerCase() === state.country.toLowerCase();
      rankScope = ownCountry;
      viewedScope = state.country;
    }

    if (same) {
      const index = scopeRows.indexOf(own.row);
      if (index < 0) return;
      const row = own.row;
      const details = `#${index + 1} in ${rankScope} · #${row.rank} overall · ${performance(row)}`;
      slot.appendChild(
        h("div", { class: "cfcs-banner cfcs-banner-own" }, [
          h("span", { class: "cfcs-banner-icon" }, [icon("user")]),
          h("div", { class: "cfcs-banner-text" }, [h("strong", { text: "Your position: " }), details]),
          h("button", {
            type: "button",
            class: "cfcs-banner-btn",
            text: "Go to my row",
            attrs: { "data-cfcs": "go-my-row" },
            on: { click: goToMyRow }
          })
        ])
      );
      return;
    }

    if (state.mode === MODE_REGION) {
      if (!ownRegion) return;
      slot.appendChild(
        h("div", { class: "cfcs-banner cfcs-banner-info" }, [
          h("span", { class: "cfcs-banner-icon" }, [icon("info")]),
          h("div", { class: "cfcs-banner-text" }, [
            "You're viewing ",
            h("strong", { text: viewedScope }),
            ", but your profile country is ",
            h("strong", { text: ownCountry }),
            ` (${ownRegion.short}).`
          ]),
          h("button", {
            type: "button",
            class: "cfcs-banner-btn",
            text: `Show ${ownRegion.short}`,
            attrs: { "data-cfcs": "show-own-region" },
            on: { click: () => applyRegion(ownRegion.id, { save: true, resetSearch: true }) }
          })
        ])
      );
      return;
    }

    slot.appendChild(
      h("div", { class: "cfcs-banner cfcs-banner-info" }, [
        h("span", { class: "cfcs-banner-icon" }, [icon("info")]),
        h("div", { class: "cfcs-banner-text" }, [
          "You're viewing ",
          h("strong", { text: viewedScope }),
          ", but your profile country is ",
          h("strong", { text: ownCountry }),
          "."
        ]),
        h("button", {
          type: "button",
          class: "cfcs-banner-btn",
          text: `Show ${ownCountry}`,
          on: { click: () => applyCountry(ownCountry, { save: true, resetSearch: true }) }
        })
      ])
    );
  }

  function populateScopeSelect() {
    if (!ui) return;
    const select = ui.select;
    select.textContent = "";
    if (state.mode === MODE_REGION) {
      select.appendChild(h("option", { value: "", text: "Select an ICPC region…" }));
      for (const region of ICPC_REGIONS) {
        select.appendChild(
          h("option", { value: region.id, text: region.label, title: region.description })
        );
      }
      select.value = state.region;
      select.setAttribute("aria-label", "Select ICPC region");
    } else {
      select.appendChild(h("option", { value: "", text: "Select a country…" }));
      for (const country of state.countryList) {
        select.appendChild(h("option", { value: country, text: country }));
      }
      select.value = state.country;
      select.setAttribute("aria-label", "Select country");
    }
    select.dataset.mode = state.mode;
  }

  function updateScopeControls() {
    if (!ui) return;
    const regionMode = state.mode === MODE_REGION;

    ui.modeCountryButton.classList.toggle("is-active", !regionMode);
    ui.modeCountryButton.setAttribute("aria-pressed", String(!regionMode));
    ui.modeRegionButton.classList.toggle("is-active", regionMode);
    ui.modeRegionButton.setAttribute("aria-pressed", String(regionMode));
    ui.titleText.nodeValue = regionMode ? "ICPC Region Standings" : "Country Standings";

    // Header branding: ACPC logo for Africa & Arab (ACPC), the selected
    // country's flag in Country view, and the generic globe otherwise.
    const showAcpcLogo = regionMode && state.region === "ACPC";
    const countryCode = !regionMode ? countryFlagCode(state.country) : "";
    const showCountryLogo = !regionMode && Boolean(countryCode);
    if (ui.logo) ui.logo.hidden = showAcpcLogo || showCountryLogo;
    if (ui.acpcLogo) ui.acpcLogo.hidden = !showAcpcLogo;
    if (ui.countryLogo) {
      ui.countryLogo.hidden = !showCountryLogo;
      if (showCountryLogo && ui.countryLogoImg) {
        const flagSrc = extensionAssetUrl("assets/flags/" + countryCode + ".png");
        if (ui.countryLogoImg.getAttribute("src") !== flagSrc) {
          ui.countryLogoImg.setAttribute("src", flagSrc);
        }
        ui.countryLogoImg.alt = `${state.country} flag`;
        ui.countryLogo.title = state.country;
      }
    }

    const selection = regionMode ? state.region : state.country;
    if (ui.select.dataset.mode !== state.mode) {
      populateScopeSelect();
    } else if (ui.select.value !== selection) {
      ui.select.value = selection;
    }

    const region = regionMode ? getRegion(state.region) : null;
    ui.scopeNote.textContent = "";
    if (region) {
      ui.scopeNote.append(
        h("strong", { text: region.title }),
        ` — ${region.description} Country membership follows each participant's Codeforces profile.`
      );
    }
  }

  function renderResults() {
    if (!ui || !state.data) return;
    updateScopeControls();
    updatePartialStrip();

    const scopeRows = rowsForScope();
    const hasSelection =
      state.mode === MODE_REGION ? Boolean(state.region) : Boolean(state.country);
    const query = state.search.trim();
    const matched = filterRows(scopeRows, query);
    const pageSize = state.pageSize;
    const totalPages = Math.max(1, Math.ceil(matched.length / pageSize));

    if (state.isPartial) {
      // Keep the requested page (e.g. from a shared ?page=2 link) so it is
      // restored when the final data arrives; only clamp the page we render now.
      state.page = Math.max(1, Math.floor(state.page) || 1);
    } else {
      state.page = Lib.clamp(Math.floor(state.page) || 1, 1, totalPages);
    }
    const effectivePage = Lib.clamp(state.page, 1, totalPages);
    const start = (effectivePage - 1) * pageSize;
    const pageRows = matched.slice(start, start + pageSize);

    const suffix = state.isPartial ? "+" : "";
    if (!hasSelection) {
      ui.count.textContent = "";
    } else if (query) {
      ui.count.textContent = `${Lib.formatCount(matched.length)}${suffix} ${matched.length === 1 ? "match" : "matches"}`;
    } else {
      ui.count.textContent = `${Lib.formatCount(scopeRows.length)}${suffix} ${scopeRows.length === 1 ? "participant" : "participants"}`;
    }

    renderBanner(scopeRows);

    ui.results.textContent = "";
    if (!hasSelection) {
      ui.results.appendChild(buildPromptState());
    } else if (state.isPartial && !matched.length) {
      ui.results.appendChild(buildPartialWaitingState(query));
    } else if (!scopeRows.length) {
      ui.results.appendChild(buildEmptyScopeState());
    } else if (!matched.length) {
      ui.results.appendChild(buildNoMatchesState(query));
    } else {
      const fragment = document.createDocumentFragment();
      const problemCount = (state.data.problems || []).length;
      const firstRows =
        !state.isPartial && problemCount > 0
          ? Lib.computeFirstSolvers(scopeRows, problemCount)
          : new Array(problemCount).fill(null);

      if (problemCount > 0) {
        const hint = h("div", { class: "cfcs-table-hint" });
        if (!state.isPartial && firstRows.some(Boolean)) {
          hint.append(
            h("span", { class: "cfcs-legend" }, [
              h("span", { class: "cfcs-legend-swatch", attrs: { "aria-hidden": "true" } }),
              `First to solve in ${scopeShortLabel()}`
            ]),
            h("span", { class: "cfcs-hint-sep", text: "·" })
          );
        }
        hint.append(
          h("span", {
            text: "Double-click (or Ctrl+click) a cell to view submission history — or click a green score."
          })
        );
        fragment.appendChild(hint);
      }
      fragment.appendChild(buildTable(pageRows, start, firstRows));
      fragment.appendChild(buildPager(matched.length, start, pageRows.length, totalPages, effectivePage));
      ui.results.appendChild(fragment);
    }

    syncUrl();
  }

  // -------------------------------------------------------------------------
  // Table interactions: standard Codeforces submission history / source popups
  // -------------------------------------------------------------------------

  let singleClickTimer = 0;

  function clearSingleClickTimer() {
    if (singleClickTimer) {
      clearTimeout(singleClickTimer);
      singleClickTimer = 0;
    }
  }

  function postHistoryRequest(message) {
    try {
      window.postMessage(
        {
          __cfcsStandings: "history",
          kind: message.kind,
          participantId: message.participantId,
          problemIndex: message.problemIndex || "",
          contestId: message.contestId,
          loggedIn: Boolean(state.loggedHandle)
        },
        "*"
      );
      return true;
    } catch (_) {
      return false;
    }
  }

  function openProblemHistoryForCell(cell) {
    const row = cell.closest("tr");
    if (!row) return false;
    const participantId = row.getAttribute("participantId") || "";
    const problemIndex = cell.getAttribute("data-cfcs-problem") || "";
    const contestId = cell.getAttribute("contestId") || state.contestId;
    if (!/^\d+$/.test(participantId) || !problemIndex || !/^\d+$/.test(contestId)) {
      return false;
    }
    return postHistoryRequest({ kind: "problem", participantId, problemIndex, contestId });
  }

  function openContestantHistoryForRow(row) {
    const participantId = row.getAttribute("participantId") || "";
    if (!/^\d+$/.test(participantId)) return false;
    return postHistoryRequest({
      kind: "contestant",
      participantId,
      problemIndex: "",
      contestId: state.contestId
    });
  }

  function handleStandingsClick(event) {
    const target = event.target && event.target.closest ? event.target : null;
    if (!target) return;
    const cell = target.closest("td.cfcs-prob-cell");
    if (!cell) {
      clearSingleClickTimer();
      return;
    }

    if (event.ctrlKey || event.metaKey) {
      clearSingleClickTimer();
      if (openProblemHistoryForCell(cell)) event.preventDefault();
      return;
    }

    // Single click opens history for accepted (green) cells. Wait briefly so a
    // double-click does not trigger both the single-click and double-click paths.
    if (event.detail > 1) return;
    if (!cell.querySelector(".cfcs-acc")) return;
    if (!(cell.getAttribute("data-cfcs-problem") || "")) return;

    clearSingleClickTimer();
    singleClickTimer = window.setTimeout(() => {
      singleClickTimer = 0;
      openProblemHistoryForCell(cell);
    }, 240);
  }

  function handleStandingsDoubleClick(event) {
    const target = event.target && event.target.closest ? event.target : null;
    if (!target) return;

    const cell = target.closest("td.cfcs-prob-cell");
    if (cell) {
      clearSingleClickTimer();
      if (openProblemHistoryForCell(cell)) event.preventDefault();
      return;
    }

    const who = target.closest("td.cfcs-col-who");
    if (who && !target.closest("a, button")) {
      clearSingleClickTimer();
      const row = who.closest("tr");
      if (row && openContestantHistoryForRow(row)) event.preventDefault();
    }
  }

  function bindTableInteractions() {
    if (!rootEl || rootEl.dataset.cfcsInteractions === "1") return;
    rootEl.dataset.cfcsInteractions = "1";
    rootEl.addEventListener("click", handleStandingsClick);
    rootEl.addEventListener("dblclick", handleStandingsDoubleClick);
  }

  // -------------------------------------------------------------------------
  // User actions
  // -------------------------------------------------------------------------

  function resetSearchState() {
    state.search = "";
    if (ui && ui.search) ui.search.value = "";
  }

  function onScopeSelectChange(value) {
    if (state.mode === MODE_REGION) applyRegion(value, { save: true, resetSearch: true });
    else applyCountry(value, { save: true, resetSearch: true });
  }

  function applyPageSize(size) {
    const value = PAGE_SIZE_OPTIONS.includes(Number(size)) ? Number(size) : DEFAULT_PAGE_SIZE;
    if (value === state.pageSize) return;
    state.pageSize = value;
    state.settings.pageSize = value;
    state.page = 1;
    persistSettings({ pageSize: value });
    renderResults();
  }

  function applyCountry(country, { save = false, resetSearch = true } = {}) {
    const canonical = canonicalizeCountry(country, state.countryList);
    ensureCountryInList(canonical);
    state.mode = MODE_COUNTRY;
    state.country = canonical;
    state.page = 1;

    if (resetSearch) resetSearchState();

    if (save) {
      if (canonical) state.settings.lastCountry = canonical;
      state.settings.defaultView = MODE_COUNTRY;
      persistSettings(
        canonical
          ? { lastCountry: canonical, defaultView: MODE_COUNTRY }
          : { defaultView: MODE_COUNTRY }
      );
    }
    renderResults();
  }

  function applyRegion(regionId, { save = false, resetSearch = true } = {}) {
    const canonical = canonicalRegion(regionId);
    state.mode = MODE_REGION;
    state.region = canonical;
    state.page = 1;

    if (resetSearch) resetSearchState();

    if (save) {
      state.settings.defaultView = MODE_REGION;
      const updates = { defaultView: MODE_REGION };
      if (canonical) {
        state.settings.lastRegion = canonical;
        updates.lastRegion = canonical;
      }
      persistSettings(updates);
    }
    renderResults();
  }

  function setMode(mode) {
    const target = mode === MODE_REGION ? MODE_REGION : MODE_COUNTRY;
    if (target === state.mode) return;

    state.page = 1;
    resetSearchState();

    if (target === MODE_REGION) {
      let region = regionForCountry(state.country);
      if (!region && state.own && state.own.country) region = regionForCountry(state.own.country);
      if (!region) region = canonicalRegion(state.region) || canonicalRegion(state.settings.lastRegion);
      state.mode = MODE_REGION;
      state.region = region;
      state.settings.defaultView = MODE_REGION;
      const updates = { defaultView: MODE_REGION };
      if (region) {
        state.settings.lastRegion = region;
        updates.lastRegion = region;
      }
      persistSettings(updates);
    } else {
      state.mode = MODE_COUNTRY;
      state.settings.defaultView = MODE_COUNTRY;
      persistSettings({ defaultView: MODE_COUNTRY });
    }
    renderResults();
  }

  function goToPage(page) {
    if (!ui) return;
    state.page = Math.max(1, Math.floor(page) || 1);
    renderResults();
    if (rootEl) {
      const reduce =
        window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      try {
        rootEl.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      } catch (_) {
        rootEl.scrollIntoView();
      }
    }
  }

  function scrollToOwnRow() {
    if (!ui || !ui.root) return;
    const row = ui.root.querySelector("tr.cfcs-own-row");
    if (!row) return;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    try {
      row.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    } catch (_) {
      row.scrollIntoView();
    }
    row.classList.remove("cfcs-row-flash");
    void row.offsetWidth;
    row.classList.add("cfcs-row-flash");
    setTimeout(() => {
      try {
        row.classList.remove("cfcs-row-flash");
      } catch (_) {
        /* ignore */
      }
    }, 1800);
  }

  function goToMyRow() {
    if (!state.own) return;
    const scopeRows = rowsForScope();
    const index = scopeRows.indexOf(state.own.row);
    if (index < 0) return;
    resetSearchState();
    state.page = Math.floor(index / state.pageSize) + 1;
    renderResults();
    requestAnimationFrame(() => requestAnimationFrame(scrollToOwnRow));
  }

  // -------------------------------------------------------------------------
  // Bootstrap
  // -------------------------------------------------------------------------

  async function init() {
    const cid = getContestIdFromPath(location.pathname);
    if (!cid) return;
    if (!document.querySelector("div.datatable table.standings")) return;

    state.contestId = cid;
    injectTab(cid);

    if (!isCountryMode()) return;

    markTabActive(true);
    const datatable = hideNativeStandings();
    if (!datatable) return;

    rootEl = document.getElementById("cfcs-root");
    if (!rootEl) {
      rootEl = h("div", { id: "cfcs-root", class: "cfcs-root", attrs: { "data-cfcs-root": "1" } });
      datatable.parentNode.insertBefore(rootEl, datatable);
    }
    bindTableInteractions();

    const params = new URLSearchParams(location.search);
    state.initialUrlCountry = params.get("country") || "";
    state.initialUrlRegion = params.get("region") || "";
    const viewParam = params.get("view");
    if (state.initialUrlRegion || viewParam === VIEW_REGION) {
      state.initialMode = MODE_REGION;
    } else if (state.initialUrlCountry || viewParam === VIEW_COUNTRY) {
      state.initialMode = MODE_COUNTRY;
    } else {
      state.initialMode = ""; // fall back to the saved default view
    }
    const participantsParam = params.get("participants");
    state.initialParticipants =
      participantsParam === "all" ? "all" : participantsParam === "official" ? "official" : "";
    const pageNum = parseInt(params.get("page") || "1", 10);
    state.initialPage = Number.isFinite(pageNum) && pageNum >= 1 ? pageNum : 1;
    state.loggedHandle = getLoggedInHandle();

    renderLoading("Loading Country & Region Standings", "Connecting to Codeforces…");
    state.settings = await getSettings();
    state.pageSize = state.settings.pageSize;
    state.participants =
      state.initialParticipants ||
      (state.settings.defaultParticipants === "all" ? "all" : "official");
    await loadAndShow({ force: false, preserve: false });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
