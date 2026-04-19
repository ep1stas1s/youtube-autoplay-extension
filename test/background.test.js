const test = require("node:test");
const assert = require("node:assert/strict");

const { createQueueController } = require("../extension/background");

function createChromeApi({ tabsById, sendMessageResponses = [] }) {
  const updates = [];
  const sentMessages = [];
  const getCalls = [];
  const responseQueue = Array.from(sendMessageResponses);

  return {
    updates,
    sentMessages,
    getCalls,
    tabs: {
      async get(tabId) {
        getCalls.push(tabId);

        const tab = tabsById[tabId];

        if (!tab) {
          throw new Error("No tab with id");
        }

        if (tab.error) {
          throw tab.error;
        }

        return tab;
      },
      async update(tabId, updateInfo) {
        updates.push({ tabId, updateInfo });
        return tabsById[tabId];
      },
      async sendMessage(tabId, message) {
        sentMessages.push({ tabId, message });
        return responseQueue.length > 0 ? responseQueue.shift() : { ok: true, ended: false };
      }
    }
  };
}

test("큐를 시작하면 첫 번째 탭을 활성화하고 play 메시지를 보낸다", async () => {
  const chromeApi = createChromeApi({
    tabsById: {
      1: { id: 1, url: "https://www.youtube.com/watch?v=abc123" }
    },
    sendMessageResponses: [{ ok: true, ended: true }]
  });
  const controller = createQueueController(chromeApi);

  await controller.start([
    { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "Video 1" }
  ]);

  assert.deepEqual(chromeApi.updates, [{ tabId: 1, updateInfo: { active: true } }]);
  assert.deepEqual(chromeApi.sentMessages, [
    { tabId: 1, message: { type: "youtube-autoplay:play" } }
  ]);
  assert.deepEqual(controller.getState(), { queue: [], currentIndex: -1 });
});

test("닫힌 탭을 건너뛰고 다음 항목을 재생한다", async () => {
  const chromeApi = createChromeApi({
    tabsById: {
      2: { id: 2, url: "https://www.youtube.com/watch?v=def456" }
    },
    sendMessageResponses: [{ ok: true, ended: true }]
  });
  const controller = createQueueController(chromeApi);

  await controller.start([
    { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "Closed" },
    { tabId: 2, windowId: 10, url: "https://www.youtube.com/watch?v=def456", title: "Next" }
  ]);

  assert.deepEqual(chromeApi.getCalls, [1, 2]);
  assert.deepEqual(chromeApi.updates, [{ tabId: 2, updateInfo: { active: true } }]);
  assert.deepEqual(chromeApi.sentMessages, [
    { tabId: 2, message: { type: "youtube-autoplay:play" } }
  ]);
});

test("ended 메시지를 받으면 다음 큐 항목으로 이동한다", async () => {
  const chromeApi = createChromeApi({
    tabsById: {
      1: { id: 1, url: "https://www.youtube.com/watch?v=abc123" },
      2: { id: 2, url: "https://www.youtube.com/watch?v=def456" }
    },
    sendMessageResponses: [{ ok: true, ended: false }, { ok: true, ended: true }]
  });
  const controller = createQueueController(chromeApi);

  await controller.start([
    { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" },
    { tabId: 2, windowId: 10, url: "https://www.youtube.com/watch?v=def456", title: "Second" }
  ]);

  await controller.handleEnded(1);

  assert.deepEqual(chromeApi.updates, [
    { tabId: 1, updateInfo: { active: true } },
    { tabId: 2, updateInfo: { active: true } }
  ]);
  assert.deepEqual(chromeApi.sentMessages, [
    { tabId: 1, message: { type: "youtube-autoplay:play" } },
    { tabId: 2, message: { type: "youtube-autoplay:play" } }
  ]);
  assert.deepEqual(controller.getState(), { queue: [], currentIndex: -1 });
});
