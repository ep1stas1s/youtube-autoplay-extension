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

    if (!statusEl || !listEl || !startButton || !refreshButton) {
      return null;
    }

    const state = {
      queue: [],
      draggingIndex: null,
      isScanning: false
    };

    function setStatus(message) {
      statusEl.textContent = message;
    }

    function updateControls() {
      startButton.disabled = state.isScanning || state.queue.length === 0;
      refreshButton.disabled = state.isScanning;
      listEl.setAttribute("aria-busy", state.isScanning ? "true" : "false");
    }

    function renderEmptyState() {
      const item = document.createElement("li");
      item.className = "queue-empty";
      item.textContent = "현재 창에서 재생할 수 있는 유튜브 탭이 없습니다.";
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
      kind.textContent = entry.kind === "shorts" ? "쇼츠" : "영상";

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
      setStatus("현재 창의 유튜브 탭을 불러오는 중...");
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
                title: response.title || tab.title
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
              title: tab.title
            });
          }

          if (entry) {
            queue.push(entry);
          }
        }

        state.queue = queue;

        if (queue.length === 0) {
          setStatus("현재 창에서 재생 가능한 유튜브 탭이 없습니다.");
        } else {
          setStatus(`${queue.length}개의 영상을 준비했습니다.`);
        }
      } catch (_error) {
        state.queue = [];
        setStatus("현재 창의 탭을 불러오지 못했습니다.");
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
      setStatus("자동 재생을 시작하는 중...");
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
        setStatus("자동 재생을 시작하지 못했습니다.");
        updateControls();
      }
    }

    startButton.addEventListener("click", () => {
      void startQueue();
    });

    refreshButton.addEventListener("click", () => {
      void scanCurrentWindow();
    });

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
