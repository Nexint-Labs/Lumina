const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../test/core");

const files = fs.readdirSync(root)
    .filter(filename => filename.endsWith(".test.js"))
    .map(filename => path.join(root, filename));

const args = [
    "--test",
    ...process.argv.slice(2),
    ...files
];

const result = spawnSync(process.execPath, args, {
    stdio: "inherit"
});

if (result.error) {
    throw result.error;
}

if (result.status === null) {
    process.exit(1);
}

process.exit(result.status);