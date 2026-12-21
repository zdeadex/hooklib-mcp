# hooklib-mcp

**Official Hooklib MCP stdio bridge & CLI for AI agents and developers.**

Hooklib is the database of what works in short-form video (TikTok, Instagram Reels, YouTube Shorts). Save videos, search proven hooks, track trends and breakout channels, inspect timed breakdowns, and generate scripts from real performance data.

- Website: https://hooklib.com
- Developer Docs: https://hooklib.com/docs
- Remote MCP endpoint (Streamable HTTP): `https://hooklib.com/mcp`
- Official MCP Registry: `com.hooklib/hooklib`
- Node.js: `>= 18` (zero runtime dependencies)

---

## Install

Run on demand with `npx`:

```bash
HOOKLIB_API_KEY="hk_..." npx -y hooklib-mcp
```

Or install globally to get both `hooklib-mcp` (MCP stdio bridge) and `hooklib` (CLI):

```bash
npm install -g hooklib-mcp
```

Get your API key (`hk_...`) in your Hooklib settings: https://hooklib.com/app/settings

---

## Connect to AI Clients (MCP)

### Remote Streamable HTTP (OAuth 2.1, recommended when supported)

**Claude Code:**

```bash
claude mcp add --transport http hooklib https://hooklib.com/mcp
```

**Cursor (`~/.cursor/mcp.json`):**

```json
{
  "mcpServers": {
    "hooklib": {
      "url": "https://hooklib.com/mcp"
    }
  }
}
```

### Local stdio bridge (`npx -y hooklib-mcp`)

Use this for MCP clients that require stdio or API key authentication (Claude Desktop, Cursor, Windsurf, OpenClaw, Codex, custom agents):

**Claude Desktop (`claude_desktop_config.json`) / Cursor (`mcp.json`):**

```json
{
  "mcpServers": {
    "hooklib": {
      "command": "npx",
      "args": ["-y", "hooklib-mcp"],
      "env": {
        "HOOKLIB_API_KEY": "hk_your_api_key"
      }
    }
  }
}
```

**Claude Code (stdio):**

```bash
claude mcp add hooklib -e HOOKLIB_API_KEY=hk_your_api_key -- npx -y hooklib-mcp
```

Custom endpoint override: pass `--url https://...` or set `HOOKLIB_MCP_URL`.

---

## CLI Usage (`hooklib`)

Designed for terminal workflows and shell AI agents (Claude Code, Codex, OpenClaw, etc.). Add `--json` to any command for machine-readable output.

```bash
export HOOKLIB_API_KEY="hk_your_api_key"

# Verify auth & connection
hooklib auth

# Find proven hooks for a topic
hooklib hooks "cold email" --limit 10
hooklib hooks "meal prep" --lang en --source trends --json

# Check trending short videos (with breakout YouTube channels or platform filters)
hooklib trends --network youtube --period 7d --breakout
hooklib trends --network tiktok --category business --sort views --limit 10

# Get a full timed breakdown + remake prompt for a trending video
hooklib breakdown "https://www.youtube.com/shorts/Z5JPMY0zdbU"

# Save a TikTok, Reel, Short or X video to your swipe file
hooklib save "https://www.youtube.com/shorts/Z5JPMY0zdbU"

# Search your saved library
hooklib search "storytelling" --limit 10

# Explore categories, working formats, and your scripts
hooklib categories
hooklib formats --category business --period 7d
hooklib scripts --limit 10

# Generate a creative brief or timed structure (uses Hooklib AI credits)
hooklib brief "SaaS onboarding" --seconds 30 --lang en
hooklib structures "morning routine" --seconds 45

# List or call any of the 36 Hooklib MCP tools directly
hooklib tools
hooklib call get_trends '{"platform":"instagram","period":"7d","limit":5}' --json
```

---

## Programmatic Usage

```js
import { HooklibMcpClient } from "hooklib-mcp";

const client = new HooklibMcpClient({ apiKey: process.env.HOOKLIB_API_KEY });
const tools = await client.listTools();
const result = await client.callTool("find_hooks", { topic: "cold email", limit: 5 });
```

## License

MIT — STAKELAB PTE. LTD.
