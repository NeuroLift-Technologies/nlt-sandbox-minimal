import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";

// Run the real router and bridge with Workers-only imports replaced by test doubles.
const source = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const code = stripTypeScriptTypes(source("index.ts"))
  .replace(/^import .*from "(@cloudflare\/sandbox|cloudflare:workers|\.\/page.js)";$/gm, "");
const { default: worker, bridge } = await import("data:text/javascript," + encodeURIComponent(`
  import {z} from "${import.meta.resolve("zod")}";
  class DurableObject {}
  const terminalPage = "page";
  const SandboxFileError = { is: () => false }, SandboxProtocolError = SandboxFileError;
  ${code.replace('import { z } from "zod";', '')}
  export { bridge };
`));

const origin = "https://example.test";
const password = "a".repeat(64);
const users = JSON.stringify({
  alice: { password, sandboxes: ["demo"] },
  bob: { password: "b".repeat(64), sandboxes: ["demo"] },
});
function request(path, method = "GET", user = "alice", stub, overrides = {}) {
  const headers = { Origin: origin };
  if (user) headers.Authorization = "Basic " + btoa(user + ":" + (user === "bob" ? "b".repeat(64) : password));
  return worker.fetch(new Request(origin + "/sandboxes/" + path, { method, headers }), {
    SANDBOX_USERS: users, SANDBOX: { getByName: stub }, ...overrides,
  });
}

test("deny missing configuration, previews, unauthenticated and unauthorized routes", async () => {
  for (const [suffix, method] of [["/"], ["/sessions"], ["/sessions/main","DELETE"],
    ["/terminal"], ["/exec","POST"], ["/files/a"], ["/files/a","PUT"], ["","DELETE"], ["/execution","DELETE"]]) {
    const path = "demo" + suffix;
    assert.equal((await request(path, method, "alice", null, { SANDBOX_USERS: undefined })).status, 503);
    assert.equal((await request(path, method, "alice", null, { PREVIEW_ONLY: "true" })).status, 503);
    assert.equal((await request(path, method, "")).status, 401);
    assert.equal((await request("other" + suffix, method)).status, 403);
  }
});

test("separate owners, strip credentials and list, end and reset sessions", async () => {
  const names = [];
  const sessions = new Set(["main"]);
  let resets = 0;
  const stub = name => {
    names.push(name);
    return {
      fetch: req => new Response(String(req.headers.has("Authorization"))),
      listSessions: () => [...sessions],
      killSession: name => sessions.delete(name),
      destroy: () => resets++,
    };
  };
  for (const user of ["alice","bob"]) {
    assert.equal(await (await request("demo/terminal", "GET", user, stub)).text(), "false");
  }
  assert.deepEqual(names, ["alice:demo","bob:demo"]);
  const call = (path, method) => request("demo/" + path, method, "alice", stub);
  assert.deepEqual(await (await call("sessions")).json(), ["main"]);
  assert.equal((await call("sessions/main","DELETE")).status, 204);
  assert.equal((await call("sessions/main","DELETE")).status, 404);
  assert.equal((await call("execution","DELETE")).status, 204);
  assert.equal(resets, 1);
});

test("fit limits, handshake resize and no automatic reattachment", () => {
  let size = { cols: 900, rows: 600 };
  const events = {}, sent = [], banner = { hidden: true };
  class Terminal {
    options = {};
    loadAddon() {} open() {} reset() {} focus() {}
    onResize(fn) { this.changed = fn; }
    onData(fn) { events.input = fn; }
    resize(cols, rows) { Object.assign(this, {cols, rows}); this.changed?.(); }
  }
  class WebSocket {
    static OPEN = 1;
    constructor(url) { events.socket = this; this.url = url; }
    addEventListener(key, fn) { events[key] = fn; }
    send(data) { sent.push(JSON.parse(data)); }
  }
  runInNewContext(source("terminal.js").replace(/^import .*$/gm, ""), {
    URL, URLSearchParams, TextEncoder, Terminal, WebSocket, location: new URL(origin + "/sandboxes/demo/"),
    document: { getElementById: () => banner }, addEventListener: (key, fn) => events[key] = fn,
    FitAddon: class { proposeDimensions() { return size; } },
  });
  assert.match(events.socket.url.search, /cols=500&rows=500/);
  size = {cols: 80, rows: 30};
  events.resize();
  events.socket.readyState = 1;
  events.open();
  size = {cols: 800, rows: 0};
  events.resize();
  assert.deepEqual(sent, [{cols:80, rows:30}, {cols:500, rows:1}]);
  events.socket.readyState = 3;
  events.close();
  events.input("ignored");
  assert.equal(banner.hidden, false);
  assert.equal(sent.length, 2);
});

for (const failure of ["input", "output"]) {
  test(failure + " failure closes socket and aborts tmux client", async () => {
    const abort = new AbortController();
    const socket = new EventTarget();
    const closed = new Promise(resolve => socket.close = resolve);
    const stdin = new WritableStream({ write() { throw new Error("test input"); } });
    const stdout = new ReadableStream({ start(c) { if (failure === "output") c.error("test output"); } });
    bridge(socket, {exitCode: new Promise(() => {})}, stdin, stdout, abort);
    if (failure === "input") socket.dispatchEvent(new MessageEvent("message", {data:new ArrayBuffer(1)}));
    assert.equal(await closed, 1011);
    assert.ok(abort.signal.aborted);
  });
}

test("reject bad credentials and cross-origin or missing WebSocket origins", async () => {
  const env = { SANDBOX_USERS: users, SANDBOX: { getByName: () => ({}) } };
  for (const [secret, site, status] of [["b".repeat(64), origin, 401], [password, "https://other.test", 403], [password, null, 403]]) {
    const headers = { Authorization: "Basic " + btoa("alice:" + secret) };
    if (site) headers.Origin = site;
    const response = await worker.fetch(new Request(origin + "/sandboxes/demo/terminal", {headers}), env);
    assert.equal(response.status, status);
  }
});

test("favicon requests bypass sandbox lookup and preview restrictions", async () => {
  for (const env of [{}, { PREVIEW_ONLY: "true" }]) {
    for (const method of ["GET", "HEAD"]) {
      const response = await worker.fetch(new Request(origin + "/favicon.ico?v=1", { method }), env);
      assert.equal(response.status, 204);
      assert.equal(response.body, null);
    }
    assert.equal((await worker.fetch(new Request(origin + "/unknown"), env)).status, 404);
  }
  const preview = { PREVIEW_ONLY: "true" };
  assert.equal((await worker.fetch(new Request(origin), preview)).status, 200);
  assert.equal((await worker.fetch(new Request(origin + "/sandboxes/demo/terminal"), preview)).status, 503);
});
