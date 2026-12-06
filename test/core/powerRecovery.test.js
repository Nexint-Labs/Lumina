const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
    runSubprocess
} = require("../helpers/subprocess.cjs");

function runPowerTest(t, files, code, options = {}) {
    return runSubprocess(t, {
        "config/core/log.js": `
            module.exports = {
                fileLogging: false
            };
        `,
        ...files
    }, `
        const {
            gracefulShutdown,
            reload,
            refreshCycle,
            healthCheck
        } = core("powerCycle.js");

        const { load } = core("load.js");

        ${code}
    `, options);
}

test("gracefulShutdown watchdog terminates hanging cleanup", t => {
    const result = runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async close() {
                    if (global.closing) return;

                    global.closing = true;

                    await new Promise(() => {});
                }
            };
        `
    }, `
        const originalTimeout = global.setTimeout;

        global.setTimeout = function (
            callback,
            duration,
            ...args
        ) {
            if (duration === 30000) {
                duration = 50;
            }

            return originalTimeout(
                callback,
                duration,
                ...args
            );
        };

        await load("apps");

        await gracefulShutdown(
            "Watchdog regression",
            true
        );

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes(
            "Shutdown exceeded its timeout."
        )
    );

    assert.ok(
        result.stderr.includes("0x0003")
    );
});

test("gracefulShutdown watchdog survives logger failure", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async close() {
                    await new Promise(() => {});
                }
            };
        `
    }, `
        const { log } = core("log.mjs");

        log.fatal = async function () {
            throw new Error("TEST_WATCHDOG_LOG_FAILURE");
        };

        const originalTimeout = global.setTimeout;

        global.setTimeout = function (
            callback,
            duration,
            ...args
        ) {
            if (duration === 30000) {
                duration = 50;
            }

            return originalTimeout(
                callback,
                duration,
                ...args
            );
        };

        await load("apps");

        await gracefulShutdown(
            "Watchdog logger failure",
            true
        );

        process.exit(99);
    `, {
        expectedExit: 2
    });
});

test("gracefulShutdown cancels watchdog after successful cleanup", t => {
    runPowerTest(t, {}, `
        const originalTimeout = global.setTimeout;
        const originalClear = global.clearTimeout;

        let watchdog;
        let cancelled = false;

        global.setTimeout = function (
            callback,
            duration,
            ...args
        ) {
            const timer = originalTimeout(
                callback,
                duration,
                ...args
            );

            if (duration === 30000) {
                watchdog = timer;
            }

            return timer;
        };

        global.clearTimeout = function (timer) {
            if (timer === watchdog) {
                cancelled = true;
            }

            return originalClear(timer);
        };

        assert.equal(
            await gracefulShutdown("Successful cleanup", false),
            true
        );

        assert.ok(watchdog);
        assert.equal(cancelled, true);
    `);
});

test("reload recovers after failed initialization", t => {
    runPowerTest(t, {
        "config/core/core.js": `
            module.exports = {
                errorPolicy: {
                    uncaughtException: "warn",
                    unhandledRejection: "warn",
                    healthPolicy: "warn"
                }
            };
        `,

        "apps/sample.cjs": `
            module.exports = {
                async execute() {
                    if (global.failInitialization) {
                        throw new Error("TEST_INIT_FAILURE");
                    }

                    global.initialized = true;
                },

                async close() {
                    global.initialized = false;
                }
            };
        `
    }, `
        await load("apps");

        global.failInitialization = true;

        assert.equal(
            await reload("Failed reload"),
            false
        );

        assert.equal(global.initialized, false);

        global.failInitialization = false;

        assert.equal(
            await reload("Recovery reload"),
            true
        );

        assert.equal(global.initialized, true);
    `);
});

test("reload reports failed plugin initialization", t => {
    runPowerTest(t, {
        "config/core/core.js": `
            module.exports = {
                errorPolicy: {
                    uncaughtException: "warn",
                    unhandledRejection: "warn",
                    healthPolicy: "warn"
                }
            };
        `,

        "plugins/sample.cjs": `
            module.exports = {
                async execute() {
                    if (global.failInitialization) {
                        throw new Error("TEST_PLUGIN_FAILURE");
                    }
                },

                async close() {}
            };
        `
    }, `
        await load("plugins");

        global.failInitialization = true;

        assert.equal(
            await reload("Failed plugin reload"),
            false
        );
    `);
});

test("refreshCycle preserves loaded application instances", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                state: 0,

                async execute() {
                    this.state = 100;
                },

                async refresh() {
                    this.state++;
                }
            };
        `
    }, `
        await load("apps");

        const filename = path.resolve(
            "apps/sample.cjs"
        );

        const original = require(filename);

        assert.equal(original.state, 100);

        assert.equal(
            await refreshCycle("Preserve application"),
            true
        );

        const refreshed = require(filename);

        assert.equal(refreshed, original);
        assert.equal(refreshed.state, 101);
    `);
});

test("reload preserves initialized preload instances", t => {
    runPowerTest(t, {
        "preload/sample.cjs": `
            module.exports = {
                executions: 0,
                closures: 0,

                async execute() {
                    this.executions++;
                },

                async close() {
                    this.closures++;
                }
            };
        `
    }, `
        await load("preload");

        const filename = path.resolve(
            "preload/sample.cjs"
        );

        const original = require(filename);

        assert.equal(
            await reload("Preserve preload"),
            true
        );

        assert.equal(require(filename), original);
        assert.equal(original.executions, 1);
        assert.equal(original.closures, 0);
    `);
});

test("healthCheck detects unhealthy application plugins", t => {
    runPowerTest(t, {
        "plugins/sample.cjs": `
            module.exports = {
                async execute() {},

                async health() {
                    global.checked = true;
                    return false;
                }
            };
        `
    }, `
        global.checked = false;

        await load("plugins");

        const result = await healthCheck(
            "Plugin health check",
            true
        );

        assert.equal(global.checked, true);
        assert.equal(result, false);
    `);
});

test("healthCheck recovers after a throwing health hook", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async health() {
                    if (global.failHealth) {
                        throw new Error("TEST_HEALTH_FAILURE");
                    }

                    return true;
                }
            };
        `
    }, `
        await load("apps");

        global.failHealth = true;

        assert.equal(
            await healthCheck("Failed health", true),
            false
        );

        global.failHealth = false;

        assert.equal(
            await healthCheck("Recovered health", true),
            true
        );
    `);
});

test("active graceful shutdown rejects other power operations", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async close() {
                    await global.closeBarrier;
                }
            };
        `
    }, `
        await load("apps");

        let release;

        global.closeBarrier = new Promise(resolve => {
            release = resolve;
        });

        const closing = gracefulShutdown(
            "Active shutdown",
            false
        );

        assert.equal(
            await reload("Overlapping reload"),
            false
        );

        assert.equal(
            await refreshCycle("Overlapping refresh"),
            false
        );

        assert.equal(
            await healthCheck("Overlapping health", true),
            false
        );

        release();

        assert.equal(await closing, true);
    `);
});