(function attachBackground(root) {
  function resolveShared() {
    if (typeof module !== "undefined" && module.exports) {
      return require("./shared");
    }

    if (!root.YoutubeAutoplayShared && typeof root.importScripts === "function") {
      root.importScripts("shared.js");
    }

    if (!root.YoutubeAutoplayShared) {
      throw new Error("YoutubeAutoplayShared is not available");
    }

    return root.YoutubeAutoplayShared;
  }

  const shared = resolveShared();
  const QUEUE_STATE_KEY = "youtubeAutoplayQueueState";
  const AUTO_START_ENABLED_KEY = "youtubeAutoplayAutoStartEnabled";

  function createQueueController(chromeApi) {
    let queue = [];
    let currentIndex = -1;
    let currentEntry = null;
    let resumeIndex = 0;
    let runId = 0;
    let storageWriteChain = Promise.resolve();

    function getState() {
      return {
        queue: queue.slice(),
        currentIndex
      };
    }

    function getSessionStorage() {
      return chromeApi &&
        chromeApi.storage &&
        chromeApi.storage.session &&
        typeof chromeApi.storage.session.get === "function" &&
        typeof chromeApi.storage.session.set === "function"
        ? chromeApi.storage.session
        : null;
    }

    function exportQueueState() {
      return {
        queue: queue.slice(),
        currentIndex,
        currentEntry,
        resumeIndex,
        runId
      };
    }

    async function saveQueueState(candidateRunId) {
      if (candidateRunId !== undefined && !isCurrentRun(candidateRunId)) {
        return;
      }

      const sessionStorage = getSessionStorage();

      if (!sessionStorage) {
        return;
      }

      storageWriteChain = storageWriteChain
        .catch(() => {})
        .then(async () => {
          if (candidateRunId !== undefined && !isCurrentRun(candidateRunId)) {
            return;
          }

          try {
            await sessionStorage.set({ [QUEUE_STATE_KEY]: exportQueueState() });
          } catch (_error) {
            // Keep the in-memory controller usable when session storage is unavailable.
          }
        });

      await storageWriteChain;
    }

    function importQueueState(state) {
      if (!state || !Array.isArray(state.queue)) {
        return false;
      }

      queue = state.queue.map((entry) => shared.buildQueueEntry(entry)).filter(Boolean);
      currentIndex = Number.isInteger(state.currentIndex) ? state.currentIndex : -1;
      currentEntry = state.currentEntry ? shared.buildQueueEntry(state.currentEntry) : null;
      resumeIndex = Number.isInteger(state.resumeIndex) ? state.resumeIndex : 0;
      runId = Number.isInteger(state.runId) ? state.runId : runId;

      if (queue.length === 0) {
        currentIndex = -1;
        currentEntry = null;
        resumeIndex = 0;
      }

      return true;
    }

    async function restoreQueueState() {
      const sessionStorage = getSessionStorage();

      if (!sessionStorage) {
        return false;
      }

      try {
        const values = await sessionStorage.get(QUEUE_STATE_KEY);
        return importQueueState(values && values[QUEUE_STATE_KEY]);
      } catch (_error) {
        return false;
      }
    }

    function resetQueue() {
      queue = [];
      currentIndex = -1;
      currentEntry = null;
      resumeIndex = 0;
    }

    function isCurrentRun(candidateRunId) {
      return candidateRunId === runId;
    }

    async function getPlayableTab(entry) {
      try {
        const tab = await chromeApi.tabs.get(entry.tabId);

        if (!tab || typeof tab.url !== "string") {
          return null;
        }

        if (!shared.isPlayableYoutubeUrl(tab.url)) {
          return null;
        }

        return tab;
      } catch (_error) {
        return null;
      }
    }

    function classifyPlayResponse(response) {
      if (!response) {
        return "skip";
      }

      if (response.reason === "play-blocked") {
        return "wait";
      }

      if (response.ok !== true) {
        return "skip";
      }

      if (response.ended === true) {
        return "next";
      }

      if (response.ended === false) {
        return "wait";
      }

      return "skip";
    }

    async function injectContentScripts(tabId) {
      if (!chromeApi.scripting || typeof chromeApi.scripting.executeScript !== "function") {
        return;
      }

      await chromeApi.scripting.executeScript({
        target: { tabId },
        files: ["shared.js", "content.js"]
      });
    }

    async function sendPlayMessage(tabId) {
      return chromeApi.tabs.sendMessage(tabId, {
        type: "youtube-autoplay:play"
      });
    }

    async function sendPlayMessageWithRetry(tabId) {
      try {
        return await sendPlayMessage(tabId);
      } catch (_error) {
        await injectContentScripts(tabId);
        return sendPlayMessage(tabId);
      }
    }

    async function playEntry(candidateRunId, entry, index) {
      if (!isCurrentRun(candidateRunId)) {
        return "stale";
      }

      const tab = await getPlayableTab(entry);

      if (!isCurrentRun(candidateRunId)) {
        return "stale";
      }

      if (!tab) {
        return "skip";
      }

      try {
        await chromeApi.tabs.update(entry.tabId, { active: true });
      } catch (_error) {
        return "skip";
      }

      if (isCurrentRun(candidateRunId)) {
        currentIndex = index;
        currentEntry = entry;
        resumeIndex = index + 1;
        await saveQueueState(candidateRunId);
      }

      let response;

      try {
        response = await sendPlayMessageWithRetry(entry.tabId);
      } catch (_error) {
        return "skip";
      }

      if (!isCurrentRun(candidateRunId)) {
        return "stale";
      }

      return classifyPlayResponse(response);
    }

    async function advanceFrom(candidateRunId, startIndex) {
      for (let index = startIndex; index < queue.length; index += 1) {
        if (!isCurrentRun(candidateRunId)) {
          return;
        }

        const outcome = await playEntry(candidateRunId, queue[index], index);

        if (!isCurrentRun(candidateRunId)) {
          return;
        }

        if (outcome === "stale") {
          return;
        }

        if (outcome === "skip" || outcome === "next") {
          continue;
        }

        if (outcome === "wait") {
          await saveQueueState(candidateRunId);
          return;
        }
      }

      if (isCurrentRun(candidateRunId)) {
        resetQueue();
        await saveQueueState(candidateRunId);
      }
    }

    async function start(nextQueue) {
      runId += 1;
      const candidateRunId = runId;
      const nextEntries = Array.isArray(nextQueue)
        ? nextQueue.map((entry) => shared.buildQueueEntry(entry)).filter(Boolean)
        : [];

      queue = nextEntries;
      currentIndex = -1;
      currentEntry = null;
      resumeIndex = 0;
      await saveQueueState(candidateRunId);

      if (queue.length === 0) {
        resetQueue();
        await saveQueueState(candidateRunId);
        return;
      }

      await advanceFrom(candidateRunId, 0);
    }

    async function handleEnded(tabId) {
      if (!currentEntry || queue.length === 0) {
        await restoreQueueState();
      }

      if (!currentEntry || currentEntry.tabId !== tabId) {
        return;
      }

      const candidateRunId = runId;
      await advanceFrom(candidateRunId, resumeIndex);
    }

    return {
      start,
      handleEnded,
      getState
    };
  }

  function createAutoStartController(chromeApi, queueController) {
    let startChain = Promise.resolve();

    function getLocalStorage() {
      return chromeApi &&
        chromeApi.storage &&
        chromeApi.storage.local &&
        typeof chromeApi.storage.local.get === "function"
        ? chromeApi.storage.local
        : null;
    }

    async function isEnabled() {
      const localStorage = getLocalStorage();

      if (!localStorage) {
        return false;
      }

      try {
        const values = await localStorage.get(AUTO_START_ENABLED_KEY);
        return values && values[AUTO_START_ENABLED_KEY] === true;
      } catch (_error) {
        return false;
      }
    }

    function isQueueActive() {
      if (!queueController || typeof queueController.getState !== "function") {
        return false;
      }

      const state = queueController.getState();
      return state && Array.isArray(state.queue) && state.queue.length > 0;
    }

    async function buildQueueFromTab(tabId, windowId) {
      const activeTab = await chromeApi.tabs.get(tabId);

      if (!activeTab || typeof activeTab.url !== "string" || !shared.isPlayableYoutubeUrl(activeTab.url)) {
        return [];
      }

      const activeIndex = typeof activeTab.index === "number" ? activeTab.index : 0;
      const targetWindowId = activeTab.windowId !== undefined ? activeTab.windowId : windowId;
      const tabs = await chromeApi.tabs.query({ windowId: targetWindowId });

      return (Array.isArray(tabs) ? tabs : [])
        .filter((tab) => (
          tab &&
          typeof tab.url === "string" &&
          typeof tab.index === "number" &&
          tab.index >= activeIndex &&
          shared.isPlayableYoutubeUrl(tab.url)
        ))
        .sort((left, right) => {
          if (left.index !== right.index) {
            return left.index - right.index;
          }

          return (left.id || 0) - (right.id || 0);
        })
        .map((tab) => shared.buildQueueEntry({
          tabId: tab.id,
          windowId: tab.windowId,
          url: tab.url,
          title: tab.title
        }))
        .filter(Boolean);
    }

    async function startFromTab(tabId, windowId, force) {
      if (!chromeApi.tabs || typeof chromeApi.tabs.get !== "function" || typeof chromeApi.tabs.query !== "function") {
        return;
      }

      if ((!force && isQueueActive()) || (!force && !(await isEnabled()))) {
        return;
      }

      const queue = await buildQueueFromTab(tabId, windowId);

      if (queue.length === 0 || (!force && isQueueActive())) {
        return;
      }

      await queueController.start(queue);
    }

    function enqueueStart(tabId, windowId) {
      startChain = startChain
        .catch(() => {})
        .then(() => startFromTab(tabId, windowId))
        .catch(() => {});
      return startChain;
    }

    async function startFromActiveTab(force) {
      if (!chromeApi.tabs || typeof chromeApi.tabs.query !== "function") {
        return;
      }

      const tabs = await chromeApi.tabs.query({ active: true, lastFocusedWindow: true });
      const activeTab = Array.isArray(tabs) ? tabs[0] : null;

      if (activeTab && activeTab.id !== undefined) {
        await startFromTab(activeTab.id, activeTab.windowId, force === true);
      }
    }

    async function startCurrentWindow() {
      if (!chromeApi.tabs || typeof chromeApi.tabs.query !== "function") {
        return;
      }

      const tabs = await chromeApi.tabs.query({ currentWindow: true });
      const queue = (Array.isArray(tabs) ? tabs : [])
        .filter((tab) => tab && typeof tab.url === "string" && shared.isPlayableYoutubeUrl(tab.url))
        .sort((left, right) => {
          const leftIndex = typeof left.index === "number" ? left.index : 0;
          const rightIndex = typeof right.index === "number" ? right.index : 0;
          return leftIndex - rightIndex || (left.id || 0) - (right.id || 0);
        })
        .map((tab) => shared.buildQueueEntry({
          tabId: tab.id,
          windowId: tab.windowId,
          url: tab.url,
          title: tab.title
        }))
        .filter(Boolean);

      if (queue.length > 0) {
        await queueController.start(queue);
      }
    }

    return {
      startFromTab,
      enqueueStart,
      startFromActiveTab,
      startCurrentWindow
    };
  }

  const api = {
    AUTO_START_ENABLED_KEY,
    createQueueController,
    createAutoStartController
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  root.YoutubeAutoplayBackground = api;

  if (root.chrome && root.chrome.runtime && root.chrome.runtime.onMessage) {
    const controller = createQueueController(root.chrome);
    const autoStartController = createAutoStartController(root.chrome, controller);

    root.chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || typeof message.type !== "string") {
        return false;
      }

      if (message.type === "youtube-autoplay:start") {
        void controller.start(message.nextQueue || message.queue || [])
          .then(() => {
            sendResponse({ ok: true });
          })
          .catch((error) => {
            sendResponse({
              ok: false,
              reason: error && error.message ? error.message : "unknown-error"
            });
          });
        return true;
      }

      if (message.type === "youtube-autoplay:ended") {
        const tabId = sender && sender.tab && sender.tab.id !== undefined ? sender.tab.id : message.tabId;

        if (tabId === undefined || tabId === null) {
          sendResponse({ ok: false, reason: "missing-tab-id" });
          return true;
        }

        void controller.handleEnded(tabId)
          .then(() => {
            sendResponse({ ok: true });
          })
          .catch((error) => {
            sendResponse({
              ok: false,
              reason: error && error.message ? error.message : "unknown-error"
            });
          });
        return true;
      }

      return false;
    });

    if (root.chrome.tabs && root.chrome.tabs.onActivated) {
      root.chrome.tabs.onActivated.addListener((activeInfo) => {
        if (activeInfo && activeInfo.tabId !== undefined) {
          autoStartController.enqueueStart(activeInfo.tabId, activeInfo.windowId);
        }
      });
    }

    if (root.chrome.tabs && root.chrome.tabs.onUpdated) {
      root.chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
        const hasRelevantChange = changeInfo && (changeInfo.url || changeInfo.status === "complete");

        if (hasRelevantChange && tab && tab.active === true) {
          autoStartController.enqueueStart(tabId, tab.windowId);
        }
      });
    }

    if (root.chrome.runtime.onInstalled) {
      root.chrome.runtime.onInstalled.addListener(() => {
        void autoStartController.startFromActiveTab();
      });
    }

    if (root.chrome.runtime.onStartup) {
      root.chrome.runtime.onStartup.addListener(() => {
        void autoStartController.startFromActiveTab();
      });
    }

    if (root.chrome.commands && root.chrome.commands.onCommand) {
      root.chrome.commands.onCommand.addListener((command) => {
        if (command === "start-autoplay") {
          void autoStartController.startCurrentWindow().catch((error) => {
            console.error("Could not start autoplay from shortcut", error);
          });
        }
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
