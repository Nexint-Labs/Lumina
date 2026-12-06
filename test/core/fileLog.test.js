const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    runSubprocess
} = require("../helpers/subprocess.cjs");

test("fileLog reports unhealthy before initialization", t => {
    runSubprocess(t, {}, `
        const logger = preload("core/fileLog.js");

        assert.equal(await logger.health(), false);
    `);
});

test("fileLog becomes healthy after initialization", t => {
    runSubprocess(t, {}, `
        const logger = preload("core/fileLog.js");

        await logger.execute();

        assert.equal(await logger.health(), true);

        await logger.close();
    `);
});

test("fileLog writes messages to disk", t => {
    const result = runSubprocess(t, {}, `
        const logger = preload("core/fileLog.js");

        await logger.execute();

        logger.writeLogFile("Lumina regression test");
        logger.writeLogFile("Second message");

        await logger.close();
    `);

    const content = fs.readFileSync(
        path.join(result.root, "logs/regression.txt"),
        "utf8"
    );

    assert.ok(content.includes("Lumina regression test"));
    assert.ok(content.includes("Second message"));
});

test("fileLog reports unhealthy after closing", t => {
    runSubprocess(t, {}, `
        const logger = preload("core/fileLog.js");

        await logger.execute();

        assert.equal(await logger.health(), true);

        await logger.close();

        assert.equal(await logger.health(), false);
    `);
});

test("fileLog supports repeated close operations", t => {
    runSubprocess(t, {}, `
        const logger = preload("core/fileLog.js");

        await logger.execute();

        await logger.close();
        await logger.close();

        assert.equal(await logger.health(), false);
    `);
});

test("fileLog supports closing before initialization", t => {
    runSubprocess(t, {}, `
        const logger = preload("core/fileLog.js");

        await logger.close();

        assert.equal(await logger.health(), false);
    `);
});

test("fileLog supports reopening after closure", t => {
    const result = runSubprocess(t, {}, `
        const logger = preload("core/fileLog.js");

        await logger.execute();
        logger.writeLogFile("Before closure");

        await logger.close();

        await logger.execute();

        assert.equal(await logger.health(), true);

        logger.writeLogFile("After reopening");

        await logger.close();
    `);

    const content = fs.readFileSync(
        path.join(result.root, "logs/regression.txt"),
        "utf8"
    );

    assert.ok(content.includes("Before closure"));
    assert.ok(content.includes("After reopening"));
});

test("fileLog ignores writes before initialization", t => {
    const result = runSubprocess(t, {}, `
        const logger = preload("core/fileLog.js");

        logger.writeLogFile("Ignored message");
    `);

    assert.equal(
        fs.existsSync(path.join(result.root, "logs")),
        false
    );
});

test("fileLog ignores writes after closure", t => {
    const result = runSubprocess(t, {}, `
        const logger = preload("core/fileLog.js");

        await logger.execute();

        logger.writeLogFile("Accepted message");

        await logger.close();

        logger.writeLogFile("Ignored message");
    `);

    const content = fs.readFileSync(
        path.join(result.root, "logs/regression.txt"),
        "utf8"
    );

    assert.ok(content.includes("Accepted message"));
    assert.ok(!content.includes("Ignored message"));
});

test("fileLog does not initialize twice", t => {
    const result = runSubprocess(t, {}, `
        const logger = preload("core/fileLog.js");

        await logger.execute();
        await logger.execute();

        assert.equal(await logger.health(), true);

        await logger.close();
    `);

    const content = fs.readFileSync(
        path.join(result.root, "logs/regression.txt"),
        "utf8"
    );

    const headers = content.match(
        /These logs are for debug purposes/g
    );

    assert.ok(headers);
    assert.equal(headers.length, 1);
});

test("fileLog remains healthy when disabled", t => {
    const result = runSubprocess(t, {
        "config/core/log.js": `
            module.exports = {
                fileLogging: false
            };
        `
    }, `
        const logger = preload("core/fileLog.js");

        await logger.execute();

        assert.equal(await logger.health(), true);

        logger.writeLogFile("Ignored message");

        await logger.close();

        assert.equal(await logger.health(), true);
    `);

    assert.equal(
        fs.existsSync(path.join(result.root, "logs")),
        false
    );
});

test("fileLog rejects an invalid logging directory", t => {
    runSubprocess(t, {
        "logs": "This is a file, not a directory."
    }, `
        const logger = preload("core/fileLog.js");

        await assert.rejects(async () => {
            await logger.execute();
        });

        assert.equal(await logger.health(), false);
    `);
});

test("fileLog rejects failure to open the output file", t => {
    runSubprocess(t, {}, `
        const { EventEmitter } = require("node:events");
        const logger = preload("core/fileLog.js");

        fs.createWriteStream = function () {
            const stream = new EventEmitter();

            process.nextTick(() => {
                stream.emit(
                    "error",
                    new Error("Simulated open failure")
                );
            });

            return stream;
        };

        await assert.rejects(async () => {
            await logger.execute();
        }, /Simulated open failure/);

        assert.equal(await logger.health(), false);
    `);
});

test("fileLog triggers emergency shutdown on stream failure", t => {
    const result = runSubprocess(t, {}, `
        const logger = preload("core/fileLog.js");
        const originalCreateWriteStream = fs.createWriteStream;

        let stream;

        fs.createWriteStream = function (...args) {
            stream = originalCreateWriteStream(...args);

            return stream;
        };

        await logger.execute();

        assert.equal(await logger.health(), true);

        stream.destroy(
            new Error("Simulated runtime stream failure")
        );

        // Keep the process alive if emergency shutdown fails.
        setTimeout(() => {
            process.exit(99);
        }, 7000);
    `, {
        expectedExit: 1
    });

    assert.ok(
        result.stderr.includes("File logging failed:")
    );

    assert.ok(
        result.stderr.includes("Simulated runtime stream failure")
    );

    assert.ok(
        result.stdout.includes("Forced Shutdown triggered by:")
    );
});