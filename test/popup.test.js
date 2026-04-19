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
  const statusEl = createElement("p");
  const listEl = createElement("ol");
  const startButton = createElement("button");
  const refreshButton = createElement("button");

  return {
    elements: {
      "popup-status": statusEl,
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

function createChromeApi({ tabs, tabsSendMessage, runtimeSendMessage, executeScript }) {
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
  assert.equal(document.elements["popup-status"].textContent, "자동 재생을 시작하지 못했습니다.");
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
  assert.equal(document.elements["popup-status"].textContent, "자동 재생을 시작하지 못했습니다.");
  assert.equal(document.elements["start-button"].disabled, false);
});
