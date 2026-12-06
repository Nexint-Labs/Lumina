const { getConfig } = require("#functions/core/getConfig");
const { logDir, fileLogging } = getConfig("core/log");
const fs = require("node:fs");
const path = require("node:path");
const { log, forceShutdown } = require("../../functions/core/fatalShutdown.mjs");
const { frameName } = require("#config/core/framework");

let logFormat = process.env.LUMINA_LOG_FORMAT;


let outputFileStream = {
    /**
     * Deliberately returns null to prevent program crashing if the output file stream does not exist.
     * Note for future self: Do not export the original file stream. Export other stuff.
     * @param {String} text 
     * @returns 
     */
    write: function (text) {
        return null;
    }
}

let lifecycleQueue = Promise.resolve();

const queueLifecycle = function (operation) {
    const pending = lifecycleQueue.then(operation);

    lifecycleQueue = pending.catch(() => { });

    return pending;
}

/**
 * Load the initial logger.
 */
const loadLogFile = async function () {
    if (outputFileStream instanceof fs.WriteStream && !outputFileStream.destroyed) {
        return;
    }
    const directory = path.resolve(process.cwd(), logDir);

    fs.mkdirSync(directory, {
        recursive: true
    });

    outputFileStream = fs.createWriteStream(path.join(directory, `${logFormat}.txt`), { flags: "a" });

    await new Promise((resolve, reject) => {
        const onOpen = () => {
            outputFileStream.off("error", onError);
            resolve();
        };

        const onError = (err) => {
            outputFileStream.off("open", onOpen);
            reject(err);
        };

        outputFileStream.once("open", onOpen);
        outputFileStream.once("error", onError);
    });

    outputFileStream.on("error", (err) => {
        log.error("File logging failed:", err);
        forceShutdown(`File Logging failed, ${frameName} is in an unstable state.`)
    });
    if (!process.send) {
        outputFileStream.write(`-----------------Info-------------------\n`);
        outputFileStream.write(`|  These logs are for debug purposes.  |\n`);
        outputFileStream.write(`|    Logging is optional with conf.    |\n`);
        outputFileStream.write(`|    Logs are turned on by default.    |\n`);
        outputFileStream.write(`----------------------------------------\n`);
    }
}

/**
 * Log to a file
 * @param {String} text 
 */
const writeLogFile = function (text) {
    if (outputFileStream.writableEnded || outputFileStream.destroyed || outputFileStream.errored) {
        return;
    }

    outputFileStream.write(`${text}\n`);
}

module.exports = {
    writeLogFile,
    async execute() {
        if (!fileLogging) return;

        await queueLifecycle(loadLogFile);
    },

    async health() {
        if (!fileLogging) return true;
        return outputFileStream instanceof fs.WriteStream
            && outputFileStream.writable
            && !outputFileStream.pending
            && !outputFileStream.destroyed
            && !outputFileStream.errored;
    },

    /**
     * Closes the loader lol
     * @returns 
     */
    async close() {
        await queueLifecycle(async () => {
            if (!(outputFileStream instanceof fs.WriteStream)) {
                return;
            }

            const stream = outputFileStream;

            if (
                stream.writableFinished ||
                stream.writableEnded ||
                stream.destroyed
            ) {
                outputFileStream = {
                    write() {
                        return null;
                    }
                };

                return;
            }

            await new Promise((resolve, reject) => {
                const onError = (err) => {
                    stream.off("finish", onFinish);
                    reject(err);
                };

                const onFinish = () => {
                    stream.off("error", onError);
                    resolve();
                };

                stream.once("error", onError);
                stream.once("finish", onFinish);

                stream.end();
            });

            outputFileStream = {
                write() {
                    return null;
                }
            };
        });
    }
}