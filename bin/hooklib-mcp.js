#!/usr/bin/env node
import { HooklibMcpClient, missingApiKeyMessage } from "../src/client.js";
import { runStdioBridge } from "../src/bridge.js";
import { DEFAULT_MCP_URL, VERSION } from "../src/version.js";

const argv = process.argv.slice(2);
let url = process.env.HOOKLIB_MCP_URL || DEFAULT_MCP_URL;

for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === "-h" || arg === "--help") {
    process.stdout.write([
      `hooklib-mcp v${VERSION} — MCP stdio-to-HTTP bridge for Hooklib`,
      "",
      "Usage:",
      '  HOOKLIB_API_KEY="hk_..." npx -y hooklib-mcp [--url <endpoint>]',
      "",
      "Options:",
      `  --url <url>     Override Hooklib MCP endpoint (default: ${DEFAULT_MCP_URL})`,
      "  -h, --help      Show this help",
      "  -v, --version   Show version",
      "",
      "Environment:",
      "  HOOKLIB_API_KEY   Required. Hooklib API key (hk_...) from https://hooklib.com/app/settings",
      "  HOOKLIB_MCP_URL   Optional. Custom MCP endpoint URL",
      "",
      "Tip: Use the 'hooklib' binary for direct CLI access ('hooklib --help').",
      "Docs: https://hooklib.com/docs",
      "",
    ].join("\n"));
    process.exit(0);
  }
  if (arg === "-v" || arg === "--version") {
    process.stdout.write(`${VERSION}\n`);
    process.exit(0);
  }
  if (arg === "--url") {
    if (i + 1 >= argv.length) {
      process.stderr.write("Error: missing value for --url\n");
      process.exit(1);
    }
    url = argv[++i];
  } else if (arg.startsWith("--url=")) {
    url = arg.slice(6);
  } else {
    process.stderr.write(`Error: unknown option ${arg}\nRun 'hooklib-mcp --help' for usage.\n`);
    process.exit(1);
  }
}

const apiKey = process.env.HOOKLIB_API_KEY || "";
if (!apiKey) {
  process.stderr.write(missingApiKeyMessage() + "\n");
  process.exit(1);
}

const client = new HooklibMcpClient({ url, apiKey });
await runStdioBridge({ client });
