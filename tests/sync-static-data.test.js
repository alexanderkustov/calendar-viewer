const test = require("node:test");
const assert = require("node:assert");

const { assertUniqueCalendarNames } = require("../scripts/sync-static-data.js");

test("accepts unique calendar names", () => {
  assert.doesNotThrow(() => assertUniqueCalendarNames([{ name: "A" }, { name: "B" }]));
});

test("rejects duplicate calendar names", () => {
  assert.throws(
    () => assertUniqueCalendarNames([{ name: "A" }, { name: "B" }, { name: "A" }]),
    /Duplicate calendar name: A/
  );
});
