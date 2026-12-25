// Modified from the Cloudflare terminal-workspace browser script. Apache-2.0, see docs/Cloudflare-LICENSE.txt.
import { Terminal } from "/xterm.mjs";
import { FitAddon } from "/addon-fit.mjs";

// tmux handles the mouse, so selecting text for the browser needs a modifier:
// Shift, or Option on macOS.
const terminal = new Terminal({ macOptionClickForcesSelection: true });
const fitAddon = new FitAddon();
terminal.loadAddon(fitAddon);
terminal.open(document.getElementById("terminal"));
const fit = () => {
  const size = fitAddon.proposeDimensions();
  if (!size || !Number.isFinite(size.cols) || !Number.isFinite(size.rows)) return;
  terminal.resize(Math.max(2, Math.min(500, size.cols)), Math.max(1, Math.min(500, size.rows)));
};
fit();

const session = new URLSearchParams(location.search).get("session") ?? "main";
const encoder = new TextEncoder();
const url = new URL("terminal", location.href);
url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
url.searchParams.set("session", session);
url.searchParams.set("cols", terminal.cols);
url.searchParams.set("rows", terminal.rows);

const socket = new WebSocket(url);
socket.binaryType = "arraybuffer";
const send = (data) => {
  if (socket.readyState === WebSocket.OPEN) socket.send(data);
};
const sendSize = () => send(JSON.stringify({ cols: terminal.cols, rows: terminal.rows }));
socket.addEventListener("open", () => {
  terminal.reset();
  sendSize();
  terminal.focus();
});
socket.addEventListener("message", (event) => terminal.write(new Uint8Array(event.data)));
socket.addEventListener("close", () => {
  terminal.options.disableStdin = true;
  document.getElementById("disconnect").hidden = false;
});
// A reusable name cannot prove shell identity. Never retry or replay input automatically.
terminal.onData((data) => send(encoder.encode(data)));
terminal.onResize(sendSize);
addEventListener("resize", fit);
