import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
export const VERSION = pkg.version;
export const DEFAULT_MCP_URL = "https://hooklib.com/mcp";
