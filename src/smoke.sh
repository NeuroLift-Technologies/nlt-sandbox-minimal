#!/bin/sh
# Local Docker smoke test. The disposable container has no network or host mounts.
set -eu
docker build -t nlt-sandbox-smoke .
docker run --rm --network none nlt-sandbox-smoke sh -ec '
  test "$PWD" = /workspace
  test -x /usr/local/bin/sandbox-shim
  tmux new-session -d -s main
  tmux new-session -d -s main2
  tmux kill-session -t =main
  if tmux has-session -t =main 2>/dev/null; then exit 1; fi
  tmux has-session -t =main2
  tmux kill-session -t =main2
'
