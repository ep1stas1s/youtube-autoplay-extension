(function attachPopup(root) {
  function resolveShared() {
    if (typeof module !== "undefined" && module.exports) {
      return require("./shared");
    }

    if (!root.YoutubeAutoplayShared) {
      throw new Error("YoutubeAutoplayShared is not available");
    }

    return root.YoutubeAutoplayShared;
  }

  const shared = resolveShared();

  const FALLBACK_MESSAGES = {
    en: {
      extName: "YouTube Tab Autoplay",
      popupTitle: "Current window playlist",
      refreshButton: "Refresh",
      startButton: "Start",
      initialStatus: "Loading YouTube tabs in current window...",
      emptyQueue: "No playable YouTube tabs in current window.",
      loadingTabs: "Loading YouTube tabs in current window...",
      noPlayableTabs: "No playable YouTube tabs in current window.",
      videosReady: "$COUNT$ videos ready.",
      scanFailed: "Could not load current window tabs.",
      startingPlayback: "Starting autoplay...",
      startFailed: "Could not start autoplay.",
      videoLabel: "Video",
      shortsLabel: "Shorts",
      videoListLabel: "Video list",
      playlistTab: "Playlist",
      settingsTab: "Settings",
      autoStartLabel: "Auto continue playback",
      autoStartHint: "When enabled, playback starts from the current YouTube tab toward the right tabs.",
      shortcutLabel: "Start shortcut",
      shortcutHint: "Set or change the shortcut in Chrome extension shortcuts.",
      shortcutSettingsButton: "Configure"
    },
    ko: {
      extName: "유튜브 탭 자동 재생",
      popupTitle: "현재 창 재생 목록",
      refreshButton: "새로고침",
      startButton: "시작",
      initialStatus: "현재 창의 유튜브 탭을 불러오는 중...",
      emptyQueue: "현재 창에서 재생할 수 있는 유튜브 탭이 없습니다.",
      loadingTabs: "현재 창의 유튜브 탭을 불러오는 중...",
      noPlayableTabs: "현재 창에서 재생 가능한 유튜브 탭이 없습니다.",
      videosReady: "$COUNT$개의 영상을 준비했습니다.",
      scanFailed: "현재 창의 탭을 불러오지 못했습니다.",
      startingPlayback: "자동 재생을 시작하는 중...",
      startFailed: "자동 재생을 시작하지 못했습니다.",
      videoLabel: "영상",
      shortsLabel: "쇼츠",
      videoListLabel: "영상 목록",
      playlistTab: "목록",
      settingsTab: "설정",
      autoStartLabel: "자동 이어재생",
      autoStartHint: "켜면 현재 YouTube 탭부터 오른쪽 탭까지 자동으로 순차 재생합니다.",
      shortcutLabel: "시작 단축키",
      shortcutHint: "Chrome 확장 프로그램 단축키 설정에서 키 조합을 지정할 수 있습니다.",
      shortcutSettingsButton: "설정하기"
    }
  };

  const AUTO_START_ENABLED_KEY = "youtubeAutoplayAutoStartEnabled";

  function normalizeLanguage(language) {
    return String(language || "").toLowerCase().startsWith("ko") ? "ko" : "en";
  }

  function getPreferredLanguage(chrome) {
    let language = "ko";

    if (chrome.i18n && typeof chrome.i18n.getUILanguage === "function") {
      language = normalizeLanguage(chrome.i18n.getUILanguage());
    } else if (root.navigator && (root.navigator.language || root.navigator.userLanguage)) {
      language = normalizeLanguage(root.navigator.language || root.navigator.userLanguage);
    }

    return language;
  }

  function createTranslator(chrome, preferredLanguage) {
    const language = preferredLanguage || getPreferredLanguage(chrome);

    return function translate(key, substitutions) {
      if (chrome.i18n && typeof chrome.i18n.getMessage === "function") {
        const message = chrome.i18n.getMessage(key, substitutions || []);

        if (message) {
          return message;
        }
      }

      const fallback = FALLBACK_MESSAGES[language][key] || FALLBACK_MESSAGES.en[key] || key;
      const values = Array.isArray(substitutions) ? substitutions : [substitutions];
      return values.reduce((message, value, index) => {
        const placeholder = index === 0 ? "$COUNT$" : `$${index + 1}$`;
        return message.replaceAll(placeholder, String(value));
      }, fallback);
    };
  }

  function setText(document, id, value) {
    const element = document.getElementById(id);

    if (element) {
      element.textContent = value;
    }
  }

  function localizeDocument(document, t, chrome) {
    if ("title" in document) {
      document.title = t("extName");
    }

    if (document.documentElement) {
      document.documentElement.lang = normalizeLanguage(
        getPreferredLanguage(chrome)
      );
    }

    setText(document, "popup-eyebrow", t("extName"));
    setText(document, "popup-title", t("popupTitle"));
    setText(document, "refresh-button", t("refreshButton"));
    setText(document, "start-button", t("startButton"));
    setText(document, "popup-status", t("initialStatus"));
    setText(document, "playlist-tab-button", t("playlistTab"));
    setText(document, "settings-tab-button", t("settingsTab"));
    setText(document, "auto-start-label", t("autoStartLabel"));
    setText(document, "auto-start-hint", t("autoStartHint"));
    setText(document, "shortcut-label", t("shortcutLabel"));
    setText(document, "shortcut-hint", t("shortcutHint"));
    setText(document, "shortcut-settings-button", t("shortcutSettingsButton"));

    const queuePanel = document.getElementById("queue-panel");

    if (queuePanel) {
      queuePanel.setAttribute("aria-label", t("videoListLabel"));
    }
  }

  function moveItem(items, fromIndex, toIndex) {
    const next = items.slice();

    if (fromIndex === toIndex) {
      return next;
    }

    const [item] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, item);
    return next;
  }

  function createPopupController({ document, chrome, closeWindow }) {
    const statusEl = document.getElementById("popup-status");
    const listEl = document.getElementById("queue-list");
    const startButton = document.getElementById("start-button");
    const refreshButton = document.getElementById("refresh-button");
    const playlistTabButton = document.getElementById("playlist-tab-button");
    const settingsTabButton = document.getElementById("settings-tab-button");
    const playlistView = document.getElementById("playlist-view");
    const settingsView = document.getElementById("settings-view");
    const autoStartToggle = document.getElementById("auto-start-toggle");
    const shortcutSettingsButton = document.getElementById("shortcut-settings-button");
    const language = getPreferredLanguage(chrome);
    const t = createTranslator(chrome, language);

    if (!statusEl || !listEl || !startButton || !refreshButton) {
      return null;
    }

    localizeDocument(document, t, chrome);

    const state = {
      queue: [],
      draggingIndex: null,
      isScanning: false
    };

    function getLocalStorage() {
      return chrome.storage &&
        chrome.storage.local &&
        typeof chrome.storage.local.get === "function" &&
        typeof chrome.storage.local.set === "function"
        ? chrome.storage.local
        : null;
    }

    function setStatus(message) {
      statusEl.textContent = message;
    }

    function updateControls() {
      startButton.disabled = state.isScanning || state.queue.length === 0;
      refreshButton.disabled = state.isScanning;
      listEl.setAttribute("aria-busy", state.isScanning ? "true" : "false");
    }

    function selectView(viewName) {
      const isSettings = viewName === "settings";

      if (playlistView) {
        playlistView.hidden = isSettings;
      }

      if (settingsView) {
        settingsView.hidden = !isSettings;
      }

      if (playlistTabButton) {
        playlistTabButton.setAttribute("aria-selected", isSettings ? "false" : "true");
      }

      if (settingsTabButton) {
        settingsTabButton.setAttribute("aria-selected", isSettings ? "true" : "false");
      }
    }

    async function loadAutoStartSetting() {
      const localStorage = getLocalStorage();

      if (!autoStartToggle || !localStorage) {
        return;
      }

      try {
        const values = await localStorage.get(AUTO_START_ENABLED_KEY);
        autoStartToggle.checked = values && values[AUTO_START_ENABLED_KEY] === true;
      } catch (_error) {
        autoStartToggle.checked = false;
      }
    }

    async function saveAutoStartSetting() {
      const localStorage = getLocalStorage();

      if (!autoStartToggle || !localStorage) {
        return;
      }

      await localStorage.set({ [AUTO_START_ENABLED_KEY]: autoStartToggle.checked === true });
    }

    function renderEmptyState() {
      const item = document.createElement("li");
      item.className = "queue-empty";
      item.textContent = t("emptyQueue");
      item.setAttribute("role", "presentation");
      listEl.appendChild(item);
    }

    function beginDrag(index, event) {
      state.draggingIndex = index;

      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";

        try {
          event.dataTransfer.setData("text/plain", String(index));
        } catch (_error) {
          // Some test doubles do not implement setData.
        }
      }
    }

    function endDrag() {
      state.draggingIndex = null;
    }

    function moveDraggedItem(targetIndex) {
      if (state.draggingIndex === null || state.draggingIndex === targetIndex) {
        return;
      }

      state.queue = moveItem(state.queue, state.draggingIndex, targetIndex);
      state.draggingIndex = null;
      renderQueue();
    }

    function renderItem(entry, index) {
      const item = document.createElement("li");
      item.className = "queue-item";
      item.draggable = true;
      item.dataset.index = String(index);

      const handle = document.createElement("span");
      handle.className = "drag-handle";
      handle.setAttribute("aria-hidden", "true");
      handle.textContent = "⋮⋮";

      const content = document.createElement("div");
      content.className = "queue-item-body";

      const header = document.createElement("div");
      header.className = "queue-item-header";

      const title = document.createElement("span");
      title.className = "queue-item-title";
      title.title = entry.title;
      title.textContent = entry.title;

      const kind = document.createElement("span");
      kind.className = `kind-label kind-label-${entry.kind}`;
      kind.textContent = entry.kind === "shorts" ? t("shortsLabel") : t("videoLabel");

      const url = document.createElement("span");
      url.className = "queue-item-url";
      url.title = entry.url;
      url.textContent = entry.url;

      header.append(title, kind);
      content.append(header, url);
      item.append(handle, content);

      item.addEventListener("dragstart", (event) => {
        beginDrag(index, event);
      });

      item.addEventListener("dragover", (event) => {
        if (state.draggingIndex === null || state.draggingIndex === index) {
          return;
        }

        event.preventDefault();

        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = "move";
        }
      });

      item.addEventListener("drop", (event) => {
        event.preventDefault();
        moveDraggedItem(index);
      });

      item.addEventListener("dragend", () => {
        endDrag();
      });

      return item;
    }

    function renderQueue() {
      listEl.replaceChildren();

      if (state.queue.length === 0) {
        renderEmptyState();
      } else {
        state.queue.forEach((entry, index) => {
          listEl.appendChild(renderItem(entry, index));
        });
      }

      updateControls();
    }

    async function injectContentScripts(tabId) {
      if (!chrome.scripting || typeof chrome.scripting.executeScript !== "function") {
        throw new Error("scripting unavailable");
      }

      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["shared.js", "content.js"]
      });
    }

    async function inspectTab(tab) {
      const message = { type: "youtube-autoplay:inspect" };

      try {
        return await chrome.tabs.sendMessage(tab.id, message);
      } catch (_error) {
        await injectContentScripts(tab.id);
        return chrome.tabs.sendMessage(tab.id, message);
      }
    }

    async function scanCurrentWindow() {
      state.isScanning = true;
      setStatus(t("loadingTabs"));
      renderQueue();

      try {
        const tabs = await chrome.tabs.query({ currentWindow: true });
        const playableTabs = (Array.isArray(tabs) ? tabs : [])
          .filter((tab) => tab && typeof tab.url === "string" && shared.isPlayableYoutubeUrl(tab.url))
          .sort((left, right) => {
            const leftIndex = typeof left.index === "number" ? left.index : 0;
            const rightIndex = typeof right.index === "number" ? right.index : 0;

            if (leftIndex !== rightIndex) {
              return leftIndex - rightIndex;
            }

            return (left.id || 0) - (right.id || 0);
          });

        const queue = [];

        for (const tab of playableTabs) {
          let entry = null;
          let inspectFailed = false;

          try {
            const response = await inspectTab(tab);

            if (response && response.playable === true) {
              entry = shared.buildQueueEntry({
                tabId: tab.id,
                windowId: tab.windowId,
                url: response.url || tab.url,
                title: response.title || tab.title,
                language
              });
            }
          } catch (_error) {
            inspectFailed = true;
          }

          if (!entry && inspectFailed) {
            entry = shared.buildQueueEntry({
              tabId: tab.id,
              windowId: tab.windowId,
              url: tab.url,
              title: tab.title,
              language
            });
          }

          if (entry) {
            queue.push(entry);
          }
        }

        state.queue = queue;

        if (queue.length === 0) {
          setStatus(t("noPlayableTabs"));
        } else {
          setStatus(t("videosReady", [String(queue.length)]));
        }
      } catch (_error) {
        state.queue = [];
        setStatus(t("scanFailed"));
      } finally {
        state.isScanning = false;
        renderQueue();
      }
    }

    async function startQueue() {
      if (state.queue.length === 0) {
        return;
      }

      state.isScanning = true;
      setStatus(t("startingPlayback"));
      updateControls();

      try {
        const response = await chrome.runtime.sendMessage({
          type: "youtube-autoplay:start",
          queue: state.queue
        });

        if (response && response.ok === false) {
          throw new Error(response.reason || "start failed");
        }

        closeWindow();
      } catch (_error) {
        state.isScanning = false;
        setStatus(t("startFailed"));
        updateControls();
      }
    }

    startButton.addEventListener("click", () => {
      void startQueue();
    });

    refreshButton.addEventListener("click", () => {
      void scanCurrentWindow();
    });

    if (playlistTabButton) {
      playlistTabButton.addEventListener("click", () => {
        selectView("playlist");
      });
    }

    if (settingsTabButton) {
      settingsTabButton.addEventListener("click", () => {
        selectView("settings");
      });
    }

    if (autoStartToggle) {
      autoStartToggle.addEventListener("change", () => {
        void saveAutoStartSetting();
      });
    }

    if (shortcutSettingsButton) {
      shortcutSettingsButton.addEventListener("click", () => {
        if (chrome.tabs && typeof chrome.tabs.create === "function") {
          void chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
        }
      });
    }

    void loadAutoStartSetting();
    renderQueue();

    return {
      scanCurrentWindow,
      getState() {
        return {
          queue: state.queue.slice(),
          draggingIndex: state.draggingIndex,
          isScanning: state.isScanning
        };
      }
    };
  }

  function initPopup() {
    if (!root.document || !root.chrome) {
      return null;
    }

    const controller = createPopupController({
      document: root.document,
      chrome: root.chrome,
      closeWindow: () => {
        if (typeof root.close === "function") {
          root.close();
        }
      }
    });

    if (controller) {
      void controller.scanCurrentWindow();
    }

    return controller;
  }

  const api = {
    moveItem,
    createTranslator,
    getPreferredLanguage,
    createPopupController,
    initPopup
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  root.YoutubeAutoplayPopup = api;

  if (root.document && root.chrome) {
    if (root.document.readyState === "loading") {
      root.document.addEventListener("DOMContentLoaded", () => {
        initPopup();
      }, { once: true });
    } else {
      initPopup();
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
