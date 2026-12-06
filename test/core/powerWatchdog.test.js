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
        const { log } = core("log.mjs");

        ${code}
    `, options);
}

const shortenWatchdog = function (duration) {
    return `
        const originalTimeout = global.setTimeout;

        global.setTimeout = function (
            callback,
            duration,
            ...args
        ) {
            if (duration === ${duration}) {
                duration = 50;
            }

            return originalTimeout(
                callback,
                duration,
                ...args
            );
        };
    `;
};

test("reload watchdog terminates hanging cleanup", t => {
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
        ${shortenWatchdog(60000)}

        await load("apps");

        await reload("Watchdog regression");

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes(
            "Reload exceeded its timeout."
        )
    );
});

test("refreshCycle watchdog terminates hanging refresh", t => {
    const result = runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async refresh() {
                    await new Promise(() => {});
                },

                async close() {}
            };
        `
    }, `
        ${shortenWatchdog(30000)}

        await load("apps");

        await refreshCycle("Watchdog regression");

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes(
            "Refresh exceeded its timeout."
        )
    );
});

test("healthCheck watchdog terminates hanging health hook", t => {
    const result = runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async health() {
                    await new Promise(() => {});
                },

                async close() {}
            };
        `
    }, `
        ${shortenWatchdog(15000)}

        await load("apps");

        await healthCheck(
            "Watchdog regression",
            true
        );

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes(
            "Health check exceeded its timeout."
        )
    );
});

const trackWatchdog = function (duration) {
    return `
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

            if (duration === ${duration}) {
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
    `;
};

test("reload cancels watchdog after success", t => {
    runPowerTest(t, {}, `
        ${trackWatchdog(60000)}

        assert.equal(
            await reload("Successful reload"),
            true
        );

        assert.ok(watchdog);
        assert.equal(cancelled, true);
    `);
});

test("refreshCycle cancels watchdog after success", t => {
    runPowerTest(t, {}, `
        ${trackWatchdog(30000)}

        assert.equal(
            await refreshCycle("Successful refresh"),
            true
        );

        assert.ok(watchdog);
        assert.equal(cancelled, true);
    `);
});

test("healthCheck cancels watchdog after success", t => {
    runPowerTest(t, {}, `
        ${trackWatchdog(15000)}

        assert.equal(
            await healthCheck("Successful health", true),
            true
        );

        assert.ok(watchdog);
        assert.equal(cancelled, true);
    `);
});

test("reload watchdog survives logger failure", t => {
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
        ${shortenWatchdog(60000)}

        log.fatal = async function () {
            throw new Error("TEST_WATCHDOG_FAILURE");
        };

        await load("apps");

        await reload("Watchdog logger failure");

        process.exit(99);
    `, {
        expectedExit: 2
    });
});

test("refreshCycle watchdog survives logger failure", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async refresh() {
                    await new Promise(() => {});
                }
            };
        `
    }, `
        ${shortenWatchdog(30000)}

        log.fatal = async function () {
            throw new Error("TEST_WATCHDOG_FAILURE");
        };

        await load("apps");

        await refreshCycle("Watchdog logger failure");

        process.exit(99);
    `, {
        expectedExit: 2
    });
});

test("healthCheck watchdog survives logger failure", t => {
    runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async health() {
                    await new Promise(() => {});
                }
            };
        `
    }, `
        ${shortenWatchdog(15000)}

        log.fatal = async function () {
            throw new Error("TEST_WATCHDOG_FAILURE");
        };

        await load("apps");

        await healthCheck(
            "Watchdog logger failure",
            true
        );

        process.exit(99);
    `, {
        expectedExit: 2
    });
});