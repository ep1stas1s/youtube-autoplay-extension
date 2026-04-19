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

  function createQueueController(chromeApi) {
    let queue = [];
    let currentIndex = -1;
    let currentEntry = null;
    let resumeIndex = 0;
    let runId = 0;

    function getState() {
      return {
        queue: queue.slice(),
        currentIndex
      };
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

      if (isCurrentRun(candidateRunId)) {
        currentIndex = index;
        currentEntry = entry;
        resumeIndex = index + 1;
      }

      try {
        await chromeApi.tabs.update(entry.tabId, { active: true });
      } catch (_error) {
        return "skip";
      }

      let response;

      try {
        response = await chromeApi.tabs.sendMessage(entry.tabId, {
          type: "youtube-autoplay:play"
        });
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
          return;
        }
      }

      if (isCurrentRun(candidateRunId)) {
        resetQueue();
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

      if (queue.length === 0) {
        resetQueue();
        return;
      }

      await advanceFrom(candidateRunId, 0);
    }

    async function handleEnded(tabId) {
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
