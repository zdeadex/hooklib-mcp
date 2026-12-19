# Hooklib MCP server

**Short-video swipe file: save TikToks/Reels/Shorts, find proven hooks, trends, scripts, AI video.**

Hooklib is the database of what works in short-form video. Every TikTok, Instagram Reel or YouTube Short a creator saves is transcribed and broken down: the hook and its type, the structure, key phrases and call to action.

- Website: https://hooklib.com
- MCP endpoint (Streamable HTTP): `https://hooklib.com/mcp`
- Authentication: OAuth 2.1 with dynamic client registration and PKCE
- Documentation: https://hooklib.com/mcp.html
- Official MCP Registry: `com.hooklib/hooklib`
- Requires a free Hooklib account. Script writing uses Hooklib AI credits.

## Connect

Claude Code:

```bash
claude mcp add --transport http hooklib https://hooklib.com/mcp
```

Cursor (`~/.cursor/mcp.json`) or any Streamable HTTP client:

```json
{
  "mcpServers": {
    "hooklib": { "url": "https://hooklib.com/mcp" }
  }
}
```

## Example prompts

- Find proven hooks about cold email on Hooklib.
- Give me a brief for a 30-second video about sleep, based on what works.
- What's trending in fitness on Hooklib this week?
- Write a script based on my most recent saved video, in French.

This repository only contains listing metadata for the hosted Hooklib MCP server.
