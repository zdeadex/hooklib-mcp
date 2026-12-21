import { HooklibError, HooklibMcpClient, maskApiKey, missingApiKeyMessage } from "./client.js";
import { DEFAULT_MCP_URL, VERSION } from "./version.js";

const VALUE_FLAGS = new Set([
  "url",
  "category",
  "source",
  "lang",
  "limit",
  "network",
  "platform",
  "sort",
  "period",
  "max-channel-videos",
  "seconds",
  "search",
]);

const BOOL_FLAGS = new Set([
  "json",
  "help",
  "h",
  "version",
  "v",
  "broken-down",
  "breakout",
]);

/**
 * Parse CLI argv into { positionals, flags }.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const positionals = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        const key = arg.slice(2, eq);
        const val = arg.slice(eq + 1);
        flags[key] = val;
      } else {
        const key = arg.slice(2);
        if (BOOL_FLAGS.has(key)) {
          flags[key] = true;
        } else if (VALUE_FLAGS.has(key)) {
          if (i + 1 >= argv.length) {
            throw new HooklibError(`Missing value for --${key}`);
          }
          flags[key] = argv[++i];
        } else {
          // Unknown flag: treat as boolean if next token is absent or another flag
          if (i + 1 < argv.length && !argv[i + 1].startsWith("-")) {
            flags[key] = argv[++i];
          } else {
            flags[key] = true;
          }
        }
      }
    } else if (arg === "-h") {
      flags.help = true;
    } else if (arg === "-v") {
      flags.version = true;
    } else {
      positionals.push(arg);
    }
  }

  return { positionals, flags };
}

function parseIntFlag(val, name) {
  const n = Number.parseInt(String(val), 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new HooklibError(`--${name} must be a positive integer`);
  }
  return n;
}

export function helpText() {
  return `hooklib v${VERSION} — CLI for Hooklib (short-video hooks, trends, breakdowns & swipe file)

Usage:
  hooklib <command> [args] [options]

Commands:
  hooks [query]       Find proven hooks for a topic (find_hooks)
                        --category <id>  --source library|trends|all
                        --lang fr|en|all --limit <n>
  trends              Trending short videos (get_trends)
                        --network tiktok|instagram|youtube|all (alias: --platform)
                        --category <id>  --sort hot|views|saves
                        --lang fr|en|all --period 1d|7d|30d|all
                        --broken-down    --breakout  --max-channel-videos <n>
                        --limit <n>
  breakdown <url>     Full timed breakdown + remake prompt of a trending video (get_trend_breakdown)
  save <url>          Save a TikTok, Reel, Short or X video to your library (save_video)
  search [query]      Search your saved swipe file (search_library)
                        --category <id>  --limit <n>
  categories          List available categories (list_categories)
  formats             Short-video formats working right now (get_formats)
                        --category <id>  --lang fr|en|all --period 1d|7d|30d|all
  scripts             List your scripts and AI video status (list_scripts)
                        --limit <n>
  brief <topic>       Generate a creative brief from proven hooks (get_brief)
                        --category <id>  --seconds <10-90> --lang fr|en
  structures <topic>  Get proven timed video structures (get_structures)
                        --category <id>  --seconds <10-90> --lang fr|en
  tools               List all Hooklib MCP tools (--search <q>)
  call <tool> [json]  Call any Hooklib MCP tool directly with JSON arguments
  auth                Verify HOOKLIB_API_KEY and connection to Hooklib MCP

Global options:
  --json              Output raw JSON (ideal for scripts & AI agents)
  --url <url>         Override MCP endpoint (default: ${DEFAULT_MCP_URL} or HOOKLIB_MCP_URL)
  -h, --help          Show this help
  -v, --version       Show version

Environment:
  HOOKLIB_API_KEY     Your Hooklib API key (hk_...) from https://hooklib.com/app/settings
  HOOKLIB_MCP_URL     Optional custom MCP endpoint URL

Docs: https://hooklib.com/docs`;
}

function formatToolResult(result, asJson) {
  if (asJson) {
    const payload = result.structuredContent !== undefined ? result.structuredContent : result;
    return JSON.stringify(payload, null, 2);
  }
  if (Array.isArray(result.content)) {
    const texts = result.content
      .filter((c) => c && c.type === "text" && typeof c.text === "string")
      .map((c) => c.text);
    if (texts.length > 0) return texts.join("\n\n");
  }
  if (result.structuredContent !== undefined) {
    return JSON.stringify(result.structuredContent, null, 2);
  }
  return JSON.stringify(result, null, 2);
}

/**
 * Run the hooklib CLI.
 * @param {string[]} argv
 * @param {{ stdout?: NodeJS.WritableStream, stderr?: NodeJS.WritableStream, client?: HooklibMcpClient, env?: Record<string, string | undefined> }} [io]
 * @returns {Promise<number>} Exit code
 */
export async function runCli(argv, io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const env = io.env || process.env;

  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    stderr.write(`Error: ${err.message}\n`);
    return 1;
  }

  const { positionals, flags } = parsed;

  if (flags.version) {
    stdout.write(`${VERSION}\n`);
    return 0;
  }

  if (flags.help || positionals.length === 0) {
    stdout.write(helpText() + "\n");
    return 0;
  }

  const cmd = positionals[0];
  const rest = positionals.slice(1);
  const asJson = Boolean(flags.json);
  const url = flags.url || env.HOOKLIB_MCP_URL || DEFAULT_MCP_URL;
  const apiKey = env.HOOKLIB_API_KEY || "";

  const client = io.client || new HooklibMcpClient({ url, apiKey });

  if (cmd === "auth") {
    if (!client.apiKey) {
      const msg = missingApiKeyMessage();
      if (asJson) {
        stdout.write(JSON.stringify({ authenticated: false, url: client.url, error: "HOOKLIB_API_KEY is not set" }, null, 2) + "\n");
      } else {
        stderr.write(msg + "\n");
      }
      return 1;
    }
    try {
      const init = await client.initialize();
      const tools = await client.listTools();
      const info = {
        authenticated: true,
        url: client.url,
        key: maskApiKey(client.apiKey),
        server: init?.serverInfo?.name || "hooklib",
        serverVersion: init?.serverInfo?.version || "unknown",
        protocolVersion: init?.protocolVersion || "unknown",
        toolCount: tools.length,
      };
      if (asJson) {
        stdout.write(JSON.stringify(info, null, 2) + "\n");
      } else {
        stdout.write(
          `Authenticated with Hooklib MCP (${info.url})\n` +
          `  Key:      ${info.key}\n` +
          `  Server:   ${info.server} v${info.serverVersion} (protocol ${info.protocolVersion})\n` +
          `  Tools:    ${info.toolCount} available\n`
        );
      }
      return 0;
    } catch (err) {
      if (asJson) {
        stdout.write(JSON.stringify({ authenticated: false, url: client.url, key: maskApiKey(client.apiKey), error: err.message }, null, 2) + "\n");
      } else {
        stderr.write(`Authentication failed: ${err.message}\n`);
      }
      return 1;
    }
  }

  if (!client.apiKey) {
    stderr.write(missingApiKeyMessage() + "\n");
    return 1;
  }

  try {
    if (cmd === "tools") {
      let tools = await client.listTools();
      if (flags.search) {
        const q = String(flags.search).toLowerCase();
        tools = tools.filter((t) =>
          (t.name || "").toLowerCase().includes(q) ||
          (t.title || "").toLowerCase().includes(q) ||
          (t.description || "").toLowerCase().includes(q)
        );
      }
      if (asJson) {
        stdout.write(JSON.stringify(tools, null, 2) + "\n");
      } else {
        if (tools.length === 0) {
          stdout.write("No matching tools.\n");
        } else {
          for (const t of tools) {
            const summary = (t.title || t.description || "").split("\n")[0].slice(0, 90);
            stdout.write(`${t.name.padEnd(22)} ${summary}\n`);
          }
          stdout.write(`\n${tools.length} tool(s). Run: hooklib call <tool> '<json>'\n`);
        }
      }
      return 0;
    }

    let toolName;
    let toolArgs = {};

    switch (cmd) {
      case "call": {
        if (!rest[0]) {
          stderr.write("Usage: hooklib call <toolName> ['<json>']\n");
          return 1;
        }
        toolName = rest[0];
        if (rest[1]) {
          try {
            toolArgs = JSON.parse(rest[1]);
          } catch (e) {
            stderr.write(`Invalid JSON arguments: ${e.message}\n`);
            return 1;
          }
        }
        break;
      }

      case "hooks": {
        toolName = "find_hooks";
        if (rest.length > 0) toolArgs.topic = rest.join(" ");
        if (flags.category) toolArgs.category = String(flags.category);
        if (flags.source) toolArgs.source = String(flags.source);
        if (flags.lang) toolArgs.lang = String(flags.lang);
        if (flags.limit) toolArgs.limit = parseIntFlag(flags.limit, "limit");
        break;
      }

      case "trends": {
        toolName = "get_trends";
        const platform = flags.platform || flags.network;
        if (platform) toolArgs.platform = String(platform);
        if (flags.category) toolArgs.category = String(flags.category);
        if (flags.sort) toolArgs.sort = String(flags.sort);
        if (flags.lang) toolArgs.lang = String(flags.lang);
        if (flags.period) toolArgs.period = String(flags.period);
        if (flags["broken-down"]) toolArgs.brokenDown = true;
        if (flags.breakout) toolArgs.breakout = true;
        if (flags["max-channel-videos"]) toolArgs.maxChannelVideos = parseIntFlag(flags["max-channel-videos"], "max-channel-videos");
        if (flags.limit) toolArgs.limit = parseIntFlag(flags.limit, "limit");
        break;
      }

      case "breakdown": {
        if (!rest[0]) {
          stderr.write("Usage: hooklib breakdown <video-url>\n");
          return 1;
        }
        toolName = "get_trend_breakdown";
        toolArgs = { url: rest[0] };
        break;
      }

      case "save": {
        if (!rest[0]) {
          stderr.write("Usage: hooklib save <video-url>\n");
          return 1;
        }
        toolName = "save_video";
        toolArgs = { url: rest[0] };
        break;
      }

      case "search": {
        toolName = "search_library";
        if (rest.length > 0) toolArgs.query = rest.join(" ");
        if (flags.category) toolArgs.category = String(flags.category);
        if (flags.limit) toolArgs.limit = parseIntFlag(flags.limit, "limit");
        break;
      }

      case "categories": {
        toolName = "list_categories";
        break;
      }

      case "formats": {
        toolName = "get_formats";
        if (flags.category) toolArgs.category = String(flags.category);
        if (flags.lang) toolArgs.lang = String(flags.lang);
        if (flags.period) toolArgs.period = String(flags.period);
        break;
      }

      case "scripts": {
        toolName = "list_scripts";
        if (flags.limit) toolArgs.limit = parseIntFlag(flags.limit, "limit");
        break;
      }

      case "brief": {
        if (rest.length === 0) {
          stderr.write("Usage: hooklib brief <topic> [--category <id>] [--seconds <n>] [--lang fr|en]\n");
          return 1;
        }
        toolName = "get_brief";
        toolArgs.topic = rest.join(" ");
        if (flags.category) toolArgs.category = String(flags.category);
        if (flags.seconds) toolArgs.seconds = parseIntFlag(flags.seconds, "seconds");
        if (flags.lang) toolArgs.lang = String(flags.lang);
        break;
      }

      case "structures": {
        if (rest.length === 0) {
          stderr.write("Usage: hooklib structures <topic> [--category <id>] [--seconds <n>] [--lang fr|en]\n");
          return 1;
        }
        toolName = "get_structures";
        toolArgs.topic = rest.join(" ");
        if (flags.category) toolArgs.category = String(flags.category);
        if (flags.seconds) toolArgs.seconds = parseIntFlag(flags.seconds, "seconds");
        if (flags.lang) toolArgs.lang = String(flags.lang);
        break;
      }

      default:
        stderr.write(`Unknown command: ${cmd}\nRun 'hooklib --help' to see available commands.\n`);
        return 1;
    }

    const result = await client.callTool(toolName, toolArgs);
    const formatted = formatToolResult(result, asJson);
    if (result?.isError) {
      stderr.write(formatted + "\n");
      return 1;
    }
    stdout.write(formatted + "\n");
    return 0;
  } catch (err) {
    stderr.write(`Error: ${err?.message || err}\n`);
    return 1;
  }
}
