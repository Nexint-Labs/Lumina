const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    runSubprocess
} = require("../helpers/subprocess.cjs");

test("log counters start at zero", t => {
    runSubprocess(t, {}, `
        const logger = core("log.mjs");

        assert.equal(logger.getInfo(), 0);
        assert.equal(logger.getSuccess(), 0);
        assert.equal(logger.getWarn(), 0);
        assert.equal(logger.getError(), 0);
        assert.equal(logger.getEvent(), 0);
        assert.equal(logger.getFatal(), 0);
    `);
});

test("log increments the correct event counters", t => {
    runSubprocess(t, {}, `
        const logger = core("log.mjs");
        const { log } = logger;

        log.info("Information");
        log.info("More information");
        log.success("Success");
        log.warn("Warning");
        log.error("Error");
        log.event("Event");

        await log.fatal("Non-terminating fatal error");

        assert.equal(logger.getInfo(), 2);
        assert.equal(logger.getSuccess(), 1);
        assert.equal(logger.getWarn(), 1);
        assert.equal(logger.getError(), 1);
        assert.equal(logger.getEvent(), 1);
        assert.equal(logger.getFatal(), 1);
    `);
});

test("log.fatal formats hexadecimal error codes", t => {
    const result = runSubprocess(t, {}, `
        const { log } = core("log.mjs");

        await log.fatal(
            "Regression test",
            null,
            0x000A,
            false
        );
    `);

    assert.ok(result.stderr.includes("Code: 0x000A"));
});

test("log.fatal does not terminate when shutdown is false", t => {
    const result = runSubprocess(t, {}, `
        const { log } = core("log.mjs");

        await log.fatal("Non-terminating", null, 0x0001, false);

        console.log("Execution continued");
    `);

    assert.ok(result.stdout.includes("Execution continued"));
});

test("log.fatal includes event statistics", t => {
    const result = runSubprocess(t, {}, `
        const { log } = core("log.mjs");

        log.info("One");
        log.info("Two");
        log.warn("Warning");

        await log.fatal("Statistics test");
    `);

    assert.ok(result.stderr.includes("Info Events: 2"));
    assert.ok(result.stderr.includes("Warn Events: 1"));
    assert.ok(result.stderr.includes("Fatal Events: 1"));
});

test("log.error includes the supplied error", t => {
    const result = runSubprocess(t, {}, `
        const { log } = core("log.mjs");

        log.error(
            "Test failure",
            new Error("Original exception")
        );
    `);

    assert.ok(result.stderr.includes("Test failure"));
    assert.ok(result.stderr.includes("Original exception"));
});

test("log writes supported events to the file logger", t => {
    const result = runSubprocess(t, {}, `
        const { log } = core("log.mjs");
        const fileLogger = preload("core/fileLog.js");

        await fileLogger.execute();

        log.info("Info message");
        log.success("Success message");
        log.event("Event message");
        log.warn("Warning message");
        log.error("Error message", new Error("Stack trace test"));

        await log.fatal("Fatal message");

        await fileLogger.close();
    `);

    const content = fs.readFileSync(
        path.join(result.root, "logs/regression.txt"),
        "utf8"
    );

    assert.ok(content.includes("Success message"));
    assert.ok(content.includes("Event message"));
    assert.ok(content.includes("Warning message"));
    assert.ok(content.includes("Error message"));
    assert.ok(content.includes("Stack trace test"));
    assert.ok(content.includes("Fatal message"));

    // Info messages currently do not write to disk.
    assert.ok(!content.includes("Info message"));
});

test("setReadline does not duplicate close listeners", t => {
    runSubprocess(t, {}, `
        const { EventEmitter } = require("node:events");
        const { setReadline } = core("log.mjs");

        const instance = new EventEmitter();

        setReadline(instance);
        setReadline(instance);
        setReadline(instance);

        assert.equal(instance.listenerCount("close"), 1);

        setReadline(null);

        assert.equal(instance.listenerCount("close"), 0);
    `);
});

test("setReadline removes listeners from previous interfaces", t => {
    runSubprocess(t, {}, `
        const { EventEmitter } = require("node:events");
        const { setReadline } = core("log.mjs");

        const first = new EventEmitter();
        const second = new EventEmitter();

        setReadline(first);

        assert.equal(first.listenerCount("close"), 1);

        setReadline(second);

        assert.equal(first.listenerCount("close"), 0);
        assert.equal(second.listenerCount("close"), 1);

        setReadline(null);
    `);
});

test("setReadline ignores closed interfaces", t => {
    runSubprocess(t, {}, `
        const { EventEmitter } = require("node:events");
        const { setReadline } = core("log.mjs");

        const instance = new EventEmitter();

        instance.closed = true;

        setReadline(instance);

        assert.equal(instance.listenerCount("close"), 0);
    `);
});

test("setReadline handles interface closure", t => {
    runSubprocess(t, {}, `
        const { EventEmitter } = require("node:events");
        const { setReadline } = core("log.mjs");

        const instance = new EventEmitter();

        setReadline(instance);

        instance.emit("close");

        assert.equal(instance.listenerCount("close"), 0);

        // Registration should work again after cleanup.
        setReadline(instance);

        assert.equal(instance.listenerCount("close"), 1);

        setReadline(null);
    `);
});

test("print restores readline prompt and cursor", t => {
    runSubprocess(t, {}, `
        const { EventEmitter } = require("node:events");
        const { setReadline, print } = core("log.mjs");

        const instance = new EventEmitter();

        instance.line = "unfinished command";
        instance.cursor = 5;
        instance.currentPrompt = "Lumina> ";
        instance.promptCount = 0;

        instance.getPrompt = function () {
            return this.currentPrompt;
        };

        instance.setPrompt = function (value) {
            this.currentPrompt = value;
        };

        instance.prompt = function () {
            this.promptCount++;
        };

        Object.defineProperty(process.stdout, "isTTY", {
            value: true,
            configurable: true
        });

        setReadline(instance);

        print("Asynchronous message");

        assert.equal(instance.line, "unfinished command");
        assert.equal(instance.cursor, 5);
        assert.equal(instance.currentPrompt, "Lumina> ");
        assert.equal(instance.promptCount, 2);

        setReadline(null);
    `);
});