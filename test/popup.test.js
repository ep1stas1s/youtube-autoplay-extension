const test = require("node:test");
const assert = require("node:assert/strict");

const { createPopupController, moveItem } = require("../extension/popup");

function createElement(tagName) {
  const listeners = {};

  return {
    tagName,
    className: "",
    dataset: {},
    disabled: false,
    checked: false,
    textContent: "",
    title: "",
    attributes: {},
    children: [],
    addEventListener() {},
    listeners,
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
    append(...nodes) {
      this.children.push(...nodes);
    },
    appendChild(node) {
      this.children.push(node);
      return node;
    },
    replaceChildren(...nodes) {
      this.children = nodes.slice();
    },
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    click() {
      if (listeners.click) {
        listeners.click({ preventDefault() {} });
      }
    }
  };
}

function createPopupDocument() {
  const eyebrowEl = createElement("p");
  const titleEl = createElement("h1");
  const statusEl = createElement("p");
  const queuePanelEl = createElement("section");
  const playlistViewEl = createElement("section");
  const settingsViewEl = createElement("section");
  const playlistTabButton = createElement("button");
  const settingsTabButton = createElement("button");
  const autoStartLabelEl = createElement("span");
  const autoStartHintEl = createElement("p");
  const autoStartToggle = createElement("input");
  const listEl = createElement("ol");
  const startButton = createElement("button");
  const refreshButton = createElement("button");

  return {
    title: "",
    elements: {
      "popup-eyebrow": eyebrowEl,
      "popup-title": titleEl,
      "popup-status": statusEl,
      "queue-panel": queuePanelEl,
      "playlist-view": playlistViewEl,
      "settings-view": settingsViewEl,
      "playlist-tab-button": playlistTabButton,
      "settings-tab-button": settingsTabButton,
      "auto-start-label": autoStartLabelEl,
      "auto-start-hint": autoStartHintEl,
      "auto-start-toggle": autoStartToggle,
      "queue-list": listEl,
      "start-button": startButton,
      "refresh-button": refreshButton
    },
    createElement,
    getElementById(id) {
      return this.elements[id] || null;
    }
  };
}

function createChromeApi({
  tabs,
  tabsSendMessage,
  runtimeSendMessage,
  executeScript,
  messages,
  language = "en-US",
  localStorageData = {}
}) {
  const chrome = {
    tabs: {
      async query() {
        return tabs;
      },
      async sendMessage(tabId, message) {
        if (typeof tabsSendMessage === "function") {
          return tabsSendMessage(tabId, message);
        }

        return undefined;
      }
    },
    runtime: {
      async sendMessage(message) {
        if (typeof runtimeSendMessage === "function") {
          return runtimeSendMessage(message);
        }

        return { ok: true };
      }
    }
  };

  chrome.storage = {
    local: {
      data: localStorageData,
      async get(key) {
        if (typeof key === "string") {
          return { [key]: this.data[key] };
        }

        return { ...this.data };
      },
      async set(values) {
        Object.assign(this.data, values);
      }
    }
  };

  if (messages) {
    chrome.i18n = {
      getUILanguage() {
        return language;
      },
      getMessage(key, substitutions) {
        const message = messages[key] || "";
        const values = Array.isArray(substitutions) ? substitutions : [substitutions];
        return values.reduce((result, value, index) => {
          const placeholder = index === 0 ? "$COUNT$" : `$${index + 1}$`;
          return result.replaceAll(placeholder, String(value));
        }, message);
      }
    };
  }

  if (typeof executeScript === "function") {
    chrome.scripting = {
      async executeScript(details) {
        return executeScript(details);
      }
    };
  }

  return chrome;
}

test("앞에서 뒤로 이동하면 항목 순서가 바뀐다", () => {
  const items = ["a", "b", "c", "d"];

  assert.deepEqual(moveItem(items, 0, 2), ["b", "c", "a", "d"]);
});

test("뒤에서 앞으로 이동하면 항목 순서가 바뀐다", () => {
  const items = ["a", "b", "c", "d"];

  assert.deepEqual(moveItem(items, 3, 1), ["a", "d", "b", "c"]);
});

test("같은 위치로 이동하면 같은 순서의 새 배열을 반환한다", () => {
  const items = ["a", "b", "c", "d"];
  const result = moveItem(items, 2, 2);

  assert.deepEqual(result, items);
  assert.notStrictEqual(result, items);
});

test("chrome i18n 메시지로 팝업 고정 문구를 현지화한다", async () => {
  const document = createPopupDocument();
  const chrome = createChromeApi({
    tabs: [],
    messages: {
      extName: "YouTube Tab Autoplay",
      popupTitle: "Current window playlist",
      refreshButton: "Refresh",
      startButton: "Start",
      initialStatus: "Loading YouTube tabs in current window...",
      emptyQueue: "No playable YouTube tabs in current window.",
      loadingTabs: "Loading YouTube tabs in current window...",
      noPlayableTabs: "No playable YouTube tabs in current window.",
      videoListLabel: "Video list",
      autoStartLabel: "Auto continue playback",
      autoStartHint: "When enabled, playback starts from the current YouTube tab toward the right tabs."
    }
  });

  const controller = createPopupController({
    document,
    chrome,
    closeWindow() {}
  });

  assert.equal(document.title, "YouTube Tab Autoplay");
  assert.equal(document.elements["popup-title"].textContent, "Current window playlist");
  assert.equal(document.elements["refresh-button"].textContent, "Refresh");
  assert.equal(document.elements["start-button"].textContent, "Start");
  assert.equal(document.elements["queue-panel"].attributes["aria-label"], "Video list");
  assert.equal(document.elements["auto-start-label"].textContent, "Auto continue playback");
  assert.equal(
    document.elements["auto-start-hint"].textContent,
    "When enabled, playback starts from the current YouTube tab toward the right tabs."
  );

  await controller.scanCurrentWindow();

  assert.equal(document.elements["popup-status"].textContent, "No playable YouTube tabs in current window.");
});

test("자동 시작 설정을 불러오고 토글 변경을 저장한다", async () => {
  const document = createPopupDocument();
  const chrome = createChromeApi({
    tabs: [],
    localStorageData: {
      youtubeAutoplayAutoStartEnabled: true
    }
  });

  createPopupController({
    document,
    chrome,
    closeWindow() {}
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(document.elements["auto-start-toggle"].checked, true);

  document.elements["auto-start-toggle"].checked = false;
  document.elements["auto-start-toggle"].listeners.change();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(chrome.storage.local.data.youtubeAutoplayAutoStartEnabled, false);
});

test("설정 탭 버튼을 누르면 설정 화면을 보여준다", () => {
  const document = createPopupDocument();
  const chrome = createChromeApi({ tabs: [] });

  createPopupController({
    document,
    chrome,
    closeWindow() {}
  });

  document.elements["settings-tab-button"].click();

  assert.equal(document.elements["playlist-view"].hidden, true);
  assert.equal(document.elements["settings-view"].hidden, false);
  assert.equal(document.elements["settings-tab-button"].attributes["aria-selected"], "true");

  document.elements["playlist-tab-button"].click();

  assert.equal(document.elements["playlist-view"].hidden, false);
  assert.equal(document.elements["settings-view"].hidden, true);
  assert.equal(document.elements["playlist-tab-button"].attributes["aria-selected"], "true");
});

test("inspect가 playable false를 반환하면 탭을 제외한다", async () => {
  const document = createPopupDocument();
  const chrome = createChromeApi({
    tabs: [
      { id: 1, index: 0, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" }
    ],
    tabsSendMessage() {
      return { playable: false };
    }
  });

  const controller = createPopupController({
    document,
    chrome,
    closeWindow() {}
  });

  await controller.scanCurrentWindow();

  assert.deepEqual(controller.getState().queue, []);
});

test("inspect 성공 응답이 있으면 큐에 채워진다", async () => {
  const document = createPopupDocument();
  const chrome = createChromeApi({
    tabs: [
      { id: 1, index: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" },
      { id: 2, index: 0, windowId: 10, url: "https://www.youtube.com/shorts/short123", title: "Second" }
    ],
    tabsSendMessage(tabId, message) {
      if (message.type !== "youtube-autoplay:inspect") {
        return { ok: true };
      }

      if (tabId === 1) {
        return { playable: true, url: "https://www.youtube.com/watch?v=abc123", title: "First live" };
      }

      return { playable: true, url: "https://www.youtube.com/shorts/short123", title: "Second live" };
    }
  });

  const controller = createPopupController({
    document,
    chrome,
    closeWindow() {}
  });

  await controller.scanCurrentWindow();

  assert.deepEqual(controller.getState().queue, [
    {
      tabId: 2,
      windowId: 10,
      url: "https://www.youtube.com/shorts/short123",
      title: "Second live",
      kind: "shorts"
    },
    {
      tabId: 1,
      windowId: 10,
      url: "https://www.youtube.com/watch?v=abc123",
      title: "First live",
      kind: "video"
    }
  ]);
});

test("inspect가 throw하면 URL fallback entry를 넣는다", async () => {
  const document = createPopupDocument();
  const chrome = createChromeApi({
    tabs: [
      { id: 1, index: 0, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" }
    ],
    tabsSendMessage() {
      throw new Error("inspect failed");
    }
  });

  const controller = createPopupController({
    document,
    chrome,
    closeWindow() {}
  });

  await controller.scanCurrentWindow();

  assert.deepEqual(controller.getState().queue, [
    {
      tabId: 1,
      windowId: 10,
      url: "https://www.youtube.com/watch?v=abc123",
      title: "First",
      kind: "video"
    }
  ]);
});

test("inspect 메시지가 실패하면 content script 주입 후 inspect를 한 번 재시도한다", async () => {
  const document = createPopupDocument();
  const executeScriptCalls = [];
  let inspectAttempts = 0;
  const chrome = createChromeApi({
    tabs: [
      { id: 1, index: 0, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" }
    ],
    tabsSendMessage() {
      inspectAttempts += 1;

      if (inspectAttempts === 1) {
        throw new Error("Receiving end does not exist");
      }

      return {
        playable: true,
        url: "https://www.youtube.com/watch?v=abc123",
        title: "Injected First"
      };
    },
    executeScript(details) {
      executeScriptCalls.push(details);
    }
  });

  const controller = createPopupController({
    document,
    chrome,
    closeWindow() {}
  });

  await controller.scanCurrentWindow();

  assert.deepEqual(executeScriptCalls, [
    { target: { tabId: 1 }, files: ["shared.js", "content.js"] }
  ]);
  assert.deepEqual(controller.getState().queue, [
    {
      tabId: 1,
      windowId: 10,
      url: "https://www.youtube.com/watch?v=abc123",
      title: "Injected First",
      kind: "video"
    }
  ]);
});

test("inspect 재시도가 playable false이면 URL fallback 없이 탭을 제외한다", async () => {
  const document = createPopupDocument();
  let inspectAttempts = 0;
  const chrome = createChromeApi({
    tabs: [
      { id: 1, index: 0, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" }
    ],
    tabsSendMessage() {
      inspectAttempts += 1;

      if (inspectAttempts === 1) {
        throw new Error("Receiving end does not exist");
      }

      return { playable: false, reason: "video-not-found" };
    },
    executeScript() {}
  });

  const controller = createPopupController({
    document,
    chrome,
    closeWindow() {}
  });

  await controller.scanCurrentWindow();

  assert.deepEqual(controller.getState().queue, []);
});

test("시작 실패 응답이면 팝업을 닫지 않는다", async () => {
  const document = createPopupDocument();
  const closeCalls = [];
  const chrome = {
    tabs: {
      async query() {
        return [
          { id: 1, index: 0, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" }
        ];
      },
      async sendMessage() {
        return { playable: true, url: "https://www.youtube.com/watch?v=abc123", title: "First" };
      }
    },
    runtime: {
      async sendMessage() {
        return { ok: false, reason: "boom" };
      }
    }
  };

  const controller = createPopupController({
    document,
    chrome,
    closeWindow() {
      closeCalls.push(true);
    }
  });

  await controller.scanCurrentWindow();
  document.elements["start-button"].click();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(closeCalls.length, 0);
  assert.equal(document.elements["popup-status"].textContent, "Could not start autoplay.");
  assert.equal(document.elements["start-button"].disabled, false);
});

test("시작 성공 응답이면 팝업을 닫는다", async () => {
  const document = createPopupDocument();
  const closeCalls = [];
  const chrome = {
    tabs: {
      async query() {
        return [
          { id: 1, index: 0, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" }
        ];
      },
      async sendMessage() {
        return { playable: true, url: "https://www.youtube.com/watch?v=abc123", title: "First" };
      }
    },
    runtime: {
      async sendMessage() {
        return { ok: true };
      }
    }
  };

  const controller = createPopupController({
    document,
    chrome,
    closeWindow() {
      closeCalls.push(true);
    }
  });

  await controller.scanCurrentWindow();
  document.elements["start-button"].click();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(closeCalls.length, 1);
});

test("시작 중 runtime sendMessage가 throw되면 팝업을 닫지 않는다", async () => {
  const document = createPopupDocument();
  const closeCalls = [];
  const chrome = {
    tabs: {
      async query() {
        return [
          { id: 1, index: 0, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" }
        ];
      },
      async sendMessage() {
        return { playable: true, url: "https://www.youtube.com/watch?v=abc123", title: "First" };
      }
    },
    runtime: {
      async sendMessage() {
        throw new Error("runtime unavailable");
      }
    }
  };

  const controller = createPopupController({
    document,
    chrome,
    closeWindow() {
      closeCalls.push(true);
    }
  });

  await controller.scanCurrentWindow();
  document.elements["start-button"].click();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(closeCalls.length, 0);
  assert.equal(document.elements["popup-status"].textContent, "Could not start autoplay.");
  assert.equal(document.elements["start-button"].disabled, false);
});
