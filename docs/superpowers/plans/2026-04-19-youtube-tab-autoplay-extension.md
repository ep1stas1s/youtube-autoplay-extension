# 유튜브 탭 순차 재생 확장 프로그램 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 현재 Chrome 창의 YouTube 영상 탭을 스캔하고, 사용자가 재정렬한 순서대로 탭을 활성화하며 순차 재생하는 Manifest V3 확장 프로그램을 만든다.

**Architecture:** `extension/` 아래에 Manifest V3 확장 프로그램을 둔다. URL 판정과 큐 이동처럼 테스트 가능한 로직은 순수 함수로 분리하고, popup/background/content script는 Chrome API와 DOM 연결만 담당한다. 팝업은 현재 창 탭을 스캔하고 큐를 보내며, background service worker는 탭 활성화와 재생 진행을 관리하고, content script는 YouTube 페이지의 `HTMLVideoElement`를 제어한다.

**Tech Stack:** Chrome Manifest V3, JavaScript, HTML, CSS, Node.js 내장 `node:test`, 브라우저 기본 drag-and-drop API.

---

## 파일 구조

- 생성: `package.json`
  - `node --test` 기반 단위 테스트 명령을 제공한다.
- 생성: `extension/manifest.json`
  - 팝업, background service worker, content script, 권한을 정의한다.
- 생성: `extension/shared.js`
  - YouTube URL 판정, 큐 항목 생성, fallback 제목 생성 같은 공통 순수 함수를 제공한다.
- 생성: `extension/content.js`
  - YouTube 탭 안에서 영상 정보 조회, `video.play()`, `ended` 이벤트 보고를 담당한다.
- 생성: `extension/background.js`
  - 팝업에서 받은 큐를 순서대로 실행하고, 탭 활성화와 다음 항목 이동을 담당한다.
- 생성: `extension/popup.html`
  - 확장 아이콘 클릭 시 보이는 목록 UI 구조를 제공한다.
- 생성: `extension/popup.css`
  - 팝업 레이아웃, 목록, 드래그 상태, 버튼 상태를 정의한다.
- 생성: `extension/popup.js`
  - 현재 창 탭 스캔, 목록 렌더링, 드래그앤드롭, 시작 버튼 메시징을 담당한다.
- 생성: `test/shared.test.js`
  - URL 판정과 큐 항목 생성 로직을 검증한다.
- 생성: `test/background.test.js`
  - 큐 진행 로직과 skip 조건을 Chrome API mock으로 검증한다.
- 생성: `test/popup.test.js`
  - 드래그 재정렬 순수 함수를 검증한다.
- 생성: `README.md`
  - 확장 프로그램 로드 방법과 수동 검증 체크리스트를 문서화한다.

---

### Task 1: 테스트 기반 공통 URL 판정 모듈

**Files:**
- Create: `package.json`
- Create: `extension/shared.js`
- Create: `test/shared.test.js`

- [ ] **Step 1: 테스트 명령을 추가한다**

Create `package.json`:

```json
{
  "name": "youtube-tab-autoplay",
  "version": "0.1.0",
  "private": true,
  "type": "commonjs",
  "scripts": {
    "test": "node --test"
  }
}
```

- [ ] **Step 2: URL 판정 실패 테스트를 작성한다**

Create `test/shared.test.js`:

```js
const test = require("node:test");
const assert = require("node:assert/strict");

const {
  getYoutubeVideoKind,
  isPlayableYoutubeUrl,
  buildQueueEntry,
  fallbackTitleForUrl
} = require("../extension/shared");

test("일반 watch URL을 video로 판정한다", () => {
  assert.equal(getYoutubeVideoKind("https://www.youtube.com/watch?v=abc123"), "video");
  assert.equal(getYoutubeVideoKind("https://youtube.com/watch?v=abc123&t=30"), "video");
});

test("shorts URL을 shorts로 판정한다", () => {
  assert.equal(getYoutubeVideoKind("https://www.youtube.com/shorts/short123"), "shorts");
  assert.equal(getYoutubeVideoKind("https://youtube.com/shorts/short123?feature=share"), "shorts");
});

test("비영상 URL을 null로 판정한다", () => {
  assert.equal(getYoutubeVideoKind("https://www.youtube.com/"), null);
  assert.equal(getYoutubeVideoKind("https://www.youtube.com/results?search_query=test"), null);
  assert.equal(getYoutubeVideoKind("https://www.youtube.com/@channel"), null);
  assert.equal(getYoutubeVideoKind("https://example.com/watch?v=abc123"), null);
  assert.equal(getYoutubeVideoKind("not a url"), null);
});

test("재생 가능한 YouTube URL만 true를 반환한다", () => {
  assert.equal(isPlayableYoutubeUrl("https://www.youtube.com/watch?v=abc123"), true);
  assert.equal(isPlayableYoutubeUrl("https://www.youtube.com/shorts/short123"), true);
  assert.equal(isPlayableYoutubeUrl("https://www.youtube.com/feed/subscriptions"), false);
});

test("큐 항목을 안정적인 형태로 만든다", () => {
  assert.deepEqual(
    buildQueueEntry({
      tabId: 11,
      windowId: 22,
      url: "https://www.youtube.com/shorts/short123",
      title: "  짧은 영상  "
    }),
    {
      tabId: 11,
      windowId: 22,
      url: "https://www.youtube.com/shorts/short123",
      title: "짧은 영상",
      kind: "shorts"
    }
  );
});

test("제목이 없으면 URL 기반 fallback 제목을 만든다", () => {
  assert.equal(
    fallbackTitleForUrl("https://www.youtube.com/watch?v=abc123"),
    "YouTube 영상 abc123"
  );
  assert.equal(
    fallbackTitleForUrl("https://www.youtube.com/shorts/short123"),
    "YouTube Shorts short123"
  );
});
```

- [ ] **Step 3: 실패를 확인한다**

Run:

```bash
npm test
```

Expected:

```text
Cannot find module '../extension/shared'
```

- [ ] **Step 4: 공통 모듈을 구현한다**

Create `extension/shared.js`:

```js
(function attachShared(root) {
  function parseUrl(value) {
    try {
      return new URL(value);
    } catch (_error) {
      return null;
    }
  }

  function isYoutubeHost(hostname) {
    return hostname === "youtube.com" || hostname === "www.youtube.com";
  }

  function getYoutubeVideoKind(url) {
    const parsed = parseUrl(url);

    if (!parsed || !isYoutubeHost(parsed.hostname)) {
      return null;
    }

    if (parsed.pathname === "/watch" && parsed.searchParams.has("v")) {
      return "video";
    }

    if (/^\/shorts\/[^/]+/.test(parsed.pathname)) {
      return "shorts";
    }

    return null;
  }

  function isPlayableYoutubeUrl(url) {
    return getYoutubeVideoKind(url) !== null;
  }

  function fallbackTitleForUrl(url) {
    const parsed = parseUrl(url);
    const kind = getYoutubeVideoKind(url);

    if (!parsed || !kind) {
      return "YouTube 영상";
    }

    if (kind === "shorts") {
      const id = parsed.pathname.split("/").filter(Boolean)[1];
      return `YouTube Shorts ${id}`;
    }

    return `YouTube 영상 ${parsed.searchParams.get("v")}`;
  }

  function buildQueueEntry(input) {
    const kind = getYoutubeVideoKind(input.url);

    if (!kind) {
      return null;
    }

    return {
      tabId: input.tabId,
      windowId: input.windowId,
      url: input.url,
      title: input.title && input.title.trim() ? input.title.trim() : fallbackTitleForUrl(input.url),
      kind
    };
  }

  const api = {
    getYoutubeVideoKind,
    isPlayableYoutubeUrl,
    fallbackTitleForUrl,
    buildQueueEntry
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  root.YoutubeAutoplayShared = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
```

- [ ] **Step 5: 테스트 통과를 확인한다**

Run:

```bash
npm test
```

Expected:

```text
# pass 5
```

- [ ] **Step 6: 커밋한다**

```bash
git add package.json extension/shared.js test/shared.test.js
git commit -m "test: add youtube url helpers"
```

---

### Task 2: Manifest와 Content Script

**Files:**
- Create: `extension/manifest.json`
- Create: `extension/content.js`
- Modify: `test/shared.test.js`

- [ ] **Step 1: content script 정보 조회 테스트를 추가한다**

Append to `test/shared.test.js`:

```js
test("잘못된 큐 입력은 null을 반환한다", () => {
  assert.equal(
    buildQueueEntry({
      tabId: 1,
      windowId: 1,
      url: "https://www.youtube.com/results?search_query=test",
      title: "검색"
    }),
    null
  );
});
```

- [ ] **Step 2: 테스트를 실행해 현재 공통 로직이 유지되는지 확인한다**

Run:

```bash
npm test
```

Expected:

```text
# pass 6
```

- [ ] **Step 3: Manifest를 작성한다**

Create `extension/manifest.json`:

```json
{
  "manifest_version": 3,
  "name": "YouTube Tab Autoplay",
  "version": "0.1.0",
  "description": "현재 창의 YouTube 영상 탭을 원하는 순서대로 자동 재생합니다.",
  "permissions": ["tabs", "scripting"],
  "host_permissions": [
    "https://www.youtube.com/*",
    "https://youtube.com/*"
  ],
  "action": {
    "default_title": "YouTube Tab Autoplay",
    "default_popup": "popup.html"
  },
  "background": {
    "service_worker": "background.js"
  },
  "content_scripts": [
    {
      "matches": [
        "https://www.youtube.com/*",
        "https://youtube.com/*"
      ],
      "js": ["shared.js", "content.js"],
      "run_at": "document_idle"
    }
  ]
}
```

- [ ] **Step 4: content script를 구현한다**

Create `extension/content.js`:

```js
(function attachContentScript() {
  const shared = globalThis.YoutubeAutoplayShared;
  let activeEndedHandler = null;

  function getVideoElement() {
    const videos = Array.from(document.querySelectorAll("video"));
    return videos.find((video) => video.readyState > 0) || videos[0] || null;
  }

  function readTitle() {
    const selectors = [
      "h1.ytd-watch-metadata",
      "h1.title",
      "yt-formatted-string.ytd-watch-metadata",
      "title"
    ];

    for (const selector of selectors) {
      const element = document.querySelector(selector);
      const text = element && element.textContent && element.textContent.trim();

      if (text) {
        return text.replace(/\s+-\s+YouTube$/, "");
      }
    }

    return shared.fallbackTitleForUrl(location.href);
  }

  function inspectPage() {
    const kind = shared.getYoutubeVideoKind(location.href);

    if (!kind) {
      return { playable: false, reason: "not-playable-url" };
    }

    return {
      playable: true,
      url: location.href,
      title: readTitle(),
      kind,
      ended: Boolean(getVideoElement() && getVideoElement().ended)
    };
  }

  async function playCurrentVideo() {
    const page = inspectPage();

    if (!page.playable) {
      return { ok: false, reason: page.reason };
    }

    const video = getVideoElement();

    if (!video) {
      return { ok: false, reason: "video-not-found" };
    }

    if (activeEndedHandler) {
      video.removeEventListener("ended", activeEndedHandler);
    }

    if (video.ended) {
      chrome.runtime.sendMessage({ type: "youtube-autoplay:ended", url: location.href });
      return { ok: true, ended: true };
    }

    activeEndedHandler = () => {
      chrome.runtime.sendMessage({ type: "youtube-autoplay:ended", url: location.href });
    };
    video.addEventListener("ended", activeEndedHandler, { once: true });

    try {
      await video.play();
      return { ok: true, ended: false };
    } catch (error) {
      return { ok: false, reason: "play-blocked", message: error.message };
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "youtube-autoplay:inspect") {
      sendResponse(inspectPage());
      return false;
    }

    if (message.type === "youtube-autoplay:play") {
      playCurrentVideo().then(sendResponse);
      return true;
    }

    return false;
  });
})();
```

- [ ] **Step 5: 테스트를 다시 실행한다**

Run:

```bash
npm test
```

Expected:

```text
# pass 6
```

- [ ] **Step 6: 커밋한다**

```bash
git add extension/manifest.json extension/content.js test/shared.test.js
git commit -m "feat: add youtube content script"
```

---

### Task 3: Background 큐 컨트롤러

**Files:**
- Create: `extension/background.js`
- Create: `test/background.test.js`

- [ ] **Step 1: 큐 진행 테스트를 작성한다**

Create `test/background.test.js`:

```js
const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createQueueController
} = require("../extension/background");

test("큐를 시작하면 첫 번째 탭을 활성화하고 play 메시지를 보낸다", async () => {
  const calls = [];
  const controller = createQueueController({
    tabs: {
      async get(tabId) {
        return { id: tabId, windowId: 1, url: "https://www.youtube.com/watch?v=a" };
      },
      async update(tabId, options) {
        calls.push(["update", tabId, options]);
      },
      async sendMessage(tabId, message) {
        calls.push(["sendMessage", tabId, message]);
        return { ok: true, ended: false };
      }
    }
  });

  await controller.start([
    { tabId: 10, windowId: 1, url: "https://www.youtube.com/watch?v=a", title: "A", kind: "video" }
  ]);

  assert.deepEqual(calls, [
    ["update", 10, { active: true }],
    ["sendMessage", 10, { type: "youtube-autoplay:play" }]
  ]);
});

test("닫힌 탭을 건너뛰고 다음 항목을 재생한다", async () => {
  const played = [];
  const controller = createQueueController({
    tabs: {
      async get(tabId) {
        if (tabId === 10) {
          throw new Error("No tab");
        }
        return { id: tabId, windowId: 1, url: "https://www.youtube.com/watch?v=b" };
      },
      async update(tabId) {
        played.push(tabId);
      },
      async sendMessage() {
        return { ok: true, ended: false };
      }
    }
  });

  await controller.start([
    { tabId: 10, windowId: 1, url: "https://www.youtube.com/watch?v=a", title: "A", kind: "video" },
    { tabId: 11, windowId: 1, url: "https://www.youtube.com/watch?v=b", title: "B", kind: "video" }
  ]);

  assert.deepEqual(played, [11]);
});

test("ended 메시지를 받으면 다음 큐 항목으로 이동한다", async () => {
  const played = [];
  const controller = createQueueController({
    tabs: {
      async get(tabId) {
        return { id: tabId, windowId: 1, url: `https://www.youtube.com/watch?v=${tabId}` };
      },
      async update(tabId) {
        played.push(tabId);
      },
      async sendMessage() {
        return { ok: true, ended: false };
      }
    }
  });

  await controller.start([
    { tabId: 10, windowId: 1, url: "https://www.youtube.com/watch?v=10", title: "A", kind: "video" },
    { tabId: 11, windowId: 1, url: "https://www.youtube.com/watch?v=11", title: "B", kind: "video" }
  ]);
  await controller.handleEnded(10);

  assert.deepEqual(played, [10, 11]);
});
```

- [ ] **Step 2: 실패를 확인한다**

Run:

```bash
npm test
```

Expected:

```text
Cannot find module '../extension/background'
```

- [ ] **Step 3: background 컨트롤러를 구현한다**

Create `extension/background.js`:

```js
const shared = typeof require === "function"
  ? require("./shared")
  : globalThis.YoutubeAutoplayShared;

function createQueueController(chromeApi) {
  let queue = [];
  let currentIndex = -1;

  async function tabStillPlayable(entry) {
    try {
      const tab = await chromeApi.tabs.get(entry.tabId);
      return shared.isPlayableYoutubeUrl(tab.url);
    } catch (_error) {
      return false;
    }
  }

  async function playAtIndex(index) {
    currentIndex = index;

    while (currentIndex < queue.length) {
      const entry = queue[currentIndex];

      if (!(await tabStillPlayable(entry))) {
        currentIndex += 1;
        continue;
      }

      await chromeApi.tabs.update(entry.tabId, { active: true });
      const response = await chromeApi.tabs.sendMessage(entry.tabId, {
        type: "youtube-autoplay:play"
      });

      if (response && response.ok && response.ended) {
        currentIndex += 1;
        continue;
      }

      if (response && response.ok) {
        return;
      }

      if (response && response.reason === "play-blocked") {
        return;
      }

      currentIndex += 1;
    }

    queue = [];
    currentIndex = -1;
  }

  async function start(nextQueue) {
    queue = nextQueue.filter((entry) => shared.isPlayableYoutubeUrl(entry.url));
    await playAtIndex(0);
  }

  async function handleEnded(tabId) {
    if (currentIndex < 0 || currentIndex >= queue.length) {
      return;
    }

    if (queue[currentIndex].tabId !== tabId) {
      return;
    }

    await playAtIndex(currentIndex + 1);
  }

  return {
    start,
    handleEnded,
    getState() {
      return { queue: [...queue], currentIndex };
    }
  };
}

if (typeof chrome !== "undefined" && chrome.runtime && chrome.tabs) {
  const controller = createQueueController(chrome);

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "youtube-autoplay:start") {
      controller.start(message.queue).then(() => sendResponse({ ok: true }));
      return true;
    }

    if (message.type === "youtube-autoplay:ended") {
      controller.handleEnded(sender.tab && sender.tab.id).then(() => sendResponse({ ok: true }));
      return true;
    }

    return false;
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { createQueueController };
}
```

- [ ] **Step 4: 테스트 통과를 확인한다**

Run:

```bash
npm test
```

Expected:

```text
# pass 9
```

- [ ] **Step 5: 커밋한다**

```bash
git add extension/background.js test/background.test.js
git commit -m "feat: add playback queue controller"
```

---

### Task 4: Popup UI와 드래그앤드롭

**Files:**
- Create: `extension/popup.html`
- Create: `extension/popup.css`
- Create: `extension/popup.js`
- Create: `test/popup.test.js`

- [ ] **Step 1: 재정렬 순수 함수 테스트를 작성한다**

Create `test/popup.test.js`:

```js
const test = require("node:test");
const assert = require("node:assert/strict");

const { moveItem } = require("../extension/popup");

test("항목을 앞에서 뒤로 이동한다", () => {
  assert.deepEqual(moveItem(["a", "b", "c"], 0, 2), ["b", "c", "a"]);
});

test("항목을 뒤에서 앞으로 이동한다", () => {
  assert.deepEqual(moveItem(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
});

test("같은 위치로 이동하면 새 배열로 같은 순서를 반환한다", () => {
  const input = ["a", "b", "c"];
  const output = moveItem(input, 1, 1);

  assert.deepEqual(output, ["a", "b", "c"]);
  assert.notEqual(output, input);
});
```

- [ ] **Step 2: 실패를 확인한다**

Run:

```bash
npm test
```

Expected:

```text
Cannot find module '../extension/popup'
```

- [ ] **Step 3: 팝업 HTML을 작성한다**

Create `extension/popup.html`:

```html
<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>YouTube Tab Autoplay</title>
    <link rel="stylesheet" href="popup.css">
  </head>
  <body>
    <main class="popup-shell">
      <header class="popup-header">
        <h1>YouTube 탭 재생</h1>
        <button id="rescanButton" type="button" title="다시 스캔">새로고침</button>
      </header>

      <p id="status" class="status" role="status">스캔 중</p>
      <ol id="videoList" class="video-list" aria-label="재생 순서"></ol>

      <footer class="popup-actions">
        <button id="startButton" type="button" disabled>시작</button>
      </footer>
    </main>

    <script src="shared.js"></script>
    <script src="popup.js"></script>
  </body>
</html>
```

- [ ] **Step 4: 팝업 CSS를 작성한다**

Create `extension/popup.css`:

```css
:root {
  color-scheme: light;
  font-family: Arial, sans-serif;
}

body {
  width: 360px;
  margin: 0;
  background: #f8f9fb;
  color: #1f2328;
}

.popup-shell {
  padding: 14px;
}

.popup-header,
.popup-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

h1 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}

button {
  min-height: 34px;
  border: 1px solid #c9d1d9;
  border-radius: 6px;
  background: #ffffff;
  color: #1f2328;
  font-size: 13px;
  cursor: pointer;
}

button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

#startButton {
  width: 100%;
  margin-top: 12px;
  background: #d93025;
  border-color: #d93025;
  color: #ffffff;
  font-weight: 700;
}

.status {
  min-height: 20px;
  margin: 12px 0;
  font-size: 13px;
  color: #57606a;
}

.video-list {
  display: grid;
  gap: 8px;
  max-height: 360px;
  margin: 0;
  padding: 0;
  overflow: auto;
  list-style: none;
}

.video-item {
  display: grid;
  grid-template-columns: 24px 1fr auto;
  gap: 8px;
  align-items: center;
  min-height: 54px;
  padding: 8px;
  border: 1px solid #d0d7de;
  border-radius: 8px;
  background: #ffffff;
}

.video-item.dragging {
  opacity: 0.55;
}

.drag-handle {
  color: #57606a;
  font-size: 18px;
  cursor: grab;
  user-select: none;
}

.video-title {
  overflow: hidden;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.video-url {
  overflow: hidden;
  margin-top: 3px;
  color: #57606a;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kind-label {
  padding: 3px 6px;
  border-radius: 999px;
  background: #f1f3f4;
  color: #57606a;
  font-size: 11px;
  font-weight: 700;
}
```

- [ ] **Step 5: 팝업 JS를 구현한다**

Create `extension/popup.js`:

```js
const shared = typeof require === "function"
  ? require("./shared")
  : globalThis.YoutubeAutoplayShared;

function moveItem(items, fromIndex, toIndex) {
  const next = [...items];
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item);
  return next;
}

async function inspectTab(tab) {
  const baseEntry = shared.buildQueueEntry({
    tabId: tab.id,
    windowId: tab.windowId,
    url: tab.url,
    title: tab.title
  });

  if (!baseEntry) {
    return null;
  }

  try {
    const details = await chrome.tabs.sendMessage(tab.id, {
      type: "youtube-autoplay:inspect"
    });

    if (!details || !details.playable) {
      return null;
    }

    return shared.buildQueueEntry({
      tabId: tab.id,
      windowId: tab.windowId,
      url: details.url || tab.url,
      title: details.title || tab.title,
      kind: details.kind
    });
  } catch (_error) {
    return baseEntry;
  }
}

async function scanCurrentWindow() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const candidates = tabs
    .slice()
    .sort((left, right) => left.index - right.index)
    .filter((tab) => shared.isPlayableYoutubeUrl(tab.url));

  const inspected = await Promise.all(candidates.map(inspectTab));
  return inspected.filter(Boolean);
}

if (typeof document !== "undefined") {
  const statusElement = document.getElementById("status");
  const listElement = document.getElementById("videoList");
  const startButton = document.getElementById("startButton");
  const rescanButton = document.getElementById("rescanButton");
  let queue = [];
  let draggedIndex = null;

  function setStatus(text) {
    statusElement.textContent = text;
  }

  function render() {
    listElement.textContent = "";
    startButton.disabled = queue.length === 0;

    queue.forEach((entry, index) => {
      const item = document.createElement("li");
      item.className = "video-item";
      item.draggable = true;
      item.dataset.index = String(index);

      const handle = document.createElement("span");
      handle.className = "drag-handle";
      handle.textContent = "⋮⋮";

      const body = document.createElement("div");
      const title = document.createElement("div");
      title.className = "video-title";
      title.textContent = entry.title;
      const url = document.createElement("div");
      url.className = "video-url";
      url.textContent = entry.url;
      body.append(title, url);

      const kind = document.createElement("span");
      kind.className = "kind-label";
      kind.textContent = entry.kind === "shorts" ? "Shorts" : "영상";

      item.append(handle, body, kind);

      item.addEventListener("dragstart", () => {
        draggedIndex = index;
        item.classList.add("dragging");
      });

      item.addEventListener("dragend", () => {
        draggedIndex = null;
        item.classList.remove("dragging");
      });

      item.addEventListener("dragover", (event) => {
        event.preventDefault();
      });

      item.addEventListener("drop", (event) => {
        event.preventDefault();
        const targetIndex = Number(item.dataset.index);

        if (draggedIndex === null || draggedIndex === targetIndex) {
          return;
        }

        queue = moveItem(queue, draggedIndex, targetIndex);
        render();
      });

      listElement.append(item);
    });
  }

  async function scanAndRender() {
    setStatus("스캔 중");
    startButton.disabled = true;
    queue = await scanCurrentWindow();
    render();
    setStatus(queue.length ? `${queue.length}개 영상 감지됨` : "현재 창에 재생 가능한 YouTube 영상 탭이 없습니다");
  }

  startButton.addEventListener("click", async () => {
    startButton.disabled = true;
    await chrome.runtime.sendMessage({
      type: "youtube-autoplay:start",
      queue
    });
    window.close();
  });

  rescanButton.addEventListener("click", scanAndRender);
  scanAndRender();
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { moveItem };
}
```

- [ ] **Step 6: 테스트 통과를 확인한다**

Run:

```bash
npm test
```

Expected:

```text
# pass 12
```

- [ ] **Step 7: 커밋한다**

```bash
git add extension/popup.html extension/popup.css extension/popup.js test/popup.test.js
git commit -m "feat: add popup playlist ordering"
```

---

### Task 5: 설치 문서와 수동 검증

**Files:**
- Create: `README.md`

- [ ] **Step 1: README를 작성한다**

Create `README.md`:

```md
# YouTube Tab Autoplay

현재 Chrome 창에 열려 있는 YouTube 영상 탭을 스캔하고, 사용자가 선택한 순서대로 탭을 활성화하며 순차 재생하는 Chrome 확장 프로그램입니다.

## 설치

1. Chrome에서 `chrome://extensions`를 엽니다.
2. 우측 상단의 개발자 모드를 켭니다.
3. `압축해제된 확장 프로그램을 로드합니다`를 클릭합니다.
4. 이 저장소의 `extension/` 폴더를 선택합니다.

## 사용법

1. 같은 Chrome 창에 YouTube 일반 영상 또는 Shorts 탭을 여러 개 엽니다.
2. 확장 프로그램 아이콘을 클릭합니다.
3. 목록에서 재생 순서를 드래그앤드롭으로 조정합니다.
4. `시작` 버튼을 누릅니다.
5. 확장 프로그램이 각 탭을 활성화하며 순차 재생합니다.

## 수동 검증 체크리스트

- 일반 `watch` URL이 팝업 목록에 표시된다.
- Shorts URL이 팝업 목록에 표시된다.
- YouTube 홈, 검색, 채널 페이지가 목록에서 제외된다.
- 초기 목록이 Chrome 탭 순서대로 왼쪽에서 오른쪽으로 표시된다.
- 드래그앤드롭으로 재생 순서를 바꿀 수 있다.
- 시작 버튼이 재정렬된 첫 항목부터 재생을 시작한다.
- 재생 전에 대상 탭이 활성화된다.
- 영상이 끝나면 다음 큐 탭이 활성화되고 재생된다.
- 닫힌 큐 탭은 건너뛴다.
- 비영상 URL로 바뀐 큐 탭은 건너뛴다.
- 마지막 영상 이후 큐가 별도 알림 없이 종료된다.

## 개발

```bash
npm test
```
```

- [ ] **Step 2: 전체 테스트를 실행한다**

Run:

```bash
npm test
```

Expected:

```text
# pass 12
```

- [ ] **Step 3: 확장 프로그램 파일이 모두 있는지 확인한다**

Run:

```bash
find extension -maxdepth 1 -type f | sort
```

Expected:

```text
extension/background.js
extension/content.js
extension/manifest.json
extension/popup.css
extension/popup.html
extension/popup.js
extension/shared.js
```

- [ ] **Step 4: 커밋한다**

```bash
git add README.md
git commit -m "docs: add extension usage guide"
```

---

### Task 6: 최종 통합 검증

**Files:**
- Modify: files changed by earlier tasks only when verification exposes a concrete failure.

- [ ] **Step 1: 전체 단위 테스트를 실행한다**

Run:

```bash
npm test
```

Expected:

```text
# pass 12
```

- [ ] **Step 2: Git 상태를 확인한다**

Run:

```bash
git status --short
```

Expected:

```text
```

- [ ] **Step 3: Chrome에서 수동 검증을 수행한다**

Run:

```bash
printf '%s\n' \
  '1. chrome://extensions 에서 extension/ 폴더를 로드한다.' \
  '2. watch URL 두 개와 shorts URL 한 개를 같은 창에 연다.' \
  '3. YouTube 홈 또는 검색 페이지를 같은 창에 연다.' \
  '4. 확장 아이콘을 클릭해 영상 세 개만 표시되는지 확인한다.' \
  '5. 목록 순서를 드래그앤드롭으로 바꾼다.' \
  '6. 시작 버튼을 누르고 첫 번째 큐 탭이 활성화되는지 확인한다.' \
  '7. 영상 종료 후 다음 큐 탭으로 넘어가는지 확인한다.'
```

Expected:

```text
위 7개 항목을 Chrome에서 직접 확인한다.
```

- [ ] **Step 4: 최종 커밋이 필요한지 확인한다**

Run:

```bash
git status --short
```

Expected:

```text
```

If manual verification required a fix, commit the specific fix:

```bash
git add extension test README.md
git commit -m "fix: stabilize youtube tab playback flow"
```

---

## 자체 검토 결과

- 설계 문서의 요구사항은 Task 1부터 Task 6까지 모두 연결된다.
- 일반 영상과 Shorts URL 판정은 Task 1에서 테스트한다.
- 비영상 YouTube 페이지 제외는 Task 1과 Task 4의 스캔 로직에서 다룬다.
- 드래그앤드롭 순서 변경은 Task 4에서 구현하고 테스트한다.
- 탭 활성화, 종료 이벤트 후 다음 탭 이동, 닫힌 탭 skip은 Task 3에서 테스트한다.
- 실제 Chrome/YouTube 동작은 Task 5와 Task 6의 수동 검증으로 확인한다.
