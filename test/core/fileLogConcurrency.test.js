const { test } = require("node:test");
const {
    runSubprocess
} = require("../helpers/subprocess.cjs");

function runLoggerTest(t, code) {
    return runSubprocess(t, {
        "config/core/log.js": `
            module.exports = {
                fileLogging: true,
                logDir: "logs"
            };
        `
    }, `
        const logger = preload("core/fileLog.js");

        ${code}
    `);
}

test("fileLog concurrent initialization waits for readiness", t => {
    runLoggerTest(t, `
        const first = logger.execute();
        const second = logger.execute();

        await second;

        const healthy = await logger.health();

        await first;
        await logger.close();

        assert.equal(healthy, true);
    `);
});

test("fileLog concurrent initialization writes one header", t => {
    runLoggerTest(t, `
        await Promise.all([
            logger.execute(),
            logger.execute(),
            logger.execute()
        ]);

        logger.writeLogFile("Concurrent initialization");

        await logger.close();

        const content = fs.readFileSync(
            path.join("logs", "regression.txt"),
            "utf8"
        );

        const headers = content.match(
            /These logs are for debug purposes/g
        ) || [];

        assert.equal(headers.length, 1);

        assert.ok(
            content.includes("Concurrent initialization")
        );
    `);
});

test("fileLog concurrent closure waits for pending writes", t => {
    runLoggerTest(t, `
        await logger.execute();

        const message = "x".repeat(1024 * 1024);

        logger.writeLogFile(message);
        logger.writeLogFile("FINAL_MESSAGE");

        const first = logger.close();
        const second = logger.close();

        await second;

        const content = fs.readFileSync(
            path.join("logs", "regression.txt"),
            "utf8"
        );

        await first;

        assert.ok(content.includes("FINAL_MESSAGE"));
    `);
});

test("fileLog supports reopening during closure", t => {
    runLoggerTest(t, `
        await logger.execute();

        logger.writeLogFile("Before closure");

        const closing = logger.close();
        const opening = logger.execute();

        await Promise.all([
            closing,
            opening
        ]);

        const healthy = await logger.health();

        logger.writeLogFile("After reopening");

        await logger.close();

        const content = fs.readFileSync(
            path.join("logs", "regression.txt"),
            "utf8"
        );

        assert.equal(healthy, true);

        assert.ok(content.includes("Before closure"));
        assert.ok(content.includes("After reopening"));
    `);
});

test("fileLog supports repeated concurrent lifecycle operations", t => {
    runLoggerTest(t, `
        for (let i = 0; i < 5; i++) {
            await Promise.all([
                logger.execute(),
                logger.execute()
            ]);

            assert.equal(
                await logger.health(),
                true
            );

            logger.writeLogFile("Cycle " + i);

            await Promise.all([
                logger.close(),
                logger.close()
            ]);

            assert.equal(
                await logger.health(),
                false
            );
        }

        const content = fs.readFileSync(
            path.join("logs", "regression.txt"),
            "utf8"
        );

        for (let i = 0; i < 5; i++) {
            assert.ok(
                content.includes("Cycle " + i)
            );
        }
    `);
});