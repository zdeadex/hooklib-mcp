import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { HooklibMcpClient, parseSsePayloads } from "../src/client.js";
import { runStdioBridge } from "../src/bridge.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_MCP = path.resolve(__dirname, "../bin/hooklib-mcp.js");

function createMockMcpServer() {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const auth = req.headers["authorization"] || "";
      const sessionId = req.headers["mcp-session-id"] || null;
      let msg = null;
      try { msg = JSON.parse(body); } catch {}
      received.push({ auth, sessionId, msg });

      if (auth !== "Bearer hk_test_valid") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized" } }));
        return;
      }

      if (!msg || msg.id === undefined) {
        res.writeHead(202);
        res.end();
        return;
      }

      if (msg.method === "initialize") {
        res.writeHead(200, {
          "content-type": "application/json",
          "mcp-session-id": "sess_abc123",
        });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "hooklib", version: "1.0.0" },
          },
        }));
        return;
      }

      if (msg.method === "ping") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(": keep-alive\n\n");
        res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { pong: true, seenSession: sessionId } })}\n\n`);
        res.end();
        return;
      }

      if (msg.method === "rate_limit_test") {
        res.writeHead(429, { "content-type": "application/json", "retry-after": "15" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32029, message: "Rate limit: retry in 15 s." } }));
        return;
      }

      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: { echo: msg.method, sessionId },
      }));
    });
  });
  return { server, received };
}

describe("parseSsePayloads", () => {
  it("extracts JSON payloads from SSE stream and ignores comments and [DONE]", () => {
    const raw = [
      ": heartbeat",
      "",
      "event: message",
      'data: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}',
      "",
      "data: [DONE]",
      "",
      'data: {"jsonrpc":"2.0","id":2,"result":{"ok":2}}',
      "",
    ].join("\n");
    const payloads = parseSsePayloads(raw);
    assert.equal(payloads.length, 2);
    assert.equal(payloads[0].id, 1);
    assert.equal(payloads[1].id, 2);
  });
});

describe("MCP stdio bridge", () => {
  let mock;
  let baseUrl;

  before(async () => {
    mock = createMockMcpServer();
    await new Promise((resolve) => mock.server.listen(0, "127.0.0.1", resolve));
    const addr = mock.server.address();
    baseUrl = `http://127.0.0.1:${addr.port}/mcp`;
  });

  after(async () => {
    await new Promise((resolve) => mock.server.close(resolve));
  });

  it("forwards JSON-RPC, propagates Mcp-Session-Id, parses SSE, and drops 202 notifications", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const error = new PassThrough();

    const outChunks = [];
    output.on("data", (c) => outChunks.push(c.toString("utf8")));

    const client = new HooklibMcpClient({ url: baseUrl, apiKey: "hk_test_valid" });
    const done = runStdioBridge({ input, output, error, client });

    const initLine = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n";
    input.write(initLine.slice(0, 15));
    input.write(initLine.slice(15));

    await new Promise((r) => setTimeout(r, 50));

    input.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    input.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }) + "\n");
    input.write("{not valid json\n");
    input.write(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "rate_limit_test" }) + "\n");

    input.end();
    await done;

    const lines = outChunks.join("").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(lines.length, 4);

    const byId = new Map(lines.map((m) => [m.id, m]));
    assert.equal(byId.get(1).result.serverInfo.name, "hooklib");
    assert.equal(byId.get(2).result.pong, true);
    assert.equal(byId.get(2).result.seenSession, "sess_abc123");
    assert.equal(byId.get(null).error.code, -32700);
    assert.equal(byId.get(3).error.code, -32029);
  });

  it("returns -32001 JSON-RPC error on invalid API key", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const error = new PassThrough();

    const outChunks = [];
    output.on("data", (c) => outChunks.push(c.toString("utf8")));

    const client = new HooklibMcpClient({ url: baseUrl, apiKey: "hk_wrong" });
    const done = runStdioBridge({ input, output, error, client });

    input.write(JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ping" }) + "\n");
    input.end();
    await done;

    const res = JSON.parse(outChunks.join("").trim());
    assert.equal(res.id, 9);
    assert.equal(res.error.code, -32001);
  });

  it("exits non-zero with helpful message when HOOKLIB_API_KEY is missing", async () => {
    const child = spawn(process.execPath, [BIN_MCP, "--url", baseUrl], {
      env: { PATH: process.env.PATH },
    });
    let stderr = "";
    child.stderr.on("data", (c) => { stderr += c.toString("utf8"); });
    const code = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(code, 1);
    assert.match(stderr, /HOOKLIB_API_KEY is not set/);
    assert.match(stderr, /hooklib\.com\/app\/settings/);
  });

  it("prints help cleanly without requiring HOOKLIB_API_KEY", async () => {
    const child = spawn(process.execPath, [BIN_MCP, "--help"], {
      env: { PATH: process.env.PATH },
    });
    let stdout = "";
    child.stdout.on("data", (c) => { stdout += c.toString("utf8"); });
    const code = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(code, 0);
    assert.match(stdout, /hooklib-mcp v/);
    assert.match(stdout, /HOOKLIB_API_KEY/);
  });
});
