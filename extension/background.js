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

  const api = { createQueueController };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  root.YoutubeAutoplayBackground = api;

  if (root.chrome && root.chrome.runtime && root.chrome.runtime.onMessage) {
    const controller = createQueueController(root.chrome);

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
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
