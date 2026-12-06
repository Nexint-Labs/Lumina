const { test } = require("node:test");
const assert = require("node:assert/strict");

const { pluralValues } = require("#functions/core/pluralValues");
const delay = require("#functions/core/delay");

test("pluralValues returns an empty suffix for one", () => {
    assert.equal(pluralValues(1), "");
});

test("pluralValues returns s for plural values", () => {
    assert.equal(pluralValues(0), "s");
    assert.equal(pluralValues(2), "s");
    assert.equal(pluralValues(100), "s");
});

test("delay resolves after the requested duration", async () => {
    const start = performance.now();

    await delay(30);

    assert.ok(performance.now() - start >= 29);
});