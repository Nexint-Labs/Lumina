const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const configPath = require.resolve("#functions/core/getConfig");

/**
 * Runs a configuration test in an isolated application directory.
 *
 * A subprocess is necessary because Lumina captures its application
 * root when the directory module is first imported.
 *
 * @param {import("node:test").TestContext} t
 * @param {Object<string, string>} files
 * @param {string} code
 */
function runConfigTest(t, files, code) {
    const root = fs.mkdtempSync(
        path.join(os.tmpdir(), "lumina-config-")
    );

    t.after(() => {
        fs.rmSync(root, {
            recursive: true,
            force: true
        });
    });

    for (const [filename, content] of Object.entries(files)) {
        const destination = path.join(root, filename);

        fs.mkdirSync(path.dirname(destination), {
            recursive: true
        });

        fs.writeFileSync(destination, content);
    }

    const result = spawnSync(process.execPath, [
        "-e",
        `
            const assert = require("node:assert/strict");
            const { getConfig } = require(
                ${JSON.stringify(configPath)}
            );

            ${code}
        `
    ], {
        cwd: root,
        encoding: "utf8",
        timeout: 5000
    });

    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
}

test("getConfig loads framework defaults", t => {
    runConfigTest(t, {}, `
        const config = getConfig("core/core");

        assert.equal(config.verbose, false);
        assert.equal(config.autoUpdate, true);
        assert.equal(config.errorPolicy.uncaughtException, "shutdown");
    `);
});

test("getConfig applies application overrides", t => {
    runConfigTest(t, {
        "config/core/core.js": `
            module.exports = {
                verbose: true,
                autoUpdate: false
            };
        `
    }, `
        const config = getConfig("core/core");

        assert.equal(config.verbose, true);
        assert.equal(config.autoUpdate, false);
    `);
});

test("getConfig preserves unspecified framework defaults", t => {
    runConfigTest(t, {
        "config/core/core.js": `
            module.exports = {
                verbose: true
            };
        `
    }, `
        const config = getConfig("core/core");

        assert.equal(config.verbose, true);
        assert.equal(config.autoUpdate, true);
        assert.equal(config.devName, "Nexint");
    `);
});

test("getConfig supports application-only configuration", t => {
    runConfigTest(t, {
        "config/custom.js": `
            module.exports = {
                name: "Miku",
                enabled: true
            };
        `
    }, `
        assert.deepEqual(getConfig("custom"), {
            name: "Miku",
            enabled: true
        });
    `);
});

test("getConfig returns an empty object for missing files", t => {
    runConfigTest(t, {}, `
        assert.deepEqual(
            getConfig("nonexistent-config"),
            {}
        );
    `);
});

test("getConfig uses shallow configuration overrides", t => {
    runConfigTest(t, {
        "config/core/core.js": `
            module.exports = {
                errorPolicy: {
                    uncaughtException: "warn"
                }
            };
        `
    }, `
        const config = getConfig("core/core");

        assert.deepEqual(config.errorPolicy, {
            uncaughtException: "warn"
        });
    `);
});