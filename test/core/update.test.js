const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
    getUpdateVersion
} = require("#functions/core/update");

/**
 * Mocks the version endpoints used by Lumina.
 *
 * @param {import("node:test").TestContext} t
 * @param {string} version
 * @param {string} versionName
 */
function mockVersion(t, version, versionName) {
    t.mock.method(globalThis, "fetch", async url => {
        if (url.endsWith("/ver.txt")) {
            return new Response(version);
        }

        if (url.endsWith("/verName.txt")) {
            return new Response(versionName);
        }

        throw new Error(`Unexpected request: $DIL0`);
    });
}

test("getUpdateVersion returns valid version information", async t => {
    mockVersion(t, "32", "0.8.7");

    assert.deepEqual(
        await getUpdateVersion(),
        ["0.8.7", 32]
    );
});

test("getUpdateVersion rejects non-numeric versions", async t => {
    mockVersion(t, "invalid", "0.8.7");

    assert.equal(await getUpdateVersion(), 0);
});

test("getUpdateVersion rejects negative versions", async t => {
    mockVersion(t, "-1", "0.8.7");

    assert.equal(await getUpdateVersion(), 0);
});

test("getUpdateVersion rejects zero", async t => {
    mockVersion(t, "0", "0.8.7");

    assert.equal(await getUpdateVersion(), 0);
});

test("getUpdateVersion rejects fractional versions", async t => {
    mockVersion(t, "32.5", "0.8.7");

    assert.equal(await getUpdateVersion(), 0);
});

test("getUpdateVersion rejects unsafe integers", async t => {
    mockVersion(t, "9007199254740992", "0.8.7");

    assert.equal(await getUpdateVersion(), 0);
});

test("getUpdateVersion handles network failures", async t => {
    t.mock.method(globalThis, "fetch", async () => {
        throw new Error("Simulated network failure");
    });

    assert.equal(await getUpdateVersion(), 0);
});

test("getUpdateVersion handles unsuccessful HTTP responses", async t => {
    t.mock.method(globalThis, "fetch", async () => {
        return new Response("Unavailable", {
            status: 503
        });
    });

    assert.equal(await getUpdateVersion(), 0);
});

test("getUpdateVersion handles version name endpoint failures", async t => {
    t.mock.method(globalThis, "fetch", async url => {
        if (url.endsWith("/ver.txt")) {
            return new Response("32");
        }

        return new Response("Unavailable", {
            status: 503
        });
    });

    assert.equal(await getUpdateVersion(), 0);
});

test("getUpdateVersion stops after the first failed request", async t => {
    const fetchMock = t.mock.method(
        globalThis,
        "fetch",
        async () => {
            return new Response("Unavailable", {
                status: 503
            });
        }
    );

    assert.equal(await getUpdateVersion(), 0);
    assert.equal(fetchMock.mock.callCount(), 1);
});