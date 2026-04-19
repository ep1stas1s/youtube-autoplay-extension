const test = require("node:test");
const assert = require("node:assert/strict");

const { moveItem } = require("../extension/popup");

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
