const { test } = require("node:test");
const {
    runSubprocess
} = require("../helpers/subprocess.cjs");

function runLoaderTest(t, files, code, config = {}) {
    return runSubprocess(t, {
        "config/core/log.js": `
            module.exports = {
                fileLogging: false
            };
        `,
        "config/core/core.js": `
            module.exports = ${JSON.stringify(config)};
        `,
        ...files
    }, `
        const {
            load,
            queryFiles,
            loadConsole,
            loadHelp,
            close,
            refresh,
            health
        } = core("load.js");

        const {
            clearDirectory
        } = core("clearCache.js");

        ${code}
    `);
}

test("queryFiles counts executable modules", t => {
    runLoaderTest(t, {
        "apps/a.cjs": `
            module.exports = {
                execute() {}
            };
        `,
        "apps/b.cjs": `
            module.exports = {};
        `
    }, `
        assert.equal(await queryFiles("apps"), 1);
    `);
});

test("queryFiles counts command modules", t => {
    runLoaderTest(t, {
        "console/a.cjs": `
            module.exports = {
                command() {}
            };
        `,
        "console/b.cjs": `
            module.exports = {
                help() {}
            };
        `
    }, `
        assert.equal(await queryFiles("console"), 1);
    `);
});

test("queryFiles does not execute application hooks", t => {
    runLoaderTest(t, {
        "apps/sample.cjs": `
            module.exports = {
                execute() {
                    global.executed = true;
                }
            };
        `
    }, `
        global.executed = false;

        assert.equal(await queryFiles("apps"), 1);
        assert.equal(global.executed, false);
    `);
});

test("loadConsole recognizes valid commands", t => {
    runLoaderTest(t, {
        "console/sample.cjs": `
            module.exports = {
                command(command) {
                    return command === "/test";
                }
            };
        `
    }, `
        assert.equal(
            await loadConsole("console", "/test"),
            true
        );
    `);
});

test("loadConsole ignores disabled commands", t => {
    runLoaderTest(t, {
        "console/sample.cjs": `
            module.exports = {
                disable: true,

                command() {
                    global.executed = true;
                    return true;
                }
            };
        `
    }, `
        global.executed = false;

        assert.equal(
            await loadConsole("console", "/test"),
            false
        );

        assert.equal(global.executed, false);
    `);
});

test("loadConsole stops after a command is handled", t => {
    runLoaderTest(t, {
        "console/a.cjs": `
            module.exports = {
                command() {
                    global.calls++;
                    return true;
                }
            };
        `,
        "console/b.cjs": `
            module.exports = {
                command() {
                    global.calls++;
                    return true;
                }
            };
        `
    }, `
        global.calls = 0;

        assert.equal(
            await loadConsole("console", "/test"),
            true
        );

        assert.equal(global.calls, 1);
    `);
});

test("loadConsole returns false for unknown commands", t => {
    runLoaderTest(t, {
        "console/sample.cjs": `
            module.exports = {
                command(command) {
                    return command === "/known";
                }
            };
        `
    }, `
        assert.equal(
            await loadConsole("console", "/unknown"),
            false
        );
    `);
});

test("loadHelp combines help from multiple modules", t => {
    runLoaderTest(t, {
        "console/a.cjs": `
            module.exports = {
                help() {
                    return ["Command A"];
                }
            };
        `,
        "console/b.cjs": `
            module.exports = {
                help() {
                    return ["Command B"];
                }
            };
        `
    }, `
        const result = await loadHelp("console");

        assert.deepEqual(
            result.sort(),
            ["Command A", "Command B"]
        );
    `);
});

test("loadHelp excludes disabled modules", t => {
    runLoaderTest(t, {
        "console/a.cjs": `
            module.exports = {
                disable: true,

                help() {
                    return ["Disabled"];
                }
            };
        `,
        "console/b.cjs": `
            module.exports = {
                help() {
                    return ["Enabled"];
                }
            };
        `
    }, `
        assert.deepEqual(
            await loadHelp("console"),
            ["Enabled"]
        );
    `);
});

test("load executes nested application modules exactly once", t => {
    runLoaderTest(t, {
        "apps/a.cjs": `
            module.exports = {
                execute() {
                    global.calls++;
                }
            };
        `,
        "apps/nested/b.cjs": `
            module.exports = {
                execute() {
                    global.calls++;
                }
            };
        `,
        "apps/nested/deeper/c.cjs": `
            module.exports = {
                execute() {
                    global.calls++;
                }
            };
        `
    }, `
        global.calls = 0;

        assert.equal(await load("apps"), 3);
        assert.equal(global.calls, 3);
    `);
});

test("load reports failed initialization under warn policy", t => {
    runLoaderTest(t, {
        "apps/a.cjs": `
            module.exports = {
                execute() {
                    throw new Error("TEST_INIT_FAILURE");
                }
            };
        `,
        "apps/b.cjs": `
            module.exports = {
                execute() {
                    global.executed = true;
                }
            };
        `
    }, `
        global.executed = false;

        const result = await load(
            "apps",
            process.cwd(),
            true
        );

        assert.deepEqual(result, {
            success: false,
            count: 1
        });

        assert.equal(global.executed, true);
    `, {
        errorPolicy: {
            uncaughtException: "warn"
        }
    });
});

test("load reports failed initialization under continue policy", t => {
    const result = runLoaderTest(t, {
        "apps/a.cjs": `
            module.exports = {
                execute() {
                    throw new Error("TEST_INIT_FAILURE");
                }
            };
        `,
        "apps/b.cjs": `
            module.exports = {
                execute() {
                    global.executed = true;
                }
            };
        `
    }, `
        global.executed = false;

        const result = await load(
            "apps",
            process.cwd(),
            true
        );

        assert.deepEqual(result, {
            success: false,
            count: 1
        });

        assert.equal(global.executed, true);
    `, {
        errorPolicy: {
            uncaughtException: "continue"
        }
    });

    assertNoInitializationError(result);
});

function assertNoInitializationError(result) {
    const assert = require("node:assert/strict");

    assert.equal(
        result.stderr.includes("TEST_INIT_FAILURE"),
        false
    );

    assert.equal(
        result.stdout.includes("TEST_INIT_FAILURE"),
        false
    );
}

test(
    "clearDirectory allows updated ESM modules to load",
    { todo: "Node ESM cache invalidation is not supported" },
    t => {
    runLoaderTest(t, {
        "apps/sample.mjs": `
            export function execute() {
                global.version = 1;
            }
        `
    }, `
        await load("apps");

        assert.equal(global.version, 1);

        fs.writeFileSync(
            path.join("apps", "sample.mjs"),
            "export function execute() { global.version = 2; }"
        );

        clearDirectory("apps");

        await load("apps");

        assert.equal(global.version, 2);
    `);
});