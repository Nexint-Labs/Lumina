const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { clearDirectory } = require("#functions/core/clearCache");

/**
 * Creates an isolated directory for cache testing.
 * Removes temporary files and cached modules after testing.
 *
 * @param {import("node:test").TestContext} t
 * @returns {string}
 */
function createFixture(t) {
    const root = fs.realpathSync(
        fs.mkdtempSync(
            path.join(os.tmpdir(), "lumina-cache-")
        )
    );

    fs.mkdirSync(path.join(root, "functions"));
    fs.mkdirSync(path.join(root, "apps"));

    t.after(() => {
        for (const filename of Object.keys(require.cache)) {
            if (filename.startsWith(root + path.sep)) {
                delete require.cache[filename];
            }
        }

        fs.rmSync(root, {
            recursive: true,
            force: true
        });
    });

    return root;
}

test("clearDirectory removes cached modules", t => {
    const root = createFixture(t);
    const filename = path.join(root, "functions", "sample.cjs");

    fs.writeFileSync(filename, "module.exports = {};");

    require(filename);

    assert.ok(require.cache[filename]);
    assert.equal(clearDirectory("functions", root), 1);
    assert.equal(require.cache[filename], undefined);
});

test("clearDirectory preserves persistent modules", t => {
    const root = createFixture(t);
    const filename = path.join(root, "functions", "sample.cjs");

    fs.writeFileSync(filename, `
        module.exports = {
            persist: true
        };
    `);

    const original = require(filename);

    assert.equal(clearDirectory("functions", root), 0);
    assert.ok(require.cache[filename]);
    assert.equal(require(filename), original);
});

test("clearDirectory ignores unrelated directories", t => {
    const root = createFixture(t);

    const target = path.join(root, "functions", "sample.cjs");
    const unrelated = path.join(root, "apps", "sample.cjs");

    fs.writeFileSync(target, "module.exports = {};");
    fs.writeFileSync(unrelated, "module.exports = {};");

    require(target);
    require(unrelated);

    assert.equal(clearDirectory("functions", root), 1);
    assert.equal(require.cache[target], undefined);
    assert.ok(require.cache[unrelated]);
});

test("clearDirectory allows updated code to load", t => {
    const root = createFixture(t);
    const filename = path.join(root, "functions", "sample.cjs");

    fs.writeFileSync(filename, "module.exports = 1;");

    assert.equal(require(filename), 1);

    fs.writeFileSync(filename, "module.exports = 2;");

    // The original module should still be cached.
    assert.equal(require(filename), 1);

    assert.equal(clearDirectory("functions", root), 1);

    // The updated module should now be loaded.
    assert.equal(require(filename), 2);
});

test("clearDirectory returns zero for an empty cache", t => {
    const root = createFixture(t);

    assert.equal(clearDirectory("functions", root), 0);
});