import { DEFAULT_MCP_URL, VERSION } from "./version.js";

export class HooklibError extends Error {
  constructor(message, { code = -32000, status = null, retryAfter = null, data = undefined } = {}) {
    super(message);
    this.name = "HooklibError";
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
    this.data = data;
  }
}

/**
 * Parse a Server-Sent Events (text/event-stream) body into JSON-RPC payloads.
 * @param {string} body
 * @returns {any[]}
 */
export function parseSsePayloads(body) {
  const messages = [];
  const blocks = body.replace(/\r\n/g, "\n").split(/\n\n+/);
  for (const block of blocks) {
    if (!block.trim()) continue;
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).replace(/^ /, ""));
      }
    }
    if (dataLines.length === 0) continue;
    const raw = dataLines.join("\n").trim();
    if (!raw || raw === "[DONE]") continue;
    try {
      messages.push(JSON.parse(raw));
    } catch {
      // Ignore non-JSON SSE control events
    }
  }
  return messages;
}

export function maskApiKey(key) {
  if (!key || typeof key !== "string") return "";
  if (key.length <= 8) return "****";
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

export function missingApiKeyMessage() {
  return [
    "HOOKLIB_API_KEY is not set.",
    "Get an API key (hk_...) in your Hooklib settings: https://hooklib.com/app/settings",
    "Then run: export HOOKLIB_API_KEY=\"hk_your_key\"",
    "Docs: https://hooklib.com/docs",
  ].join("\n");
}

export class HooklibMcpClient {
  /**
   * @param {{ url?: string, apiKey?: string, fetch?: typeof globalThis.fetch, timeoutMs?: number }} [options]
   */
  constructor(options = {}) {
    this.url = options.url || process.env.HOOKLIB_MCP_URL || DEFAULT_MCP_URL;
    this.apiKey = options.apiKey !== undefined ? options.apiKey : (process.env.HOOKLIB_API_KEY || "");
    this.fetchImpl = options.fetch || globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.sessionId = null;
    this._nextId = 1;
  }

  /**
   * Send a raw JSON-RPC 2.0 message to the Hooklib Streamable HTTP MCP endpoint.
   * Returns an array of JSON-RPC response objects (0 for notifications/202, 1 for JSON, 0..N for SSE).
   * @param {any} message
   * @returns {Promise<any[]>}
   */
  async sendRaw(message) {
    if (!this.apiKey) {
      throw new HooklibError(missingApiKeyMessage(), { code: -32001, status: 401 });
    }

    const headers = {
      "content-type": "application/json",
      "accept": "application/json, text/event-stream",
      "authorization": `Bearer ${this.apiKey}`,
      "user-agent": `hooklib-mcp/${VERSION}`,
    };
    if (this.sessionId) {
      headers["mcp-session-id"] = this.sessionId;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let res;
    try {
      res = await this.fetchImpl(this.url, {
        method: "POST",
        headers,
        body: JSON.stringify(message),
        signal: controller.signal,
      });
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new HooklibError(`Request to ${this.url} timed out after ${this.timeoutMs}ms`, { code: -32000 });
      }
      throw new HooklibError(`Failed to reach Hooklib MCP at ${this.url}: ${err?.message || err}`, { code: -32000 });
    } finally {
      clearTimeout(timer);
    }

    const sid = res.headers?.get?.("mcp-session-id");
    if (sid) this.sessionId = sid;

    if (res.status === 202 || res.status === 204) {
      return [];
    }

    const contentType = (res.headers?.get?.("content-type") || "").toLowerCase();
    const text = await res.text();

    if (res.status === 401) {
      let msg = "Unauthorized: check that HOOKLIB_API_KEY is a valid Hooklib key (hk_...) or OAuth token (hla_...).";
      try {
        const parsed = JSON.parse(text);
        if (parsed?.error?.message) msg = `${parsed.error.message} — verify HOOKLIB_API_KEY at https://hooklib.com/app/settings`;
      } catch {}
      throw new HooklibError(msg, { code: -32001, status: 401 });
    }

    if (res.status === 429) {
      const retryAfter = res.headers?.get?.("retry-after") || null;
      let msg = retryAfter ? `Rate limited by Hooklib. Retry after ${retryAfter}s.` : "Rate limited by Hooklib. Retry shortly.";
      try {
        const parsed = JSON.parse(text);
        if (parsed?.error?.message) msg = parsed.error.message;
      } catch {}
      throw new HooklibError(msg, { code: -32029, status: 429, retryAfter });
    }

    if (!res.ok) {
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {}
      if (parsed && parsed.jsonrpc === "2.0" && parsed.error) {
        return [parsed];
      }
      throw new HooklibError(`Hooklib MCP HTTP ${res.status}: ${text.slice(0, 300) || res.statusText}`, {
        code: -32000,
        status: res.status,
      });
    }

    if (!text.trim()) {
      return [];
    }

    if (contentType.includes("text/event-stream")) {
      return parseSsePayloads(text);
    }

    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      throw new HooklibError(`Invalid JSON response from ${this.url}: ${text.slice(0, 200)}`, {
        code: -32700,
        status: res.status,
      });
    }
  }

  /**
   * Send a JSON-RPC request and return its result, throwing HooklibError on JSON-RPC error.
   * @param {string} method
   * @param {Record<string, any>} [params]
   */
  async request(method, params = {}) {
    const id = this._nextId++;
    const responses = await this.sendRaw({ jsonrpc: "2.0", id, method, params });
    const match = responses.find((r) => r && r.id === id) || responses[0];
    if (!match) {
      throw new HooklibError(`Empty response from Hooklib MCP for method ${method}`, { code: -32000 });
    }
    if (match.error) {
      throw new HooklibError(match.error.message || `JSON-RPC error ${match.error.code}`, {
        code: match.error.code ?? -32000,
        data: match.error.data,
      });
    }
    return match.result;
  }

  async initialize() {
    return this.request("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "hooklib-mcp", version: VERSION },
    });
  }

  async ping() {
    return this.request("ping", {});
  }

  async listTools() {
    const res = await this.request("tools/list", {});
    return res.tools || [];
  }

  async callTool(name, args = {}) {
    return this.request("tools/call", { name, arguments: args });
  }
}
