const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
    runSubprocess
} = require("../helpers/subprocess.cjs");

function runRestartTest(t, code, options = {}) {
    return runSubprocess(t, {
        "config/core/core.js": `
            module.exports = {
                restart: "lumina-test-restart"
            };
        `
    }, `
        const { EventEmitter } = require("node:events");
        const childProcess = require("child_process");

        const calls = [];

        let cleanupSuccess = true;
        let operationSuccess = true;
        let spawnFailure = false;
        let childFailure = false;
        let shellFailure = false;

        const powerCycle = core("powerCycle.js");

        powerCycle.gracefulShutdown = async function (
            cause,
            exit
        ) {
            calls.push(["shutdown", cause, exit]);

            if (exit) {
                console.log("[TEST] Shutdown requested");

                if (cleanupSuccess) {
                    process.exit(0);
                }

                process.exit(1);
            }

            return cleanupSuccess;
        };

        powerCycle.reload = async function (cause) {
            calls.push(["reload", cause]);
            return operationSuccess;
        };

        powerCycle.refreshCycle = async function (cause) {
            calls.push(["refresh", cause]);
            return operationSuccess;
        };

        powerCycle.healthCheck = async function (
            cause,
            quiet
        ) {
            calls.push(["health", cause, quiet]);
            return operationSuccess;
        };

        let child;

        childProcess.spawn = function (command, options) {
            calls.push(["spawn", command, options]);

            if (spawnFailure) {
                throw new Error("Synchronous spawn failure");
            }

            child = new EventEmitter();

            child.unref = function () {
                calls.push(["unref"]);
            };

            return child;
        };

        const delayPath = require.resolve(
            path.join(
                frameworkDir,
                "functions/core/delay.js"
            )
        );

        require(delayPath);

        require.cache[delayPath].exports = async function (
            duration
        ) {
            calls.push(["delay", duration]);

            console.log(
                "[TEST] Calls:",
                JSON.stringify(calls)
            );

            if (childFailure) {
                child.emit(
                    "error",
                    new Error("Simulated spawn failure")
                );
            }

            if (shellFailure) {
                child.emit("exit", 1, null);
                child.emit("close", 1, null);
            }
        };

        const restart = require(
            path.join(
                frameworkDir,
                "console/Restart.js"
            )
        );

        ${code}
    `, options);
}

function getCalls(result) {
    const line = result.stdout.split("\n").find(line => {
        return line.startsWith("[TEST] Calls:");
    });

    assert.ok(line, "Missing restart operation trace");

    return JSON.parse(
        line.slice("[TEST] Calls:".length).trim()
    );
}

test("Restart rejects unknown commands", t => {
    runRestartTest(t, `
        assert.equal(
            await restart.command("/unknown"),
            false
        );

        assert.deepEqual(calls, []);
    `);
});

test("Restart dispatches reload commands", t => {
    runRestartTest(t, `
        assert.equal(
            await restart.command("/reload"),
            true
        );

        assert.deepEqual(calls, [
            ["reload", "Console // Reload"]
        ]);
    `);
});

test("Restart dispatches refresh commands", t => {
    runRestartTest(t, `
        assert.equal(
            await restart.command("/refresh"),
            true
        );

        assert.deepEqual(calls, [
            ["refresh", "Console // Refresh"]
        ]);
    `);
});

test("Restart dispatches health commands", t => {
    runRestartTest(t, `
        assert.equal(
            await restart.command("/health"),
            true
        );

        assert.deepEqual(calls, [
            ["health", "Console // Health", false]
        ]);
    `);
});

test("Restart recognizes uppercase commands", t => {
    runRestartTest(t, `
        assert.equal(
            await restart.command("/RELOAD"),
            true
        );

        assert.deepEqual(calls, [
            ["reload", "Console // Reload"]
        ]);
    `);
});

test("Restart recognizes commands with arguments", t => {
    runRestartTest(t, `
        assert.equal(
            await restart.command("/refresh example"),
            true
        );

        assert.deepEqual(calls, [
            ["refresh", "Console // Refresh"]
        ]);
    `);
});

test("Restart recognizes unsuccessful power operations", t => {
    runRestartTest(t, `
        operationSuccess = false;

        for (const command of [
            "/reload",
            "/refresh",
            "/health"
        ]) {
            assert.equal(
                await restart.command(command),
                true
            );
        }

        assert.equal(calls.length, 3);
    `);
});

for (const command of [
    "/stop",
    "/end",
    "/shutdown"
]) {
    test("Restart supports shutdown alias " + command, t => {
        const result = runRestartTest(t, `
            await restart.command(
                ${JSON.stringify(command)}
            );

            process.exit(99);
        `, {
            expectedExit: 0,
            requireCompletion: false
        });

        assert.ok(
            result.stdout.includes(
                "[TEST] Shutdown requested"
            )
        );
    });
}

for (const command of [
    "/restart",
    "/rs"
]) {
    test("Restart supports restart alias " + command, t => {
        const result = runRestartTest(t, `
            await restart.command(
                ${JSON.stringify(command)}
            );

            process.exit(99);
        `, {
            expectedExit: 0,
            requireCompletion: false
        });

        assert.deepEqual(getCalls(result), [
            [
                "shutdown",
                "Console // Restart",
                false
            ],
            [
                "spawn",
                "lumina-test-restart",
                {
                    detached: true,
                    shell: true,
                    stdio: "ignore"
                }
            ],
            ["unref"],
            ["delay", 1000]
        ]);
    });
}

test("Restart exits unsuccessfully after failed cleanup", t => {
    const result = runRestartTest(t, `
        cleanupSuccess = false;

        await restart.command("/restart");

        process.exit(99);
    `, {
        expectedExit: 1
    });

    const calls = getCalls(result);

    assert.deepEqual(calls[0], [
        "shutdown",
        "Console // Restart",
        false
    ]);

    assert.equal(calls[1][0], "spawn");
});

test("Restart handles asynchronous spawn failures", t => {
    const result = runRestartTest(t, `
        childFailure = true;

        await restart.command("/restart");

        process.exit(99);
    `, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes(
            "Failed to launch restart command:"
        )
    );

    assert.ok(
        result.stderr.includes(
            "Simulated spawn failure"
        )
    );
});

test("Restart handles synchronous spawn failures", t => {
    runRestartTest(t, `
        spawnFailure = true;

        await restart.command("/restart");

        process.exit(99);
    `, {
        expectedExit: 1
    });
});

test("Restart detects unsuccessful shell execution", t => {
    runRestartTest(t, `
        shellFailure = true;

        await restart.command("/restart");

        process.exit(99);
    `, {
        expectedExit: 1
    });
});