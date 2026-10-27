# AI Factory engineering rules
- Read the existing CLAUDE.md for product requirements, but this unattended workflow explicitly replaces its manual approval-at-each-phase requirement for small, owner-initiated GitHub issues. Final merge still needs the owner.
- Implement only the issue request; prefer small scoped changes and add regression tests.
- Never edit .github/**, scripts/ai_factory.py, CLAUDE.md, AGENTS.md, package.json, package-lock.json, or any lockfile.
- Never access nsec, NWC credentials, wallets, live keys, or production services.
- Do not publish Nostr events, send payments, deploy, merge, commit or push.
- Use no Bash or external service tools; only project file Read/Edit/Write/Glob/Grep are available.
- Keep existing NDK-based protocol architecture and Expo project conventions.
- Leave changes as working-tree edits for the orchestrator to test and review.
