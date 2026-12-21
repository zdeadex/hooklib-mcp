import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { parseArgs, runCli } from "../src/cli.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_CLI = path.resolve(__dirname, "../bin/hooklib.js");

function runCaptured(argv, env = {}) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let out = "";
  let err = "";
  stdout.on("data", (c) => { out += c.toString("utf8"); });
  stderr.on("data", (c) => { err += c.toString("utf8"); });
  return runCli(argv, { stdout, stderr, env }).then((code) => ({ code, out, err }));
}

describe("parseArgs", () => {
  it("parses positionals, boolean flags, value flags, and --flag=val", () => {
    const res = parseArgs(["trends", "--network", "tiktok", "--category=business", "--breakout", "--limit", "5", "--json"]);
    assert.deepEqual(res.positionals, ["trends"]);
    assert.equal(res.flags.network, "tiktok");
    assert.equal(res.flags.category, "business");
    assert.equal(res.flags.breakout, true);
    assert.equal(res.flags.limit, "5");
    assert.equal(res.flags.json, true);
  });

  it("throws when a value flag is missing its value", () => {
    assert.throws(() => parseArgs(["trends", "--limit"]), /Missing value for --limit/);
  });
});

describe("hooklib CLI against mock MCP server", () => {
  let server;
  let baseUrl;
  const calls = [];

  before(async () => {
    server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const auth = req.headers["authorization"] || "";
        if (auth !== "Bearer hk_cli_ok") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized" } }));
          return;
        }
        const msg = JSON.parse(body);
        calls.push(msg);

        if (msg.method === "initialize") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: { protocolVersion: "2025-03-26", serverInfo: { name: "hooklib", version: "1.0.0" } },
          }));
          return;
        }

        if (msg.method === "tools/list") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              tools: [
                { name: "find_hooks", title: "Find proven hooks", description: "Search hooks" },
                { name: "get_trends", title: "Trending short videos", description: "Trending videos" },
                { name: "save_video", title: "Save a video", description: "Save video URL" },
              ],
            },
          }));
          return;
        }

        if (msg.method === "tools/call") {
          const { name, arguments: args } = msg.params;
          if (name === "error_tool") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result: { content: [{ type: "text", text: "Video not found" }], isError: true },
            }));
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{ type: "text", text: `Called ${name} with ${JSON.stringify(args)}` }],
              structuredContent: { tool: name, args },
              isError: false,
            },
          }));
          return;
        }

        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }));
      });
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/mcp`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("shows help and version without API key", async () => {
    const h = await runCaptured(["--help"], {});
    assert.equal(h.code, 0);
    assert.match(h.out, /Commands:/);

    const v = await runCaptured(["--version"], {});
    assert.equal(v.code, 0);
    assert.match(v.out.trim(), /^\d+\.\d+\.\d+$/);
  });

  it("fails cleanly when HOOKLIB_API_KEY is missing", async () => {
    const res = await runCaptured(["hooks", "cold email"], { HOOKLIB_MCP_URL: baseUrl });
    assert.equal(res.code, 1);
    assert.match(res.err, /HOOKLIB_API_KEY is not set/);
  });

  it("verifies auth and lists tools", async () => {
    const env = { HOOKLIB_API_KEY: "hk_cli_ok", HOOKLIB_MCP_URL: baseUrl };
    const auth = await runCaptured(["auth"], env);
    assert.equal(auth.code, 0);
    assert.match(auth.out, /Authenticated with Hooklib MCP/);
    assert.match(auth.out, /3 available/);
    assert.doesNotMatch(auth.out, /hk_cli_ok/);

    const tools = await runCaptured(["tools", "--search", "hook"], env);
    assert.equal(tools.code, 0);
    assert.match(tools.out, /find_hooks/);
    assert.doesNotMatch(tools.out, /save_video/);
  });

  it("maps subcommands to exact Hooklib MCP tool names & parameters", async () => {
    const env = { HOOKLIB_API_KEY: "hk_cli_ok", HOOKLIB_MCP_URL: baseUrl };

    const hooks = await runCaptured(["hooks", "cold", "email", "--category", "business", "--limit", "5", "--json"], env);
    assert.equal(hooks.code, 0);
    assert.deepEqual(JSON.parse(hooks.out), {
      tool: "find_hooks",
      args: { topic: "cold email", category: "business", limit: 5 },
    });

    const trends = await runCaptured(["trends", "--network", "youtube", "--period", "7d", "--breakout", "--broken-down", "--limit", "3", "--json"], env);
    assert.equal(trends.code, 0);
    assert.deepEqual(JSON.parse(trends.out), {
      tool: "get_trends",
      args: { platform: "youtube", period: "7d", breakout: true, brokenDown: true, limit: 3 },
    });

    const breakdown = await runCaptured(["breakdown", "https://youtube.com/shorts/abc"], env);
    assert.equal(breakdown.code, 0);
    assert.match(breakdown.out, /Called get_trend_breakdown/);

    const save = await runCaptured(["save", "https://tiktok.com/@x/video/123", "--json"], env);
    assert.equal(save.code, 0);
    assert.deepEqual(JSON.parse(save.out), {
      tool: "save_video",
      args: { url: "https://tiktok.com/@x/video/123" },
    });

    const categories = await runCaptured(["categories", "--json"], env);
    assert.equal(categories.code, 0);
    assert.deepEqual(JSON.parse(categories.out), { tool: "list_categories", args: {} });

    const formats = await runCaptured(["formats", "--category", "fitness", "--lang", "en", "--json"], env);
    assert.equal(formats.code, 0);
    assert.deepEqual(JSON.parse(formats.out), { tool: "get_formats", args: { category: "fitness", lang: "en" } });

    const scripts = await runCaptured(["scripts", "--limit", "10", "--json"], env);
    assert.equal(scripts.code, 0);
    assert.deepEqual(JSON.parse(scripts.out), { tool: "list_scripts", args: { limit: 10 } });

    const call = await runCaptured(["call", "get_video", '{"id":"vid_1"}', "--json"], env);
    assert.equal(call.code, 0);
    assert.deepEqual(JSON.parse(call.out), { tool: "get_video", args: { id: "vid_1" } });
  });

  it("handles tool errors and invalid JSON cleanly", async () => {
    const env = { HOOKLIB_API_KEY: "hk_cli_ok", HOOKLIB_MCP_URL: baseUrl };

    const badJson = await runCaptured(["call", "get_video", "{bad"], env);
    assert.equal(badJson.code, 1);
    assert.match(badJson.err, /Invalid JSON/);

    const toolErr = await runCaptured(["call", "error_tool", "{}"], env);
    assert.equal(toolErr.code, 1);
    assert.match(toolErr.err, /Video not found/);
  });

  it("executes the real bin/hooklib.js binary cleanly", async () => {
    const child = spawn(process.execPath, [BIN_CLI, "categories", "--json"], {
      env: { PATH: process.env.PATH, HOOKLIB_API_KEY: "hk_cli_ok", HOOKLIB_MCP_URL: baseUrl },
    });
    let stdout = "";
    child.stdout.on("data", (c) => { stdout += c.toString("utf8"); });
    const code = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(stdout), { tool: "list_categories", args: {} });
  });
});
