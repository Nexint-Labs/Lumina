const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const frameworkDir = path.resolve(__dirname, "../..");

/**
 * Starts an actual Lumina instance in an isolated directory.
 *
 * @param {import("node:test").TestContext} t
 * @param {Object<string, string>} files
 * @param {Object} [options]
 */
async function runBootstrap(t, files = {}, {
    expectedExit = 0,
    timeout = 12000,
    commands = [],
    setup = "",
    onReady = "",
    config = {}
} = {}) {
    const root = fs.mkdtempSync(
        path.join(os.tmpdir(), "lumina-bootstrap-")
    );

    t.after(() => {
        fs.rmSync(root, {
            recursive: true,
            force: true
        });
    });

    const coreConfig = {
        autoUpdate: false,
        ...config
    };

    const fixtures = {
        "config/core/core.js": `
            module.exports = ${JSON.stringify(coreConfig)};
        `,
        ...files
    };

    for (const [filename, content] of Object.entries(fixtures)) {
        const destination = path.join(root, filename);

        fs.mkdirSync(path.dirname(destination), {
            recursive: true
        });

        fs.writeFileSync(destination, content);
    }

    const script = `
        const assert = require("node:assert/strict");
        const fs = require("node:fs");
        const path = require("node:path");

        const frameworkDir = ${JSON.stringify(frameworkDir)};

        // Prevent real network requests during testing.
        global.fetch = async function (url) {
            if (String(url).endsWith("/ver.txt")) {
                return new Response("32");
            }

            if (String(url).endsWith("/verName.txt")) {
                return new Response("0.8.7");
            }

            throw new Error("Unexpected network request: " + url);
        };

        ${setup}

        const instance = require(
            path.join(frameworkDir, "index.js")
        );

        const originalLog = console.log;
        let ready = false;

        console.log = function (...args) {
            originalLog.apply(console, args);

            if (!ready && args.join(" ").includes("Lumina is running.")) {
                ready = true;

                setImmediate(async () => {
                    try {
                        ${onReady}

                        console.log("[TEST] Bootstrap ready.");
                    } catch (error) {
                        console.error(error);
                        process.exit(99);
                    }
                });
            }
        };
    `;

    const result = await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ["-e", script], {
            cwd: root,
            env: {
                ...process.env,
                FORCE_COLOR: "0",
                LUMINA_LOG_FORMAT: "bootstrap-test"
            },
            stdio: ["pipe", "pipe", "pipe"]
        });

        let stdout = "";
        let stderr = "";
        let ready = false;

        const watchdog = setTimeout(() => {
            child.kill();

            reject(new Error(
                "Bootstrap test timed out.\n" +
                stdout + "\n" + stderr
            ));
        }, timeout);

        child.stdin.on("error", () => {});

        child.stdout.on("data", data => {
            stdout += data.toString();

            if (!ready && stdout.includes("[TEST] Bootstrap ready.")) {
                ready = true;

                for (const command of commands) {
                    child.stdin.write(command + "\n");
                }
            }
        });

        child.stderr.on("data", data => {
            stderr += data.toString();
        });

        child.on("error", error => {
            clearTimeout(watchdog);
            reject(error);
        });

        child.on("close", (status, signal) => {
            clearTimeout(watchdog);

            resolve({
                status,
                signal,
                stdout,
                stderr,
                root
            });
        });
    });

    assert.equal(
        result.status,
        expectedExit,
        result.stdout + "\n" + result.stderr
    );

    return result;
}

module.exports = {
    runBootstrap
};