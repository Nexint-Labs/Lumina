const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    runSubprocess
} = require("../helpers/subprocess.cjs");

const shortenWatchdog = function () {
    return `
        const originalTimeout = global.setTimeout;

        global.setTimeout = function (
            callback,
            duration,
            ...args
        ) {
            if (duration === 5000) {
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

test("forceShutdown terminates with exit code one", t => {
    const result = runSubprocess(t, {}, `
        const { forceShutdown } = core("fatalShutdown.mjs");

        await forceShutdown("Regression test");

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(result.stdout.includes("Forced Shutdown triggered by:"));
});

test("forceShutdown executes cached cleanup hooks", t => {
    const result = runSubprocess(t, {
        "apps/sample.cjs": `
            module.exports = {
                async close() {
                    require("node:fs").writeFileSync(
                        "closed.txt",
                        "closed"
                    );
                }
            };
        `
    }, `
        require(path.resolve("apps/sample.cjs"));

        const { forceShutdown } = core("fatalShutdown.mjs");

        await forceShutdown("Cleanup test");

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.equal(
        fs.readFileSync(
            path.join(result.root, "closed.txt"),
            "utf8"
        ),
        "closed"
    );
});

test("forceShutdown does not initialize uncached applications", t => {
    const result = runSubprocess(t, {
        "apps/uncached.cjs": `
            require("node:fs").writeFileSync(
                "unexpected-load.txt",
                "loaded"
            );

            module.exports = {
                async close() {}
            };
        `
    }, `
        const { forceShutdown } = core("fatalShutdown.mjs");

        await forceShutdown("Cache test");

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.equal(
        fs.existsSync(
            path.join(result.root, "unexpected-load.txt")
        ),
        false
    );
});

test("forceShutdown closes components in order", t => {
    const files = {};

    for (const dir of ["apps", "plugins", "preload"]) {
        files[dir + "/sample.cjs"] = `
            module.exports = {
                async close() {
                    require("node:fs").appendFileSync(
                        "order.txt",
                        "${dir}\\n"
                    );
                }
            };
        `;
    }

    const result = runSubprocess(t, files, `
        require(path.resolve("apps/sample.cjs"));
        require(path.resolve("plugins/sample.cjs"));
        require(path.resolve("preload/sample.cjs"));

        const { forceShutdown } = core("fatalShutdown.mjs");

        await forceShutdown("Order test");

        process.exit(99);
    `, {
        expectedExit: 1
    });

    const order = fs.readFileSync(
        path.join(result.root, "order.txt"),
        "utf8"
    ).trim().split("\n");

    assert.deepEqual(order, [
        "apps",
        "plugins",
        "preload"
    ]);
});

test("forceShutdown continues after failed cleanup", t => {
    const result = runSubprocess(t, {
        "apps/broken.cjs": `
            module.exports = {
                async close() {
                    throw new Error("Cleanup failure");
                }
            };
        `,
        "plugins/sample.cjs": `
            module.exports = {
                async close() {
                    require("node:fs").writeFileSync(
                        "plugin-closed.txt",
                        "closed"
                    );
                }
            };
        `
    }, `
        require(path.resolve("apps/broken.cjs"));
        require(path.resolve("plugins/sample.cjs"));

        const { forceShutdown } = core("fatalShutdown.mjs");

        await forceShutdown("Failure test");

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(result.stderr.includes("Cleanup failure"));

    assert.ok(
        result.stderr.includes(
            "One or more components failed to close."
        )
    );

    assert.ok(
        fs.existsSync(
            path.join(result.root, "plugin-closed.txt")
        )
    );
});

test("forceShutdown tolerates missing application directories", t => {
    runSubprocess(t, {}, `
        for (const dir of ["apps", "plugins", "preload"]) {
            fs.rmSync(dir, {
                recursive: true,
                force: true
            });
        }

        const { forceShutdown } = core("fatalShutdown.mjs");

        await forceShutdown("Missing directory test");

        process.exit(99);
    `, {
        expectedExit: 1
    });
});

test("forceShutdown ignores repeated shutdown requests", t => {
    const result = runSubprocess(t, {
        "apps/sample.cjs": `
            module.exports = {
                async close() {
                    require("node:fs").appendFileSync(
                        "cleanup.txt",
                        "closed\\n"
                    );

                    await new Promise(resolve => {
                        setTimeout(resolve, 100);
                    });
                }
            };
        `
    }, `
        require(path.resolve("apps/sample.cjs"));

        const { forceShutdown } = core("fatalShutdown.mjs");

        const first = forceShutdown("First request");

        await forceShutdown("Second request");

        await first;

        process.exit(99);
    `, {
        expectedExit: 1
    });

    const content = fs.readFileSync(
        path.join(result.root, "cleanup.txt"),
        "utf8"
    );

    assert.equal(content, "closed\n");
});

test("forceShutdown watchdog terminates hanging cleanup", t => {
    const result = runSubprocess(t, {
        "apps/hanging.cjs": `
            module.exports = {
                async close() {
                    return new Promise(() => {});
                }
            };
        `
    }, `

    ${shortenWatchdog()}

        require(path.resolve("apps/hanging.cjs"));

        const { forceShutdown } = core("fatalShutdown.mjs");

        await forceShutdown("Watchdog test");

        process.exit(99);
    `, {
        expectedExit: 1,
        timeout: 12000
    });

    assert.ok(
        result.stderr.includes(
            "Forced shutdown exceeded its timeout."
        )
    );
});

test("forceShutdown watchdog survives emergency logger failure", t => {
    runSubprocess(t, {
        "apps/hanging.cjs": `
            module.exports = {
                async close() {
                    return new Promise(() => {});
                }
            };
        `
    }, `

    ${shortenWatchdog()}
    
        require(path.resolve("apps/hanging.cjs"));

        const {
            forceShutdown,
            log
        } = core("fatalShutdown.mjs");

        log.error = function () {
            throw new Error("Emergency logger failure");
        };

        await forceShutdown("Logger failure test");

        process.exit(99);
    `, {
        expectedExit: 2,
        timeout: 12000
    });
});

test("log.fatal triggers emergency shutdown when requested", t => {
    const result = runSubprocess(t, {
        "apps/sample.cjs": `
            module.exports = {
                async close() {
                    require("node:fs").writeFileSync(
                        "fatal-cleanup.txt",
                        "closed"
                    );
                }
            };
        `
    }, `
        require(path.resolve("apps/sample.cjs"));

        const { log } = core("log.mjs");

        await log.fatal(
            "Fatal integration test",
            new Error("Simulated fatal error"),
            0x0005,
            true
        );

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(result.stderr.includes("Code: 0x0005"));

    assert.ok(
        fs.existsSync(
            path.join(result.root, "fatal-cleanup.txt")
        )
    );
});