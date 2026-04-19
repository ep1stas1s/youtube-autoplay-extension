const test = require("node:test");
const assert = require("node:assert/strict");

const { createPopupController, moveItem } = require("../extension/popup");

function createElement(tagName) {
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

function createChromeApi({ tabs, sendMessage }) {
  return {
    tabs: {
      async query() {
        return tabs;
      },
      async sendMessage(tabId, message) {
        return sendMessage(tabId, message);
      }
    },
    runtime: {
      async sendMessage() {
        return { ok: true };
      }
    }
  };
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
    sendMessage() {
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
