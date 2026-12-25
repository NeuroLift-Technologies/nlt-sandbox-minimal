# NLT sandbox with browser terminal

This Worker integrates Cloudflare’s [terminal workspace example](https://github.com/cloudflare/sandbox-sdk/tree/61cac81b53334b314e4a4daf04486b9cee9b65c2/examples/terminal-workspace) with the file and command APIs.

**Protect all routes before public deployment.** Anyone with access can run shell commands, attach to named sessions and delete data. Enforce authentication and sandbox ownership. The browser loads xterm.js from jsDelivr.

With Docker running, run `npm ci` and `npm run dev`. Open [the demo terminal](http://localhost:8787/sandboxes/demo/) using the trailing slash. Set `WORKER_URL=http://localhost:8787` for the examples below.

The terminal and API share `/workspace`. Reopen the same URL to reattach to the default tmux session `main`, or append `?session=build` for another shell. Sessions and files last only while the container survives. The inactivity timeout is ten minutes.

- `GET /sandboxes/demo/terminal` upgrades to a terminal WebSocket.
- `GET /sandboxes/demo/sessions` lists sessions and connected client counts.
- `DELETE /sandboxes/demo/sessions/build` ends the build session.
- `DELETE /sandboxes/demo/execution` destroys the container like `DELETE /sandboxes/demo`.


## Try it

Run a command:

```sh
curl --request POST --header "Content-Type: application/json" \
  --data '{"argv": ["echo", "hello"]}' \
  "$WORKER_URL/sandboxes/demo/exec"
```

Write a file and read it back. File paths are relative to `/workspace`:

```sh
printf 'hello from a file\n' | \
  curl --request PUT --data-binary @- \
  "$WORKER_URL/sandboxes/demo/files/notes.txt"

curl "$WORKER_URL/sandboxes/demo/files/notes.txt"
```

Each name has its own Container. Destroy one:

```sh
curl --request DELETE "$WORKER_URL/sandboxes/demo"
```

The Durable Object remains. The next request starts a fresh Container from the image.

## Before production

This Worker runs any command it receives. Authenticate requests, derive the sandbox name from your user or job, and allow only the commands you intend.

The `Dockerfile` copies the helper that `Files` uses from `docker.io/cloudflare/sandbox`. Keep that tag equal to the installed `@cloudflare/sandbox` version. Replace `FROM alpine` with the base image your work needs.

## Next steps

- [Run a Linux command](https://developers.cloudflare.com/sandbox/get-started/)
- [Files API](https://developers.cloudflare.com/sandbox/reference/files/)
- [Save and restore a sandbox with snapshots](https://developers.cloudflare.com/sandbox/files/save-and-restore-a-workspace/)

## Cloudflare branch previews

Wrangler does not support `scheduling_policy: "durable_object"` in `previews.containers`. PR previews serve a status message at `/` and return HTTP 503 for sandbox routes. Use `npm run dev` with Docker to test the terminal and APIs.
