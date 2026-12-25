# PR #1 maintainer decisions

Codex recorded this escalation during review on 2026-12-25. Status is open. No production approval is implied.

- Confirm whether to accept the proposed per-user secrets and isolated names or require an organization identity provider. Sandbox access remains disabled by default. Existing unprefixed sandboxes are inaccessible through the new routes.
- Review the pinned xterm packages and explicit reopen behavior. A lost WebSocket never silently binds input to a replacement shell.
- Decide whether to split governance into a separate PR and how to handle the original Codex commit 3e29550, which lacks the required prefix. A compliant squash title is an option if permitted. No history was rewritten.
- Verify live authentication, PTY sizing and disconnect behavior before authorizing deployment.
