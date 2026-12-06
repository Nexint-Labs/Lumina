const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
    load,
    close,
    refresh,
    health,
    listFiles
} = require("#functions/core/load");

/**
 * Creates an isolated application directory.
 * Automatically removes its files and cached modules after testing.
 *
 * @param {import("node:test").TestContext} t
 * @returns {string}
 */
function createFixture(t) {
    const root = fs.mkdtempSync(
        path.join(os.tmpdir(), "lumina-test-")
    );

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

test("load executes application hooks", async t => {
    const root = createFixture(t);
    const filename = path.join(root, "apps", "sample.cjs");

    fs.writeFileSync(filename, `
        module.exports = {
            executed: false,

            async execute() {
                this.executed = true;
            }
        };
    `);

    assert.equal(await load("apps", root), 1);
    assert.equal(require(filename).executed, true);
});

test("load skips Discord command execution", async t => {
    const root = createFixture(t);
    const filename = path.join(root, "apps", "command.cjs");

    fs.writeFileSync(filename, `
        module.exports = {
            data: {},
            executed: false,

            async execute() {
                this.executed = true;
            }
        };
    `);

    assert.equal(await load("apps", root), 0);
    assert.equal(require(filename).executed, false);
});

test("close executes cached application cleanup", async t => {
    const root = createFixture(t);
    const filename = path.join(root, "apps", "sample.cjs");

    fs.writeFileSync(filename, `
        module.exports = {
            closed: false,

            async execute() {},

            async close() {
                this.closed = true;
            }
        };
    `);

    await load("apps", root);

    assert.equal(await close("apps", root), true);
    assert.equal(require(filename).closed, true);
});

test("close does not initialize uncached applications", async t => {
    const root = createFixture(t);
    const filename = path.join(root, "apps", "sample.cjs");

    fs.writeFileSync(filename, `
        module.exports = {
            async close() {}
        };
    `);

    assert.equal(await close("apps", root), true);
    assert.equal(require.cache[filename], undefined);
});

test("refresh executes application refresh hooks", async t => {
    const root = createFixture(t);
    const filename = path.join(root, "apps", "sample.cjs");

    fs.writeFileSync(filename, `
        module.exports = {
            refreshed: false,

            async refresh() {
                this.refreshed = true;
            }
        };
    `);

    assert.equal(await refresh("apps", root), true);
    assert.equal(require(filename).refreshed, true);
});

test("health reports unhealthy applications", async t => {
    const root = createFixture(t);
    const filename = path.join(root, "apps", "sample.cjs");

    fs.writeFileSync(filename, `
        module.exports = {
            async execute() {},

            async health() {
                return false;
            }
        };
    `);

    await load("apps", root);

    assert.equal(await health("apps", root), false);
});

test("listFiles ignores non-JavaScript files", t => {
    const root = createFixture(t);
    const apps = path.join(root, "apps");

    fs.writeFileSync(path.join(apps, "a.js"), "");
    fs.writeFileSync(path.join(apps, "b.cjs"), "");
    fs.writeFileSync(path.join(apps, "c.mjs"), "");
    fs.writeFileSync(path.join(apps, "README.md"), "");

    assert.equal(listFiles("apps", root), 3);
});