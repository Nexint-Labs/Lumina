const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    runBootstrap
} = require("../helpers/bootstrap.cjs");

test("bootstrap starts successfully", async t => {
    const result = await runBootstrap(t, {}, {
        onReady: `
            assert.ok(instance.readline);
            assert.equal(instance.consoleOpen, true);
            assert.ok(Number.isFinite(instance.startLoad));

            setImmediate(() => {
                process.emit("SIGTERM");
            });
        `
    });

    assert.ok(result.stdout.includes("Starting..."));
    assert.ok(result.stdout.includes("Lumina is running."));
    assert.ok(result.stdout.includes("[TEST] Bootstrap ready."));
});

test("bootstrap creates required application directories", async t => {
    const result = await runBootstrap(t, {}, {
        onReady: `
            process.emit("SIGTERM");
        `
    });

    const dirs = [
        "plugins",
        "preload",
        "console",
        "databases",
        "apps",
        "functions",
        "test",
        "config"
    ];

    for (const dir of dirs) {
        assert.ok(
            fs.statSync(path.join(result.root, dir)).isDirectory(),
            dir + " was not created"
        );
    }
});

test("bootstrap loads environment variables", async t => {
    await runBootstrap(t, {
        ".env": "LUMINA_REGRESSION_ENV=hello-lumina\n"
    }, {
        onReady: `
            assert.equal(
                process.env.LUMINA_REGRESSION_ENV,
                "hello-lumina"
            );

            console.log("[TEST] Environment verified.");

            process.emit("SIGTERM");
        `
    }).then(result => {
        assert.ok(
            result.stdout.includes("[TEST] Environment verified.")
        );
    });
});

test("bootstrap tolerates missing environment files", async t => {
    const result = await runBootstrap(t, {}, {
        onReady: `
            process.emit("SIGTERM");
        `
    });

    assert.ok(
        result.stdout.includes("No .env file exists.")
    );
});

test("bootstrap respects disabled automatic update checking", async t => {
    const result = await runBootstrap(t, {}, {
        onReady: `
            process.emit("SIGTERM");
        `
    });

    assert.ok(
        result.stdout.includes(
            "Automatic update checking disabled."
        )
    );
});

test("bootstrap displays configured development message", async t => {
    const result = await runBootstrap(t, {}, {
        config: {
            devMode: true,
            devMsg: "LUMINA REGRESSION DEVELOPMENT MODE"
        },
        onReady: `
            process.emit("SIGTERM");
        `
    });

    assert.ok(
        result.stdout.includes(
            "LUMINA REGRESSION DEVELOPMENT MODE"
        )
    );
});

test("bootstrap executes application modules", async t => {
    const result = await runBootstrap(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {
                    require("node:fs").writeFileSync(
                        "executed.txt",
                        "executed"
                    );
                }
            };
        `
    }, {
        onReady: `
            process.emit("SIGTERM");
        `
    });

    assert.equal(
        fs.readFileSync(
            path.join(result.root, "executed.txt"),
            "utf8"
        ),
        "executed"
    );
});

test("bootstrap initializes preloads, plugins and apps in order", async t => {
    const files = {};

    for (const dir of ["preload", "plugins", "apps"]) {
        files[dir + "/sample.cjs"] = `
            module.exports = {
                async execute() {
                    require("node:fs").appendFileSync(
                        "startup-order.txt",
                        "${dir}\\n"
                    );
                }
            };
        `;
    }

    const result = await runBootstrap(t, files, {
        onReady: `
            process.emit("SIGTERM");
        `
    });

    const order = fs.readFileSync(
        path.join(result.root, "startup-order.txt"),
        "utf8"
    ).trim().split("\n");

    assert.deepEqual(order, [
        "preload",
        "plugins",
        "apps"
    ]);
});

test("bootstrap initializes framework logging before applications", async t => {
    const result = await runBootstrap(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {
                    const fs = require("node:fs");

                    if (!fs.existsSync("logs/bootstrap-test.txt")) {
                        throw new Error("Logger was not initialized");
                    }

                    fs.writeFileSync("logger-ready.txt", "ready");
                }
            };
        `
    }, {
        onReady: `
            process.emit("SIGTERM");
        `
    });

    assert.ok(
        fs.existsSync(
            path.join(result.root, "logger-ready.txt")
        )
    );
});

test("bootstrap executes cleanup after SIGTERM event", async t => {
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
            process.emit("SIGTERM");
        `
    });

    assert.equal(
        fs.readFileSync(
            path.join(result.root, "closed.txt"),
            "utf8"
        ),
        "closed"
    );
});

test("bootstrap executes cleanup after SIGINT event", async t => {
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
            process.emit("SIGINT");
        `
    });

    assert.ok(
        fs.existsSync(
            path.join(result.root, "closed.txt")
        )
    );
});

test("bootstrap terminates when application initialization fails", async t => {
    const result = await runBootstrap(t, {
        "apps/broken.cjs": `
            module.exports = {
                async execute() {
                    throw new Error("Simulated startup failure");
                }
            };
        `
    }, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes("Simulated startup failure")
    );

    assert.ok(
        !result.stdout.includes("Lumina is running.")
    );
});

test("index handles synchronous bootstrap failures", async t => {
    const result = await runBootstrap(t, {
        "config/core/log.js": `
            throw new Error("Simulated configuration failure");
        `
    }, {
        expectedExit: 1
    });

    assert.ok(result.stderr.includes("Loading failed."));
    assert.ok(result.stderr.includes("Code: 0x0000."));
    assert.ok(
        result.stderr.includes("Simulated configuration failure")
    );
});

test("bootstrap terminates on uncaught exceptions by default", async t => {
    const result = await runBootstrap(t, {}, {
        expectedExit: 1,
        onReady: `
            setImmediate(() => {
                throw new Error("Simulated uncaught exception");
            });
        `
    });

    assert.ok(
        result.stderr.includes("Simulated uncaught exception")
    );

    assert.ok(
        result.stderr.includes("An uncaught exception")
    );
});

test("bootstrap warns about uncaught exceptions under warn policy", async t => {
    const result = await runBootstrap(t, {}, {
        config: {
            errorPolicy: {
                uncaughtException: "warn",
                unhandledRejection: "warn",
                healthPolicy: "warn"
            }
        },
        onReady: `
            setImmediate(() => {
                throw new Error("Recoverable exception");
            });

            setTimeout(() => {
                console.log("[TEST] Survived exception.");
                process.emit("SIGTERM");
            }, 100);
        `
    });

    assert.ok(
        result.stderr.includes("Recoverable exception")
    );

    assert.ok(
        result.stdout.includes("[TEST] Survived exception.")
    );
});

test("bootstrap suppresses exceptions under continue policy", async t => {
    const result = await runBootstrap(t, {}, {
        config: {
            errorPolicy: {
                uncaughtException: "continue",
                unhandledRejection: "warn",
                healthPolicy: "warn"
            }
        },
        onReady: `
            setImmediate(() => {
                throw new Error("Suppressed exception");
            });

            setTimeout(() => {
                console.log("[TEST] Survived exception.");
                process.emit("SIGTERM");
            }, 100);
        `
    });

    assert.ok(
        !result.stderr.includes("Suppressed exception")
    );

    assert.ok(
        result.stdout.includes("[TEST] Survived exception.")
    );
});

test("bootstrap survives unhandled rejections by default", async t => {
    const result = await runBootstrap(t, {}, {
        onReady: `
            Promise.reject(
                new Error("Simulated unhandled rejection")
            );

            setTimeout(() => {
                console.log("[TEST] Survived rejection.");
                process.emit("SIGTERM");
            }, 100);
        `
    });

    assert.ok(
        result.stderr.includes("Simulated unhandled rejection")
    );

    assert.ok(
        result.stdout.includes("[TEST] Survived rejection.")
    );
});

test("bootstrap terminates on unhandled rejection under shutdown policy", async t => {
    const result = await runBootstrap(t, {}, {
        expectedExit: 1,
        config: {
            errorPolicy: {
                uncaughtException: "shutdown",
                unhandledRejection: "shutdown",
                healthPolicy: "warn"
            }
        },
        onReady: `
            Promise.reject(
                new Error("Fatal unhandled rejection")
            );
        `
    });

    assert.ok(
        result.stderr.includes("Fatal unhandled rejection")
    );

    assert.ok(
        result.stderr.includes("An uncaught rejection")
    );
});

test("bootstrap suppresses rejections under continue policy", async t => {
    const result = await runBootstrap(t, {}, {
        config: {
            errorPolicy: {
                uncaughtException: "shutdown",
                unhandledRejection: "continue",
                healthPolicy: "warn"
            }
        },
        onReady: `
            Promise.reject(
                new Error("Suppressed rejection")
            );

            setTimeout(() => {
                console.log("[TEST] Survived rejection.");
                process.emit("SIGTERM");
            }, 100);
        `
    });

    assert.ok(
        !result.stderr.includes("Suppressed rejection")
    );

    assert.ok(
        result.stdout.includes("[TEST] Survived rejection.")
    );
});