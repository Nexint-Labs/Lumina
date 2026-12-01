import config from "#functions/core/getConfig";
const { getConfig } = config;
const { dateOptions } = getConfig("core/core");
const { spacing } = getConfig("cosmetic/config");
import { styleText, inspect } from "node:util";
import { forceShutdown } from "./fatalShutdown.mjs";
import { writeLogFile } from "#preload/core/fileLog";

/**
 * @type {import("node:readline").Interface | null}
 */
let rl = null;

/**
 * @type {Function | null}
 */
let closeHandler = null;

/**
 * @type {String | null}
 */
let logState = null

/**
 * Spacing seperator between info types
 * @param {String} type 
 */
const logSpace = function (type) {
    if (logState != null && logState !== type && Number.isSafeInteger(spacing)) {
        for(let i = 0; i < spacing; i++){
            print();
        }
    }
    logState = type;
}

/**
 * Register or detach the readline interface.
 * mr chatgpt over here made this method and that has some wack conventions ok
 * @param {import("node:readline").Interface | null} instance
 */
const setReadline = function (instance) {
    
    if (logState != null) {
        logState = null
    }

    // normalization
    if (instance?.closed) {
        instance = null;
    }

    // Avoid registering the same interface twice.
    if (rl === instance) {
        return;
    }

    // Remove the cleanup listener from the previous interface.
    if (rl && closeHandler) {
        rl.removeListener("close", closeHandler);
    }

    rl = instance;
    closeHandler = null;

    if (!instance) {
        return
    };

    closeHandler = function () {
        if (rl !== instance) {
            return
        };

        rl = null;
        closeHandler = null;
    };

    instance.once("close", closeHandler);
};

// Helper functions
const printHelper = (output, ...args) => {
    if (!rl || rl.closed || !process.stdout.isTTY) {
        output(...args);
        return;
    }

    const prompt = rl.getPrompt();
    const line = rl.line;
    const cursor = rl.cursor;

    rl.setPrompt("");
    rl.line = "";
    rl.cursor = 0;
    rl.prompt(true);

    try {
        output(...args);
    } finally {
        rl.setPrompt(prompt);
        rl.line = line;
        rl.cursor = cursor;
        rl.prompt(true);
    }
};

const print = (...args) => printHelper(console.log, ...args);
const printErr = (...args) => printHelper(console.error, ...args);

/**
 * Default local time lol
 */
const timestamp = function () {
    const date = new Date();

    let hours = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, "0");
    const seconds = String(date.getSeconds()).padStart(2, "0");

    let period = "AM";

    // Determine AM or PM
    if (hours >= 12) {
        period = "PM";
    }

    // Convert to 12-hour time
    if (hours > 12) {
        hours -= 12;
    } else if (hours === 0) {
        hours = 12;
    }

    return `${hours}:${minutes}:${seconds} ${period}`;
}

let infoCount = 0;
let successCount = 0;
let warnCount = 0;
let errorCount = 0;
let eventCount = 0;
let fatalCount = 0;
let fatal = false;
const log = {

    /**
     * Info event
     * @param {String} text 
     */
    info: function (text) {
        logSpace("info");
        print(`[INFO] [${timestamp()}] ${text}`);
        infoCount += 1;
    },

    /**
     * Successful event!
     * @param {String} text 
     */
    success: function (text) {
        logSpace("success");

        const message = `[SUCCESS] [${timestamp()}] ${text}`;

        print(styleText("greenBright", message));
        writeLogFile(message);
        successCount += 1;
    },

    /**
     * Log a given event lol
     * @param {String} text 
     */
    event: function (text) {
        logSpace("event");

        const message = `[EVENT] [${timestamp()}] ${text}`

        print(styleText("blueBright", message))
        writeLogFile(message)
        eventCount += 1;
    },

    /**
     * Warning event
     * @param {String} text 
     */
    warn: function (text) {
        logSpace("warn");

        const message = `[WARN] [${timestamp()}] ${text}`

        print(styleText("yellowBright", message))
        writeLogFile(message)
        warnCount += 1;
    },

    /**
     * Error event
     * @param {String} text 
     * @param {Error} error 
     */
    error: function (text, error) {
        logSpace("error");

        const message = `[ERROR] [${timestamp()}] ${text}`;

        printErr(styleText("redBright", message))
        writeLogFile(message)

        if (error) {
            printErr(error)

            const formatted = inspect(error, {
                depth: null,
                colors: false,
                showHidden: true
            });
            writeLogFile(formatted)
        }
        errorCount += 1;
    },

    /**
     * Fatal event
     * @param {String} text 
     * @param {Error} error 
     * @param {Number} code 
     * @param {Boolean} shutdown 
     */
    fatal: async function (text, error, code = 0x0000, shutdown = false) {
        logSpace("fatal");

        if (shutdown && rl && !rl.closed) {
            rl.line = "";
            rl.cursor = 0;
            rl.setPrompt("");
            rl.prompt(true);
            setReadline(null);
        }

        const timestamps = timestamp();

        fatalCount += 1;
        const hexCode = `0x${code.toString(16).toUpperCase().padStart(4, "0")}`;

        const messages = [
            `[FATAL] [${timestamps}] ${text}`,
            `[FATAL] [${timestamps}] Code: ${hexCode}`,
            `[FATAL] [${timestamps}] Info Events: ${infoCount}`,
            `[FATAL] [${timestamps}] Success Events: ${successCount}`,
            `[FATAL] [${timestamps}] Warn Events: ${warnCount}`,
            `[FATAL] [${timestamps}] Error Events: ${errorCount}`,
            `[FATAL] [${timestamps}] Fatal Events: ${fatalCount}`,
            `[FATAL] [${timestamps}] General Events: ${eventCount}`,
        ]

        for (const message of messages) {
            printErr(styleText("red", message))
            writeLogFile(message)
        }

        if (error) {
            printErr(error)

            const formatted = inspect(error, {
                depth: null,
                colors: false,
                showHidden: true
            });
            writeLogFile(formatted)
        }



        if (shutdown && !fatal) {
            fatal = true
            await forceShutdown(text);
            process.exit(1) // This should never run
        }
    },
}

const getInfo = function () {
    return infoCount
}
const getSuccess = function () {
    return successCount
}
const getWarn = function () {
    return warnCount
}
const getError = function () {
    return errorCount
}
const getEvent = function () {
    return eventCount
}
const getFatal = function () {
    return fatalCount
}

export { log, getInfo, getSuccess, getWarn, getError, getEvent, getFatal, setReadline, print, printErr };