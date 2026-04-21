const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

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

test("fallback 제목은 언어 인자를 따른다", () => {
  assert.equal(
    fallbackTitleForUrl("https://www.youtube.com/watch?v=abc123", "en"),
    "YouTube Video abc123"
  );
  assert.equal(
    buildQueueEntry({
      tabId: 11,
      windowId: 22,
      url: "https://www.youtube.com/watch?v=abc123",
      title: " ",
      language: "en-US"
    }).title,
    "YouTube Video abc123"
  );
});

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

test("브라우저 global 경로로도 API를 노출한다", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "extension", "shared.js"), "utf8");
  const context = {
    console,
    URL,
    globalThis: {}
  };

  vm.runInNewContext(source, context, { filename: "extension/shared.js" });

  assert.equal(typeof context.globalThis.YoutubeAutoplayShared, "object");
  assert.equal(
    context.globalThis.YoutubeAutoplayShared.getYoutubeVideoKind("https://www.youtube.com/watch?v=abc123"),
    "video"
  );
  assert.equal(
    context.globalThis.YoutubeAutoplayShared.fallbackTitleForUrl("https://www.youtube.com/shorts/short123"),
    "YouTube Shorts short123"
  );
});
