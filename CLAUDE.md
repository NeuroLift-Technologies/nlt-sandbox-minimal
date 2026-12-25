# CLAUDE.md — nlt-sandbox-minimal

You are working in a NeuroLift Technologies public repository.

**Read first:**
1. Governance contract (machine-readable, ORG-DEV-OTOI-1.0.4):
   https://github.com/NeuroLift-Technologies/.github/blob/main/governance.yaml
2. Agent guide:
   https://github.com/NeuroLift-Technologies/.github/blob/main/AGENTS.md
3. Review format:
   [REVIEW.md](REVIEW.md)
4. Project context: `README.md` (this repo)
5. Active threads: `docs/active-threads.md` (this repo, if present)

**Non-negotiable:** maintainers decide architecture, dependencies, and deployment.
Escalate by opening an Agent Escalation issue. Do not guess.

**Governed by:** ORG-DEV-OTOI-1.0.4

See the [governance principles](https://github.com/NeuroLift-Technologies/.github/blob/main/GOVERNANCE.md) and [JSON contract](https://github.com/NeuroLift-Technologies/.github/blob/main/governance.json). Report vulnerabilities privately under the [security policy](https://github.com/NeuroLift-Technologies/.github/blob/main/SECURITY.md).

## Worker review

Run `npm test` and check `sh src/smoke.sh` with Docker. Keep sandbox routes disabled without a valid secret. Test ownership checks before Durable Object lookup, same-origin WebSocket upgrades, and terminal disconnects. Branch previews have no sandbox access. See the README for live checks and the production approval gate.
