const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const frameworkDir = path.resolve(__dirname, "../..");

/**
 * Runs an isolated Lumina subprocess.
 *
 * @param {import("node:test").TestContext} t
 * @param {Object<string, string>} files
 * @param {string} code
 * @param {Object} [options]
 * @param {number} [options.expectedExit=0]
 * @param {number} [options.timeout=10000]
 * @param {boolean} [options.stubBoot=true]
 */
function runSubprocess(t, files, code, {
    expectedExit = 0,
    timeout = 10000,
    stubBoot = true
} = {}) {
    const root = fs.mkdtempSync(
        path.join(os.tmpdir(), "lumina-test-")
    );

    t.after(() => {
        fs.rmSync(root, {
            recursive: true,
            force: true
        });
    });

    const dirs = [
        "apps",
        "plugins",
        "preload",
        "functions",
        "config",
        "console",
        "test",
        "databases"
    ];

    for (const dir of dirs) {
        fs.mkdirSync(path.join(root, dir), {
            recursive: true
        });
    }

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
            const fs = require("node:fs");
            const path = require("node:path");

            const frameworkDir = ${JSON.stringify(frameworkDir)};

            function core(filename) {
                return require(
                    path.join(frameworkDir, "functions/core", filename)
                );
            }

            function preload(filename) {
                return require(
                    path.join(frameworkDir, "preload", filename)
                );
            }

            if (${stubBoot}) {
                const bootPath = path.join(frameworkDir, "boot.js");

                require.cache[bootPath] = {
                    id: bootPath,
                    filename: bootPath,
                    loaded: true,
                    exports: {
                        readline: null
                    }
                };
            }

            async function execute() {
                ${code}
            }

            execute().catch(error => {
                console.error(error);
                process.exitCode = 99;
            });
        `
    ], {
        cwd: root,
        encoding: "utf8",
        timeout,
        env: {
            ...process.env,
            LUMINA_LOG_FORMAT: "regression",
            FORCE_COLOR: "0"
        }
    });

    assert.ifError(result.error);

    assert.equal(
        result.status,
        expectedExit,
        result.stdout + "\n" + result.stderr
    );

    return {
        ...result,
        root
    };
}

module.exports = {
    runSubprocess
};