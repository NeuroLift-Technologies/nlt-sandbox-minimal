// Modified from Cloudflare sandbox-sdk terminal-workspace (Apache-2.0). See docs/Cloudflare-LICENSE.txt.
export const terminalPage = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Sandbox terminal</title>
    <link rel="stylesheet" href="/xterm.css" />
    <style>
      html, body, #terminal { height: 100%; margin: 0; background: #000; }
      #disconnect { position: fixed; inset: 0 0 auto; z-index: 10; background: white; padding: 1rem; }
    </style>
  </head>
  <body>
    <div id="terminal"></div>
    <div hidden id="disconnect" role="alert">Disconnected. The original shell may have ended.
      <a href="">Open by name (may create or attach to a different shell)</a>
    </div>
    <script type="module" src="/terminal.js"></script>
  </body>
</html>`;
