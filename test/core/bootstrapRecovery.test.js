const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    runBootstrap
} = require("../helpers/bootstrap.cjs");

test("bootstrap handles directory creation failure", async t => {
    const result = await runBootstrap(t, {}, {
        expectedExit: 1,

        setup: `
            const originalMkdir = fs.mkdirSync;

            fs.mkdirSync = function (directory, ...args) {
                if (
                    path.resolve(directory) ===
                    path.join(process.cwd(), "apps")
                ) {
                    throw new Error("TEST_DIRECTORY_FAILURE");
                }

                return originalMkdir.call(
                    fs,
                    directory,
                    ...args
                );
            };
        `
    });

    assert.ok(
        result.stderr.includes("TEST_DIRECTORY_FAILURE")
    );

    assert.ok(
        result.stderr.includes("0x0000")
    );

    assert.ok(
        !result.stdout.includes("Lumina is running.")
    );
});

test("bootstrap handles main initialization failure", async t => {
    const result = await runBootstrap(t, {}, {
        expectedExit: 1,

        setup: `
            const originalReadDir = fs.readdirSync;

            fs.readdirSync = function (directory, ...args) {
                if (
                    path.resolve(directory) ===
                    path.join(frameworkDir, "preload")
                ) {
                    throw new Error("TEST_MAIN_FAILURE");
                }

                return originalReadDir.call(
                    fs,
                    directory,
                    ...args
                );
            };
        `
    });

    assert.ok(
        result.stderr.includes("TEST_MAIN_FAILURE")
    );

    assert.ok(
        result.stderr.includes("0x0001")
    );

    assert.ok(
        !result.stdout.includes("Lumina is running.")
    );
});

test("bootstrap survives failure of the primary error handler", async t => {
    const result = await runBootstrap(t, {}, {
        expectedExit: 2,

        onReady: `
            const { log } = require(
                path.join(
                    frameworkDir,
                    "functions/core/log.mjs"
                )
            );

            log.error = function () {
                throw new Error("TEST_HANDLER_FAILURE");
            };

            setImmediate(() => {
                throw new Error("TEST_ORIGINAL_FAILURE");
            });
        `
    });

    assert.ok(
        result.stderr.includes("TEST_ORIGINAL_FAILURE")
    );

    assert.ok(
        result.stderr.includes("TEST_HANDLER_FAILURE")
    );

    assert.ok(
        result.stderr.includes(
            "Multiple runtime errors have occurred."
        )
    );
});

test("bootstrap survives cascading logger failures", async t => {
    const result = await runBootstrap(t, {}, {
        expectedExit: 3,

        onReady: `
            const { log } = require(
                path.join(
                    frameworkDir,
                    "functions/core/log.mjs"
                )
            );

            const { log: fatalLog } = require(
                path.join(
                    frameworkDir,
                    "functions/core/fatalShutdown.mjs"
                )
            );

            log.error = function () {
                throw new Error("TEST_HANDLER_FAILURE");
            };

            fatalLog.error = function () {
                throw new Error("TEST_EMERGENCY_FAILURE");
            };

            setImmediate(() => {
                throw new Error("TEST_ORIGINAL_FAILURE");
            });
        `
    });

    assert.ok(
        result.stderr.includes("TEST_ORIGINAL_FAILURE")
    );

    assert.ok(
        result.stderr.includes("TEST_HANDLER_FAILURE")
    );

    assert.ok(
        result.stderr.includes("TEST_EMERGENCY_FAILURE")
    );

    assert.ok(
        result.stderr.includes("TIP: You are fried.")
    );
});

test("bootstrap logs process warnings without terminating", async t => {
    const result = await runBootstrap(t, {}, {
        onReady: `
            process.emitWarning(
                "TEST_PROCESS_WARNING",
                "LuminaTestWarning"
            );

            setImmediate(() => {
                console.log("[TEST] Survived warning.");

                process.emit("SIGTERM");
            });
        `
    });

    assert.ok(
        result.stdout.includes(
            "LuminaTestWarning: TEST_PROCESS_WARNING"
        )
    );

    assert.ok(
        result.stdout.includes("[TEST] Survived warning.")
    );
});

test("bootstrap handles SIGBREAK on Windows", {
    skip: process.platform !== "win32"
}, async t => {
    const result = await runBootstrap(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async close() {
                    require("node:fs").writeFileSync(
                        "closed.txt",
                        "closed"
                    );
                }
            };
        `
    }, {
        onReady: `
            process.emit("SIGBREAK");
        `
    });

    assert.ok(
        fs.existsSync(
            path.join(result.root, "closed.txt")
        )
    );

    assert.ok(
        result.stdout.includes("Ctrl-Break")
    );
});

test("bootstrap handles SIGHUP according to platform", async t => {
    const result = await runBootstrap(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async close() {
                    require("node:fs").writeFileSync(
                        "closed.txt",
                        "closed"
                    );
                }
            };
        `
    }, {
        onReady: `
            process.emit("SIGHUP");

            if (process.platform !== "win32") {
                setImmediate(() => {
                    console.log("[TEST] Survived SIGHUP.");

                    process.emit("SIGTERM");
                });
            }
        `
    });

    if (process.platform === "win32") {
        assert.ok(
            result.stdout.includes("Console Closed")
        );
    } else {
        assert.ok(
            result.stdout.includes("SIGHUP received.")
        );

        assert.ok(
            result.stdout.includes("[TEST] Survived SIGHUP.")
        );
    }

    assert.ok(
        fs.existsSync(
            path.join(result.root, "closed.txt")
        )
    );
});

test("bootstrap avoids duplicate framework initialization in standalone mode", async t => {
    const result = await runBootstrap(t, {}, {
        setup: `
            const dirs = require(
                path.join(
                    frameworkDir,
                    "functions/core/dirs.js"
                )
            );

            dirs.standalone = true;

            const loader = require(
                path.join(
                    frameworkDir,
                    "functions/core/load.js"
                )
            );

            const originalLoad = loader.load;

            global.loadCalls = [];

            loader.load = async function (
                directory,
                root,
                ...args
            ) {
                global.loadCalls.push(directory);

                return originalLoad.call(
                    loader,
                    directory,
                    root,
                    ...args
                );
            };
        `,

        onReady: `
            assert.deepEqual(global.loadCalls, [
                "preload",
                "plugins",
                "apps"
            ]);

            console.log("[TEST] Standalone order verified.");

            process.emit("SIGTERM");
        `
    });

    assert.ok(
        result.stdout.includes(
            "[TEST] Standalone order verified."
        )
    );
});