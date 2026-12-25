# NLT sandbox with browser terminal

This Worker integrates Cloudflare’s [terminal workspace example](https://github.com/cloudflare/sandbox-sdk/tree/61cac81b53334b314e4a4daf04486b9cee9b65c2/examples/terminal-workspace) with the file and command APIs.

## Local setup

Sandbox routes return HTTP 503 until a valid `SANDBOX_USERS` secret is configured. For local testing use Node 24, npm and Docker. In a fresh checkout, create an ignored `.dev.vars` file with one random password. The command refuses to overwrite an existing file.

```sh
npm ci
node --input-type=module <<'JS'
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
const users = { alice: { password: randomBytes(32).toString("hex"), sandboxes: ["demo"] } };
writeFileSync(".dev.vars", "SANDBOX_USERS='" + JSON.stringify(users) + "'\n", { flag: "wx", mode: 0o600 });
JS
npm run dev
```

Sign in as `alice` using the password in `.dev.vars`. Never commit or share that file. Open [the demo terminal](http://localhost:8787/sandboxes/demo/) using the trailing slash. Set `WORKER_URL=http://localhost:8787` for the examples below.

The terminal and API share `/workspace`. Reopen the same URL to reattach to the default tmux session `main`, or append `?session=build` for another shell. Sessions and files last only while the container survives. The inactivity timeout is ten minutes. Disconnecting stops all input. The browser never automatically reattaches by name. Choosing to reopen a name can create a new shell or connect to a replacement. Verify the session before entering commands.

- `GET /sandboxes/demo/terminal` upgrades to a terminal WebSocket.
- `GET /sandboxes/demo/sessions` lists sessions and connected client counts.
- `DELETE /sandboxes/demo/sessions/build` ends the build session.
- `DELETE /sandboxes/demo/execution` destroys the container like `DELETE /sandboxes/demo`.


## Try it

Each curl invocation prompts for the password. Run a command:

```sh
curl --user alice --request POST --header "Content-Type: application/json" \
  --data '{"argv": ["echo", "hello"]}' \
  "$WORKER_URL/sandboxes/demo/exec"
```

Write a file and read it back. File paths are relative to `/workspace`:

```sh
printf 'hello from a file\n' | \
  curl --user alice --request PUT --data-binary @- \
  "$WORKER_URL/sandboxes/demo/files/notes.txt"

curl --user alice "$WORKER_URL/sandboxes/demo/files/notes.txt"
```

Each name has its own Container. Destroy one:

```sh
curl --user alice --request DELETE "$WORKER_URL/sandboxes/demo"
```

The Durable Object remains. The next request starts a fresh Container from the image.

## Before production

**Production activation requires maintainer approval.** The proposed access model uses HTTP Basic over HTTPS with unique random 64-character lowercase hexadecimal passwords. Use loopback HTTP only for local testing. Store the JSON mapping in a Worker secret, never in Wrangler configuration. Every sandbox route checks the authenticated user’s allowlist. Durable Object names use `user:sandbox`, so two users with the same sandbox label have separate files and sessions. Existing unprefixed sandboxes are not migrated. Never recycle usernames. Keys must follow the sandbox naming rules.

Authorized users have full shell and deletion rights within their sandbox. Browser upgrades must carry a matching Origin and credentials. Rotating credentials blocks new requests but does not terminate existing sockets. Destroy affected containers for immediate session termination. Review credential lifecycle, rate limiting and access policy before activation.

## Verification and attribution

Run `npm test` for TypeScript and mocked route, browser and stream tests. Run `sh src/smoke.sh` for the Docker image and tmux lifecycle. Run `npx wrangler deploy --dry-run --containers-rollout none` to validate bundling separately. To check a live session locally, create a file in the terminal, reload, confirm the file and shell persist, then end the session and check the disconnect warning.

The Worker, terminal client and Dockerfile adapt the linked Cloudflare example under [Apache 2.0](docs/Cloudflare-LICENSE.txt). Wrangler runs `src/assets.mjs` to serve pinned xterm modules, CSS and their MIT notices from the same origin.

The `Dockerfile` copies the helper that `Files` uses from `docker.io/cloudflare/sandbox`. Keep that tag equal to the installed `@cloudflare/sandbox` version. Replace `FROM alpine` with the base image your work needs.

## Next steps

- [Run a Linux command](https://developers.cloudflare.com/sandbox/get-started/)
- [Files API](https://developers.cloudflare.com/sandbox/reference/files/)
- [Save and restore a sandbox with snapshots](https://developers.cloudflare.com/sandbox/files/save-and-restore-a-workspace/)

## Cloudflare branch previews

Wrangler does not support `scheduling_policy: "durable_object"` in `previews.containers`. PR previews serve a status message at `/` and return HTTP 503 for sandbox routes. Use `npm run dev` with Docker to test the terminal and APIs.
