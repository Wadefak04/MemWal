import { test } from "node:test";
import assert from "node:assert/strict";

import { applyDefaultNamespace } from "../dist/bridge.js";

const toolsCall = (name, args = {}) => ({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
});

/** Every relayer memory tool whose schema accepts a `namespace` argument. */
const NAMESPACE_AWARE = [
    ["memwal_remember", { text: "a durable fact" }],
    ["memwal_remember_bulk", { facts: ["fact one", "fact two"] }],
    ["memwal_recall", { query: "what did we decide" }],
    ["memwal_analyze", { text: "some transcript" }],
    ["memwal_restore", { namespace: "" }],
];

test("applyDefaultNamespace injects the configured default into every namespace-aware tool", () => {
    for (const [name, args] of NAMESPACE_AWARE) {
        const msg = applyDefaultNamespace(toolsCall(name, { ...args }), "work");
        assert.equal(
            msg.params.arguments.namespace,
            "work",
            `${name} should receive the configured default namespace`,
        );
    }
});

test("memwal_remember_bulk is namespace-aware — regression for silently dropped --namespace on the bulk write path", () => {
    // The read path (memwal_recall) and the single write path (memwal_remember)
    // both received the default. When memwal_remember_bulk was missing from
    // NAMESPACE_TOOLS it was forwarded with no namespace, so the relayer filed
    // batched facts under "default" while recall searched "work" — facts saved
    // successfully but were unrecallable.
    const bulk = applyDefaultNamespace(
        toolsCall("memwal_remember_bulk", { facts: ["fact one", "fact two"] }),
        "work",
    );
    const recall = applyDefaultNamespace(
        toolsCall("memwal_recall", { query: "fact one" }),
        "work",
    );
    assert.equal(
        bulk.params.arguments.namespace,
        recall.params.arguments.namespace,
        "bulk writes must land in the same namespace recall reads from",
    );
});

test("an explicit non-empty per-call namespace always wins over the default", () => {
    for (const [name, args] of NAMESPACE_AWARE) {
        const msg = applyDefaultNamespace(
            toolsCall(name, { ...args, namespace: "personal" }),
            "work",
        );
        assert.equal(msg.params.arguments.namespace, "personal", name);
    }
});

test("an empty / whitespace-only per-call namespace falls back to the default", () => {
    for (const blank of ["", "   "]) {
        const msg = applyDefaultNamespace(
            toolsCall("memwal_remember", { text: "x", namespace: blank }),
            "work",
        );
        assert.equal(msg.params.arguments.namespace, "work");
    }
});

test("no configured default → the call is forwarded untouched so the relayer applies its own default", () => {
    for (const empty of [undefined, ""]) {
        const msg = applyDefaultNamespace(
            toolsCall("memwal_remember_bulk", { facts: ["a"] }),
            empty,
        );
        assert.equal(msg.params.arguments.namespace, undefined);
    }
});

test("non-memory tools and non-tools/call messages are never given a namespace", () => {
    const local = applyDefaultNamespace(toolsCall("memwal_login", {}), "work");
    assert.equal(local.params.arguments.namespace, undefined);

    const health = applyDefaultNamespace(toolsCall("memwal_health", {}), "work");
    assert.equal(health.params.arguments.namespace, undefined);

    const list = { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} };
    const forwarded = applyDefaultNamespace(list, "work");
    assert.deepEqual(forwarded, list);
});
