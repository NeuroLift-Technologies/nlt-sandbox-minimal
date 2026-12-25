// Modified from Cloudflare sandbox-sdk terminal-workspace (Apache-2.0). See docs/Cloudflare-LICENSE.txt.
import { timingSafeEqual } from "node:crypto";
import { Files, SandboxFileError, SandboxProtocolError } from "@cloudflare/sandbox";
import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import { terminalPage } from "./page.js";

const SANDBOX_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const WORKSPACE_DIRECTORY = "/workspace";
const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1_000;

// tmux session names cannot contain "." or ":".
const SESSION_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

const TerminalSize = z.object({
  cols: z.int().min(1).max(500),
  rows: z.int().min(1).max(500),
});

const ExecRequest = z.object({ argv: z.array(z.string()).min(1) });

interface Env {
  SANDBOX_USERS?: string;
  PREVIEW_ONLY?: string;
  SANDBOX: DurableObjectNamespace<Sandbox>;
}

interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export class Sandbox extends DurableObject<Env> {
  readonly files: Files;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const container = this.requireContainer();
    this.files = new Files(container);
    // Each Durable Object instance must set its own timeout; it is not inherited.
    if (container.running) {
      void ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS));
    }
  }

  async writeFile(path: string, contents: ReadableStream<Uint8Array>): Promise<void> {
    await this.ensureRunning();
    await this.files.writeFile(path, contents);
  }

  async readFile(path: string): Promise<Response> {
    await this.ensureRunning();
    return this.files.readFile(path);
  }

  async exec(argv: string[]): Promise<CommandResult> {
    const container = await this.ensureRunning();
    const process = await container.exec(argv, { cwd: WORKSPACE_DIRECTORY });
    const output = await process.output();
    const decoder = new TextDecoder();
    return {
      exitCode: output.exitCode,
      stdout: decoder.decode(output.stdout),
      stderr: decoder.decode(output.stderr),
    };
  }

  async listSessions(): Promise<{ name: string; attachedClients: number }[]> {
    if (!this.requireContainer().running) return [];
    const result = await this.#tmux(["list-sessions", "-F", "#{session_name} #{session_attached}"]);
    // tmux exits 1 when no session exists, because its server is not running.
    if (result.exitCode !== 0) return [];
    return result.stdout
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => {
        const [name, attachedClients] = line.split(" ");
        return { name, attachedClients: Number(attachedClients) };
      });
  }

  // Ends the session's shell and every process in it. Attached terminals close.
  async killSession(session: string): Promise<boolean> {
    if (!this.requireContainer().running) return false;
    // "=" matches the name exactly instead of as a prefix.
    const result = await this.#tmux(["kill-session", "-t", `=${session}`]);
    return result.exitCode === 0;
  }

  async #tmux(args: string[]): Promise<{ exitCode: number; stdout: string }> {
    const process = await this.requireContainer().exec(["tmux", ...args]);
    const output = await process.output();
    return { exitCode: output.exitCode, stdout: new TextDecoder().decode(output.stdout) };
  }

  // Each WebSocket attaches a tmux client to a named session. The session, its shell, and
  // its processes outlive the WebSocket, so a new WebSocket can attach again.
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    const url = new URL(request.url);
    const size = TerminalSize.safeParse({
      cols: Number(url.searchParams.get("cols") ?? 80),
      rows: Number(url.searchParams.get("rows") ?? 24),
    });
    if (!size.success) {
      return new Response("cols and rows must be integers from 1 through 500", { status: 400 });
    }

    const session = url.searchParams.get("session") ?? "main";
    if (!SESSION_NAME_PATTERN.test(session)) {
      return new Response(
        "session must contain 1-63 lowercase letters, digits, or hyphens and start with a letter or digit",
        { status: 400 },
      );
    }

    const container = await this.ensureRunning();

    const abort = new AbortController();
    // -A attaches to the session if it exists, and creates it otherwise.
    const tmuxClient = await container.exec(["tmux", "new-session", "-A", "-s", session], {
      pty: size.data,
      env: { TERM: "xterm-256color" },
      cwd: WORKSPACE_DIRECTORY,
      signal: abort.signal,
    });
    if (tmuxClient.stdin === null || tmuxClient.stdout === null) {
      abort.abort();
      throw new Error("exec() did not return the terminal streams");
    }

    const [client, server] = Object.values(new WebSocketPair());
    // Binary messages arrive as Blob unless the socket asks for ArrayBuffer.
    server.binaryType = "arraybuffer";
    // A hibernating WebSocket would discard the tmux client's process handle.
    // An accepted one keeps this instance, and the handle, in memory.
    server.accept();
    bridge(server, tmuxClient, tmuxClient.stdin, tmuxClient.stdout, abort);
    return new Response(null, { status: 101, webSocket: client });
  }

  async destroy(): Promise<void> {
    const container = this.requireContainer();
    if (container.running) await container.destroy();
  }

  private async ensureRunning(): Promise<Container> {
    const container = this.requireContainer();
    if (!container.running) {
      container.start({
        image: container.images.sandbox,
        instance: "lite",
        enableInternet: false,
      });
      await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
    }
    return container;
  }

  private requireContainer(): Container {
    const container = this.ctx.container;
    if (container === undefined) {
      throw new Error("Container attachment is unavailable");
    }
    return container;
  }
}

// Each principal gets a separate Durable Object namespace prefix, even for identical URL names.
const Users = z.record(z.string().regex(SANDBOX_NAME_PATTERN), z.object({
  password: z.string().regex(/^[a-f0-9]{64}$/),
  sandboxes: z.array(z.string().regex(SANDBOX_NAME_PATTERN)),
}));

function authenticate(request: Request, env: Env, sandbox: string): Response | string {
  let users: z.infer<typeof Users>;
  try {
    users = Users.parse(JSON.parse(env.SANDBOX_USERS ?? ""));
  } catch {
    return new Response("Sandbox access disabled", { status: 503 });
  }
  const challenge = new Response("Authentication required", {
    status: 401, headers: { "WWW-Authenticate": 'Basic realm="Sandbox"' },
  });
  const basic = request.headers.get("Authorization")?.match(/^Basic (.+)$/i);
  if (!basic) return challenge;
  let credentials: string;
  try {
    credentials = atob(basic[1]);
  } catch {
    return challenge;
  }
  const [name, password, extra] = credentials.split(":");
  if (extra !== undefined || !Object.hasOwn(users, name) || !/^[a-f0-9]{64}$/.test(password ?? "")) {
    return challenge;
  }
  const encoder = new TextEncoder();
  const user = users[name];
  if (!timingSafeEqual(encoder.encode(password), encoder.encode(user.password))) {
    return challenge;
  }
  if (!user.sandboxes.includes(sandbox)) return new Response("Forbidden", { status: 403 });
  return name + ":" + sandbox;
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/favicon.ico" && (request.method === "GET" || request.method === "HEAD")) {
      return new Response(null, { status: 204, headers: { "Cache-Control": "public, max-age=86400" } });
    }

    const preview = env.PREVIEW_ONLY === "true";
    const message = "Worker preview only. Terminal and sandbox APIs require a Docker-backed environment.";
    if (preview && url.pathname === "/") return new Response(message);

    const match = /^\/sandboxes\/([^/]+)(\/exec|\/files(\/.+)|\/|\/terminal|\/execution|\/sessions(?:\/([^/]+))?)?$/.exec(url.pathname);
    if (match === null) return new Response("Not found", { status: 404 });
    if (preview) return new Response(message, { status: 503 });

    const sandboxName = match[1];
    if (!SANDBOX_NAME_PATTERN.test(sandboxName)) {
      return new Response(
        "sandbox name must contain 1-63 lowercase letters, digits, or hyphens and start with a letter or digit",
        { status: 400 },
      );
    }

    const identity = authenticate(request, env, sandboxName);
    if (identity instanceof Response) return identity;
    const origin = request.headers.get("Origin");
    if ((origin !== null && origin !== url.origin) || request.headers.get("Sec-Fetch-Site") === "cross-site") {
      return new Response("Forbidden", { status: 403 });
    }

    const resource = match[2]?.slice(1).split("/")[0];
    const session = match[4];
    if (session !== undefined && (resource !== "sessions" || !SESSION_NAME_PATTERN.test(session))) {
      return new Response("Not found", { status: 404 });
    }

    if (resource === "" && request.method === "GET") {
      return new Response(terminalPage, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
        },
      });
    }

    const sandbox = env.SANDBOX.getByName(identity);
    const filePath = match[3] === undefined ? undefined : workspacePath(match[3]);
    if (match[3] !== undefined && filePath === undefined) {
      return new Response("Invalid file path", { status: 400 });
    }
    try {
      if (resource === "terminal" && request.method === "GET") {
        if (origin !== url.origin) return new Response("Forbidden", { status: 403 });
        const upgrade = new Request(request);
        upgrade.headers.delete("Authorization");
        upgrade.headers.delete("Cookie");
        return await sandbox.fetch(upgrade);
      }
      if (resource === "sessions" && session === undefined && request.method === "GET") {
        return Response.json(await sandbox.listSessions());
      }
      if (resource === "sessions" && session !== undefined && request.method === "DELETE") {
        return (await sandbox.killSession(session))
          ? new Response(null, { status: 204 })
          : new Response("Session not found", { status: 404 });
      }
      if (resource === "exec" && request.method === "POST") {
        const { argv } = ExecRequest.parse(await request.json());
        return Response.json(await sandbox.exec(argv));
      }
      if (filePath !== undefined && request.method === "PUT") {
        if (request.body === null) {
          return new Response("Request body is required", { status: 400 });
        }
        await sandbox.writeFile(filePath, request.body);
        return new Response(null, { status: 204 });
      }
      if (filePath !== undefined && request.method === "GET") {
        const file = await sandbox.readFile(filePath);
        const response = new Response(file.body, file);
        response.headers.set("Content-Disposition", "attachment");
        response.headers.set("Content-Type", "application/octet-stream");
        response.headers.set("X-Content-Type-Options", "nosniff");
        return response;
      }
      if ((resource === undefined || resource === "execution") && request.method === "DELETE") {
        await sandbox.destroy();
        return new Response(null, { status: 204 });
      }
      return new Response("Method not allowed", { status: 405 });
    } catch (cause) {
      if (cause instanceof SyntaxError || cause instanceof z.ZodError) {
        return new Response('Body must be JSON such as {"argv": ["ls", "-la"]}', { status: 400 });
      }
      console.error({
        event: "sandbox.request.failed",
        sandboxName,
        path: url.pathname,
        error: describeError(cause),
      });
      return errorResponse(cause);
    }
  },
} satisfies ExportedHandler<Env>;

// Files follows Linux path rules and enforces no policy, so the Worker keeps paths in /workspace.
function workspacePath(routePath: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(routePath);
  } catch {
    return undefined;
  }
  const segments = decoded.split("/").slice(1);
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return undefined;
  }
  return `${WORKSPACE_DIRECTORY}/${segments.join("/")}`;
}

// Structured logs drop an Error's message and stack because they are not enumerable.
function describeError(cause: unknown): string {
  return cause instanceof Error && cause.stack !== undefined ? cause.stack : String(cause);
}

function errorResponse(cause: unknown): Response {
  if (SandboxFileError.is(cause)) {
    if (cause.code === "ENOENT") return new Response("No such file or directory", { status: 404 });
    if (cause.code === "EACCES" || cause.code === "EPERM") {
      return new Response("Permission denied", { status: 403 });
    }
    return new Response("File operation failed", { status: 500 });
  }
  if (SandboxProtocolError.is(cause)) {
    return new Response("Sandbox file protocol failed", { status: 500 });
  }
  return new Response("Sandbox request failed", { status: 500 });
}

// Binary messages are keystrokes. Text messages are resize requests.
function bridge(
  server: WebSocket,
  client: ExecProcess,
  stdin: WritableStream<Uint8Array>,
  stdout: ReadableStream<Uint8Array>,
  abort: AbortController,
): void {
  const input = stdin.getWriter();
  let exited = false;
  const markExited = () => {
    exited = true;
  };
  client.exitCode.then(markExited, markExited);
  // Aborting exec() sends SIGKILL to the tmux client. The session keeps running for the next
  // WebSocket. Signalling a client that already exited records an internal error, so stop
  // only a running one.
  const stop = () => {
    if (!exited) abort.abort();
  };

  // A listener that throws closes the socket without running "close", which would leave
  // the client running. Neither listener throws.
  server.addEventListener("message", (event) => {
    if (event.data instanceof ArrayBuffer) {
      input.write(new Uint8Array(event.data)).catch(() => {
        if (abort.signal.aborted) return;
        stop();
        server.close(1011, "Terminal input failed");
      });
      return;
    }
    const size = parseSize(event.data);
    if (size !== undefined) client.resize(size.cols, size.rows);
  });
  server.addEventListener("close", stop);
  server.addEventListener("error", stop);

  void (async () => {
    try {
      // PTY output passes through unchanged. The browser is the terminal emulator.
      for await (const chunk of stdout) server.send(chunk);
      // The tmux client exits when its session ends or it detaches. Either way, do not reconnect.
      const code = await client.exitCode;
      if (!abort.signal.aborted) server.close(1000, `Terminal closed with code ${code}`);
    } catch (cause) {
      if (abort.signal.aborted) return;
      console.error({ event: "terminal.output.failed", error: describeError(cause) });
      stop();
      server.close(1011, "Terminal output failed");
    }
  })();
}

function parseSize(message: string): z.infer<typeof TerminalSize> | undefined {
  try {
    const size = TerminalSize.safeParse(JSON.parse(message));
    return size.success ? size.data : undefined;
  } catch {
    return undefined;
  }
}
