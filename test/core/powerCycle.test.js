const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const powerPath = require.resolve("#functions/core/powerCycle");
const loadPath = require.resolve("#functions/core/load");
const bootPath = require.resolve("#boot");

/**
 * Runs a power-cycle test in an isolated application process.
 *
 * Prevents process.exit(), lifecycle state and cache invalidation
 * from interfering with the main test runner.
 *
 * @param {import("node:test").TestContext} t
 * @param {Object<string, string>} files
 * @param {string} code
 * @param {number} [expectedExit=0]
 */
function runPowerTest(t, files, code, expectedExit = 0) {
    const root = fs.mkdtempSync(
        path.join(os.tmpdir(), "lumina-power-")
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

    fs.mkdirSync(path.join(root, "config/core"), {
        recursive: true
    });

    fs.writeFileSync(
        path.join(root, "config/core/log.js"),
        "module.exports = { fileLogging: false };"
    );

    const result = spawnSync(process.execPath, [
        "-e",
        `
            const assert = require("node:assert/strict");
            const path = require("node:path");
            const fs = require("node:fs");

            // Prevent gracefulShutdown from starting boot.js.
            require.cache[${JSON.stringify(bootPath)}] = {
                id: ${JSON.stringify(bootPath)},
                filename: ${JSON.stringify(bootPath)},
                loaded: true,
                exports: {
                    readline: null
                }
            };

            const {
                gracefulShutdown,
                reload,
                refreshCycle,
                healthCheck
            } = require(${JSON.stringify(powerPath)});

            const { load } = require(
                ${JSON.stringify(loadPath)}
            );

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
        timeout: 10000
    });

    assert.ifError(result.error);

    assert.equal(
        result.status,
        expectedExit,
        result.stdout + "\n" + result.stderr
    );

    return result;
}

test("gracefulShutdown closes loaded applications", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                closed: false,

                async execute() {},

                async close() {
                    this.closed = true;
                }
            };
        `
    }, `
        await load("apps");

        const app = require(
            path.join(process.cwd(), "apps/sample.cjs")
        );

        assert.equal(app.closed, false);

        assert.equal(
            await gracefulShutdown("Regression test", false),
            true
        );

        assert.equal(app.closed, true);
    `);
});

test("gracefulShutdown closes apps, plugins and preloads in order", t => {
    const files = {};

    for (const dir of ["apps", "plugins", "preload"]) {
        files[dir + "/sample.cjs"] = `
            module.exports = {
                async execute() {},

                async close() {
                    require("node:fs").appendFileSync(
                        "shutdown-order.txt",
                        "${dir}\\n"
                    );
                }
            };
        `;
    }

    runPowerTest(t, files, `
        await load("preload");
        await load("plugins");
        await load("apps");

        assert.equal(
            await gracefulShutdown("Regression test", false),
            true
        );

        const order = fs.readFileSync(
            "shutdown-order.txt",
            "utf8"
        ).trim().split("\\n");

        assert.deepEqual(order, [
            "apps",
            "plugins",
            "preload"
        ]);
    `);
});

test("gracefulShutdown reports failed cleanup", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async close() {
                    throw new Error("Simulated cleanup failure");
                }
            };
        `
    }, `
        await load("apps");

        assert.equal(
            await gracefulShutdown("Regression test", false),
            false
        );
    `);
});

test("gracefulShutdown exits with code zero on success", t => {
    runPowerTest(t, {}, `
        await gracefulShutdown("Regression test", true);

        // Reaching this line means shutdown did not exit.
        process.exit(99);
    `, 0);
});

test("gracefulShutdown exits with code one on failure", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async close() {
                    throw new Error("Simulated failure");
                }
            };
        `
    }, `
        await load("apps");
        await gracefulShutdown("Regression test", true);

        process.exit(99);
    `, 1);
});

test("refreshCycle refreshes loaded applications", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                refreshCount: 0,

                async execute() {},

                async refresh() {
                    this.refreshCount++;
                }
            };
        `
    }, `
        await load("apps");

        const app = require(
            path.join(process.cwd(), "apps/sample.cjs")
        );

        assert.equal(
            await refreshCycle("Regression test"),
            true
        );

        assert.equal(app.refreshCount, 1);
    `);
});

test("refreshCycle supports consecutive refreshes", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                refreshCount: 0,

                async execute() {},

                async refresh() {
                    this.refreshCount++;
                }
            };
        `
    }, `
        await load("apps");

        const app = require(
            path.join(process.cwd(), "apps/sample.cjs")
        );

        assert.equal(await refreshCycle("First"), true);
        assert.equal(await refreshCycle("Second"), true);

        assert.equal(app.refreshCount, 2);
    `);
});

test("refreshCycle rejects overlapping refreshes", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async refresh() {
                    await new Promise(resolve => {
                        setTimeout(resolve, 100);
                    });
                }
            };
        `
    }, `
        await load("apps");

        const first = refreshCycle("First");
        const second = await refreshCycle("Second");

        assert.equal(second, false);
        assert.equal(await first, true);
    `);
});

test("reload closes old applications and loads updated code", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                version: 1,
                closed: false,

                async execute() {},

                async close() {
                    this.closed = true;
                }
            };
        `
    }, `
        const filename = path.join(
            process.cwd(),
            "apps/sample.cjs"
        );

        await load("apps");

        const original = require(filename);

        fs.writeFileSync(filename, \`
            module.exports = {
                version: 2,
                executed: false,

                async execute() {
                    this.executed = true;
                }
            };
        \`);

        assert.equal(
            await reload("Regression test"),
            true
        );

        const updated = require(filename);

        assert.equal(original.closed, true);
        assert.equal(updated.version, 2);
        assert.equal(updated.executed, true);
        assert.notEqual(original, updated);
    `);
});

test("healthCheck reports healthy applications", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async health() {
                    return true;
                }
            };
        `
    }, `
        await load("apps");

        assert.equal(
            await healthCheck("Regression test", true),
            true
        );
    `);
});

test("healthCheck reports unhealthy applications", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async health() {
                    return false;
                }
            };
        `
    }, `
        await load("apps");

        assert.equal(
            await healthCheck("Regression test", true),
            false
        );
    `);
});

test("healthCheck rejects concurrent health checks", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async health() {
                    await new Promise(resolve => {
                        setTimeout(resolve, 100);
                    });

                    return true;
                }
            };
        `
    }, `
        await load("apps");

        const first = healthCheck("First", true);
        const second = await healthCheck("Second", true);

        assert.equal(second, false);
        assert.equal(await first, true);
    `);
});