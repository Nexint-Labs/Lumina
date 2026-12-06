const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
    runSubprocess
} = require("../helpers/subprocess.cjs");

const config = {
    "config/core/log.js": `
        module.exports = {
            fileLogging: false
        };
    `
};

function runPowerTest(t, files, code, options = {}) {
    return runSubprocess(t, {
        ...config,
        ...files
    }, `
        const {
            reload,
            refreshCycle,
            gracefulShutdown,
            healthCheck
        } = core("powerCycle.js");

        const { load } = core("load.js");

        ${code}
    `, options);
}

const application = {
    "apps/sample.cjs": `
        module.exports = {
            async execute() {},

            async close() {
                if (global.closeBarrier) {
                    await global.closeBarrier;
                }
            },

            async refresh() {
                if (global.refreshBarrier) {
                    await global.refreshBarrier;
                }
            },

            async health() {
                if (global.healthBarrier) {
                    await global.healthBarrier;
                }

                return true;
            }
        };
    `
};

test("reload rejects concurrent reloads", t => {
    runPowerTest(t, application, `
        await load("apps");

        let release;

        global.closeBarrier = new Promise(resolve => {
            release = resolve;
        });

        const first = reload("First reload");
        const second = await reload("Second reload");

        release();

        assert.equal(await first, true);
        assert.equal(second, false);
    `);
});

test("reload rejects refresh during reload", t => {
    runPowerTest(t, application, `
        await load("apps");

        let release;

        global.closeBarrier = new Promise(resolve => {
            release = resolve;
        });

        const first = reload("Active reload");
        const second = await refreshCycle("Overlapping refresh");

        release();

        assert.equal(await first, true);
        assert.equal(second, false);
    `);
});

test("refresh rejects reload during refresh", t => {
    runPowerTest(t, application, `
        await load("apps");

        let release;

        global.refreshBarrier = new Promise(resolve => {
            release = resolve;
        });

        const first = refreshCycle("Active refresh");
        const second = await reload("Overlapping reload");

        release();

        assert.equal(await first, true);
        assert.equal(second, false);
    `);
});

test("healthCheck rejects checks during refresh", t => {
    runPowerTest(t, application, `
        await load("apps");

        let release;

        global.refreshBarrier = new Promise(resolve => {
            release = resolve;
        });

        const first = refreshCycle("Active refresh");
        const second = await healthCheck("Overlapping health", true);

        release();

        assert.equal(await first, true);
        assert.equal(second, false);
    `);
});

test("reload rejects reload during health check", t => {
    runPowerTest(t, application, `
        await load("apps");

        let release;

        global.healthBarrier = new Promise(resolve => {
            release = resolve;
        });

        const first = healthCheck("Active health check", true);
        const second = await reload("Overlapping reload");

        release();

        assert.equal(await first, true);
        assert.equal(second, false);
    `);
});

test("refresh rejects refresh during health check", t => {
    runPowerTest(t, application, `
        await load("apps");

        let release;

        global.healthBarrier = new Promise(resolve => {
            release = resolve;
        });

        const first = healthCheck("Active health check", true);
        const second = await refreshCycle("Overlapping refresh");

        release();

        assert.equal(await first, true);
        assert.equal(second, false);
    `);
});

test("healthCheck rejects checks during reload", t => {
    runPowerTest(t, application, `
        await load("apps");

        let release;

        global.closeBarrier = new Promise(resolve => {
            release = resolve;
        });

        const first = reload("Active reload");
        const second = await healthCheck("Overlapping health", true);

        release();

        assert.equal(await first, true);
        assert.equal(second, false);
    `);
});

test("reload supports consecutive reloads", t => {
    runPowerTest(t, application, `
        await load("apps");

        assert.equal(await reload("First reload"), true);
        assert.equal(await reload("Second reload"), true);
    `);
});

test("healthCheck supports consecutive checks", t => {
    runPowerTest(t, application, `
        await load("apps");

        assert.equal(await healthCheck("First check", true), true);
        assert.equal(await healthCheck("Second check", true), true);
    `);
});

test("duplicate graceful shutdown escalates to forced shutdown", t => {
    const result = runPowerTest(t, {
        "apps/sample.cjs": `
            let closing = false;

            module.exports = {
                async execute() {},

                async close() {
                    if (closing) return;

                    closing = true;

                    await new Promise(() => {});
                }
            };
        `
    }, `
        await load("apps");

        void gracefulShutdown("First shutdown", false);

        await gracefulShutdown("Duplicate shutdown", false);

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes("0x0004")
    );

    assert.ok(
        result.stderr.includes("Additional shutdown requested")
    );
});

test("shutdown during reload escalates to forced shutdown", t => {
    const result = runPowerTest(t, {
        "apps/sample.cjs": `
            let closing = false;

            module.exports = {
                async execute() {},

                async close() {
                    if (closing) return;

                    closing = true;

                    await new Promise(() => {});
                }
            };
        `
    }, `
        await load("apps");

        void reload("Active reload");

        await gracefulShutdown("Overlapping shutdown", true);

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes("0x0004")
    );

    assert.ok(
        result.stderr.includes(
            "Shutdown triggered while another power operation"
        )
    );
});

test("reload terminates when application cleanup fails", t => {
    const result = runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async close() {
                    throw new Error("Simulated reload cleanup failure");
                }
            };
        `
    }, `
        await load("apps");

        await reload("Failed cleanup");

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes("Simulated reload cleanup failure")
    );

    assert.ok(
        result.stderr.includes("0x0003")
    );
});

test("refresh terminates when application refresh fails", t => {
    const result = runPowerTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async refresh() {
                    throw new Error("Simulated refresh failure");
                }
            };
        `
    }, `
        await load("apps");

        await refreshCycle("Failed refresh");

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes("Simulated refresh failure")
    );
});

test("healthCheck terminates under shutdown policy", t => {
    const result = runPowerTest(t, {
        "config/core/core.js": `
            module.exports = {
                errorPolicy: {
                    uncaughtException: "shutdown",
                    unhandledRejection: "warn",
                    healthPolicy: "shutdown"
                }
            };
        `,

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

        await healthCheck("Failed health check", true);

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes("0x0004")
    );

    assert.ok(
        result.stderr.includes("failed the heartbeat")
    );
});

test("healthCheck survives under continue policy", t => {
    runPowerTest(t, {
        "config/core/core.js": `
            module.exports = {
                errorPolicy: {
                    uncaughtException: "shutdown",
                    unhandledRejection: "warn",
                    healthPolicy: "continue"
                }
            };
        `,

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
            await healthCheck("Failed health check", true),
            false
        );

        assert.equal(
            await healthCheck("Second health check", true),
            false
        );
    `);
});

test("reload reports failed application initialization", t => {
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
                        throw new Error("Reload initialization failed");
                    }
                },

                async close() {}
            };
        `
    }, `
        assert.equal(await load("apps"), 1);

        global.failInitialization = true;

        const success = await reload("Failed initialization");

        assert.equal(success, false);
    `);
});