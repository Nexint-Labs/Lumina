const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    runBootstrap
} = require("../helpers/bootstrap.cjs");

test("console dispatches application commands", async t => {
    const result = await runBootstrap(t, {
        "console/sample.cjs": `
            module.exports = {
                async command(command) {
                    if (command !== "/custom") {
                        return false;
                    }

                    require("node:fs").writeFileSync(
                        "command.txt",
                        command
                    );

                    setImmediate(() => {
                        process.emit("SIGTERM");
                    });

                    return true;
                }
            };
        `
    }, {
        commands: ["/custom"]
    });

    assert.equal(
        fs.readFileSync(
            path.join(result.root, "command.txt"),
            "utf8"
        ),
        "/custom"
    );
});

test("console prioritizes application commands over framework commands", async t => {
    const result = await runBootstrap(t, {
        "console/override.cjs": `
            module.exports = {
                async command(command) {
                    if (command !== "/help") {
                        return false;
                    }

                    console.log("[TEST] Application override.");

                    setImmediate(() => {
                        process.emit("SIGTERM");
                    });

                    return true;
                }
            };
        `
    }, {
        commands: ["/help"]
    });

    assert.ok(
        result.stdout.includes("[TEST] Application override.")
    );

    assert.ok(
        !result.stdout.includes("Help menu:")
    );
});

const stopAfterOutput = function (message) {
    return `
        const previousLog = console.log;

        let shutdownRequested = false;

        console.log = function (...args) {
            previousLog.apply(console, args);

            if (
                !shutdownRequested &&
                args.join(" ").includes(${JSON.stringify(message)})
            ) {
                shutdownRequested = true;

                setImmediate(() => {
                    process.emit("SIGTERM");
                });
            }
        };
    `;
}

test("console handles unknown commands", async t => {
    const result = await runBootstrap(t, {}, {
        commands: ["/nonexistent-command"],

        onReady: stopAfterOutput(
            "This command is not valid."
        )
    });

    assert.ok(
        result.stdout.includes("This command is not valid.")
    );

    assert.ok(
        result.stdout.includes("Tip: Run /help")
    );
});

test("console handles empty input", async t => {
    const result = await runBootstrap(t, {}, {
        commands: [""],

        onReady: stopAfterOutput(
            "This command is not valid."
        )
    });

    assert.ok(
        result.stdout.includes("This command is not valid.")
    );
});

test("console help includes application documentation", async t => {
    const result = await runBootstrap(t, {
        "console/sample.cjs": `
            module.exports = {
                help() {
                    return [
                        "/custom - TEST_CUSTOM_HELP"
                    ];
                }
            };
        `
    }, {
        commands: ["/help"],

        onReady: stopAfterOutput(
            "TEST_CUSTOM_HELP"
        )
    });

    assert.ok(
        result.stdout.includes("Help menu:")
    );

    assert.ok(
        result.stdout.includes(
            "/custom - TEST_CUSTOM_HELP"
        )
    );
});

test("console health executes application health hooks", async t => {
    const result = await runBootstrap(t, {
        "apps/sample.cjs": `
            module.exports = {
                async execute() {},

                async health() {
                    require("node:fs").writeFileSync(
                        "health.txt",
                        "healthy"
                    );

                    setImmediate(() => {
                        process.emit("SIGTERM");
                    });

                    return true;
                }
            };
        `
    }, {
        commands: ["/health"]
    });

    assert.equal(
        fs.readFileSync(
            path.join(result.root, "health.txt"),
            "utf8"
        ),
        "healthy"
    );
});

test("console stop executes application cleanup", async t => {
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
        commands: ["/stop"]
    });

    assert.equal(
        fs.readFileSync(
            path.join(result.root, "closed.txt"),
            "utf8"
        ),
        "closed"
    );

    assert.ok(
        result.stdout.includes("Console // Shutdown")
    );
});

test("console performance displays process metrics", async t => {
    const result = await runBootstrap(t, {}, {
        commands: ["/perf"],

        onReady: stopAfterOutput(
            "Event Loop:"
        )
    });

    assert.ok(
        result.stdout.includes("Perf Metrics")
    );

    assert.ok(
        result.stdout.includes("CPU Usage:")
    );

    assert.ok(
        result.stdout.includes("Heap Usage:")
    );

    assert.ok(
        result.stdout.includes("Event Loop:")
    );

    assert.ok(
        !result.stdout.includes("NaN%")
    );
});

test("console handles unexpected readline closure", async t => {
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
        expectedExit: 1,

        onReady: `
            instance.readline.close();
        `
    });

    assert.ok(
        result.stderr.includes(
            "The console input is unstable."
        )
    );

    assert.ok(
        result.stderr.includes("0x0001")
    );

    assert.ok(
        fs.existsSync(
            path.join(result.root, "closed.txt")
        )
    );
});

test("console restart cleans up and launches replacement process", async t => {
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
        config: {
            restart: "TEST_RESTART_COMMAND"
        },

        setup: `
            const childProcess = require(
                "node:child_process"
            );

            const { EventEmitter } = require(
                "node:events"
            );

            childProcess.spawn = function (
                command,
                options
            ) {
                assert.equal(
                    command,
                    "TEST_RESTART_COMMAND"
                );

                assert.equal(options.detached, true);
                assert.equal(options.shell, true);
                assert.equal(options.stdio, "ignore");

                assert.ok(
                    fs.existsSync("closed.txt")
                );

                fs.writeFileSync(
                    "restart.txt",
                    command
                );

                const child = new EventEmitter();

                child.unref = function () {
                    fs.writeFileSync(
                        "unref.txt",
                        "unreferenced"
                    );
                };

                return child;
            };
        `,

        commands: ["/restart"]
    });

    assert.equal(
        fs.readFileSync(
            path.join(result.root, "restart.txt"),
            "utf8"
        ),
        "TEST_RESTART_COMMAND"
    );

    assert.ok(
        fs.existsSync(
            path.join(result.root, "unref.txt")
        )
    );
});

for (const signal of ["SIGINT", "SIGTERM"]) {
    test(
        "console permits graceful " + signal +
        " shutdown during pending input",
        async t => {
            const result = await runBootstrap(t, {
                "apps/sample.cjs": `
                    module.exports = {
                        async execute() {},

                        async close() {
                            require("node:fs").appendFileSync(
                                "cleanup.txt",
                                "closed\\n"
                            );
                        }
                    };
                `
            }, {
                expectedExit: 0,

                onReady: `
                    assert.ok(!instance.readline.closed);

                    assert.ok(
                        instance.readline.listenerCount(
                            "close"
                        ) > 0
                    );

                    process.emit(
                        ${JSON.stringify(signal)}
                    );
                `
            });

            assert.ok(
                !result.stderr.includes(
                    "The console input is unstable."
                ),
                result.stderr
            );

            assert.ok(
                !result.stderr.includes("[FATAL]"),
                result.stderr
            );

            assert.ok(
                !result.stdout.includes(
                    "Forced Shutdown triggered by:"
                ),
                result.stdout
            );

            assert.ok(
                result.stdout.includes(
                    "All components closed successfully."
                )
            );

            assert.equal(
                fs.readFileSync(
                    path.join(
                        result.root,
                        "cleanup.txt"
                    ),
                    "utf8"
                ),
                "closed\n"
            );
        }
    );
}

test(
    "console handles Windows Ctrl-C during pending input",
    {
        skip: process.platform !== "win32"
    },
    async t => {
        const result = await runBootstrap(t, {
            "apps/sample.cjs": `
                module.exports = {
                    async execute() {},

                    async close() {
                        require("node:fs").appendFileSync(
                            "cleanup.txt",
                            "closed\\n"
                        );
                    }
                };
            `
        }, {
            expectedExit: 0,

            onReady: `
                assert.ok(!instance.readline.closed);

                instance.readline.emit("SIGINT");
            `
        });

        assert.ok(
            result.stdout.includes(
                "Shutdown triggered by: Ctrl-C"
            )
        );

        assert.ok(
            !result.stderr.includes("[FATAL]"),
            result.stderr
        );

        assert.ok(
            !result.stdout.includes(
                "Forced Shutdown triggered by:"
            ),
            result.stdout
        );

        assert.equal(
            fs.readFileSync(
                path.join(
                    result.root,
                    "cleanup.txt"
                ),
                "utf8"
            ),
            "closed\n"
        );
    }
);