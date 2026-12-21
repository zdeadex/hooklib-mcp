import { HooklibError, HooklibMcpClient } from "./client.js";

/**
 * Bridge newline-delimited JSON-RPC 2.0 over stdio to the Hooklib Streamable HTTP MCP server.
 * @param {{ input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream, error?: NodeJS.WritableStream, client?: HooklibMcpClient }} [options]
 * @returns {Promise<void>}
 */
export function runStdioBridge({
  input = process.stdin,
  output = process.stdout,
  error = process.stderr,
  client = new HooklibMcpClient(),
} = {}) {
  return new Promise((resolve) => {
    let buffer = "";
    const inflight = new Set();
    let ended = false;

    const writeMsg = (obj) => {
      output.write(JSON.stringify(obj) + "\n");
    };

    const maybeFinish = () => {
      if (ended && inflight.size === 0) {
        resolve();
      }
    };

    const handleLine = async (rawLine) => {
      const line = rawLine.trim();
      if (!line) return;

      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        writeMsg({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error: invalid JSON on stdin" },
        });
        return;
      }

      const hasId = msg && typeof msg === "object" && Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;

      try {
        const responses = await client.sendRaw(msg);
        for (const res of responses) {
          if (res && typeof res === "object") {
            writeMsg(res);
          }
        }
      } catch (err) {
        const code = err instanceof HooklibError ? err.code : -32000;
        const message = err instanceof Error ? err.message : String(err);
        if (hasId) {
          writeMsg({
            jsonrpc: "2.0",
            id: msg.id,
            error: { code, message },
          });
        } else {
          error.write(`[hooklib-mcp] ${message}\n`);
        }
      }
    };

    const dispatchLine = (line) => {
      const p = handleLine(line).finally(() => {
        inflight.delete(p);
        maybeFinish();
      });
      inflight.add(p);
    };

    input.setEncoding("utf8");
    input.on("data", (chunk) => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        dispatchLine(line);
      }
    });

    input.on("end", () => {
      if (buffer.trim()) {
        dispatchLine(buffer);
        buffer = "";
      }
      ended = true;
      maybeFinish();
    });

    input.on("error", (err) => {
      error.write(`[hooklib-mcp] stdin error: ${err?.message || err}\n`);
      ended = true;
      maybeFinish();
    });
  });
}
