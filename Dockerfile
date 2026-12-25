# Modified from Cloudflare sandbox-sdk terminal-workspace (Apache-2.0). See docs/Cloudflare-LICENSE.txt.
# The donor image ships the shim that @cloudflare/sandbox runs in the container.
# Keep its tag equal to the installed @cloudflare/sandbox version.
ARG SANDBOX_TOOLS_IMAGE=docker.io/cloudflare/sandbox:1.0.3
FROM ${SANDBOX_TOOLS_IMAGE} AS sandbox-tools

FROM alpine:3.24
COPY --from=sandbox-tools /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
RUN apk add --no-cache tmux
# Scroll back with the mouse wheel, and keep more history for reattached terminals.
RUN printf 'set -g mouse on\nset -g history-limit 50000\n' >/etc/tmux.conf
WORKDIR /workspace
CMD ["sleep", "infinity"]
