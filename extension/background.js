(function attachBackground(root) {
  const shared =
    typeof module !== "undefined" && module.exports
      ? require("./shared")
      : root.YoutubeAutoplayShared;

  function createQueueController(chromeApi) {
    let queue = [];
    let currentIndex = -1;
    let currentEntry = null;
    let resumeIndex = 0;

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

    async function playEntry(entry, index) {
      const tab = await getPlayableTab(entry);

      if (!tab) {
        return "skip";
      }

      currentIndex = index;
      currentEntry = entry;
      resumeIndex = index + 1;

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

      if (response && response.reason === "play-blocked") {
        return "wait";
      }

      if (response && response.ok === true && response.ended === true) {
        return "next";
      }

      if (response && response.ok === true && response.ended === false) {
        return "wait";
      }

      return "wait";
    }

    async function advanceFrom(startIndex) {
      for (let index = startIndex; index < queue.length; index += 1) {
        const outcome = await playEntry(queue[index], index);

        if (outcome === "skip" || outcome === "next") {
          continue;
        }

        if (outcome === "wait") {
          return;
        }
      }

      resetQueue();
    }

    async function start(nextQueue) {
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

      await advanceFrom(0);
    }

    async function handleEnded(tabId) {
      if (!currentEntry || currentEntry.tabId !== tabId) {
        return;
      }

      await advanceFrom(resumeIndex);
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
