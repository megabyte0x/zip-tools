import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { canvasMiddleware } from "./local.mjs";

const host = process.env.HOST || "127.0.0.1";
if (host !== "127.0.0.1") {
  console.error("Refusing to start local Nanocode canvas on non-loopback host:", host);
  process.exit(1);
}

const port = Number(process.env.PORT || 3100);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("Invalid PORT:", process.env.PORT);
  process.exit(1);
}

const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));

function freeLoopbackPort() {
  return new Promise((res, rej) => {
    const probe = net.createServer();
    probe.unref();
    probe.on("error", rej);
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      const chosen = typeof addr === "object" && addr ? addr.port : 0;
      probe.close(() => res(chosen));
    });
  });
}

async function waitForNext(nextPort, child) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Next.js dev server exited early with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${nextPort}/`, { method: "HEAD" });
      if (res.status < 500) return;
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Timed out waiting for Next.js dev server.");
}

const nextPort = await freeLoopbackPort();
const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

const nextChild = spawn(
  pnpmCmd,
  [
    "--filter",
    "@zip-tools/web",
    "exec",
    "next",
    "dev",
    "--turbopack",
    "--hostname",
    "127.0.0.1",
    "--port",
    String(nextPort),
  ],
  {
    cwd: repoRoot,
    env: {
      ...process.env,
      NEXT_PUBLIC_LOCAL_CANVAS: "1",
    },
    stdio: "inherit",
  },
);

const shutdown = (signal) => {
  if (nextChild.exitCode === null) nextChild.kill(signal || "SIGTERM");
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
nextChild.on("exit", (code) => {
  if (code && code !== 0) process.exit(code);
});

const handleCanvas = canvasMiddleware(repoRoot);

const server = http.createServer((req, res) => {
  void handleCanvas(req, res, () => {
    const headers = { ...req.headers, host: `127.0.0.1:${nextPort}` };
    if (headers.origin === `http://127.0.0.1:${port}`) {
      headers.origin = `http://127.0.0.1:${nextPort}`;
    }
    const proxyReq = http.request(
      {
        hostname: "127.0.0.1",
        port: nextPort,
        method: req.method,
        path: req.url,
        headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      }
      res.end("Next.js dev server is unavailable.");
    });
    req.pipe(proxyReq);
  });
});

// Tunnel WebSocket upgrades (Next.js HMR) to the internal dev server.
server.on("upgrade", (req, socket, head) => {
  const upstream = net.connect(nextPort, "127.0.0.1", () => {
    const headerLines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i];
      let value = req.rawHeaders[i + 1];
      if (name.toLowerCase() === "host") value = `127.0.0.1:${nextPort}`;
      if (name.toLowerCase() === "origin" && value === `http://127.0.0.1:${port}`) {
        value = `http://127.0.0.1:${nextPort}`;
      }
      headerLines.push(`${name}: ${value}`);
    }
    upstream.write(`${headerLines.join("\r\n")}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

await waitForNext(nextPort, nextChild);
server.listen(port, "127.0.0.1", () => {
  console.log(`\n  Local Nanocode Canvas ready at http://127.0.0.1:${port}`);
  console.log(`  Loopback-only: /__zip_canvas/* handles ChatGPT sign-in and Nanocode turns.\n`);
});
