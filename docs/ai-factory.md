# Noroshi AI Factory setup

This workflow is submitted on a separate branch and is NOT live until this PR is merged.

1. Go to repository Settings > Secrets and variables > Actions > Secrets.
2. Create `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`. **Never paste keys into issues or chat.** API billing applies.
3. Under Settings > Actions > General allow GitHub Actions to create pull requests.
4. Merge this setup PR only after verifying permissions and reviewing the scripts.
5. Create an issue yourself, for example "Improve the empty state appearance of the home feed without changing its behavior". Add the label `ai-build` (create it first if absent), or run the AI Factory workflow manually with an issue number.
6. Watch Actions; the generated PR is never auto-merged. Test the app and inspect the diff before approval.

The workflow is owner-gated to Itokichi0000 and rejects issues created by others.
Claude builds; Codex reviews read-only; Claude gets up to two fix rounds.
Tests: `npm run lint` and `npm run typecheck`; E2E is available but intentionally not included in the initial 65-minute workflow until performance is benchmarked.
The AI cannot edit workflow/agent instructions or package manifests. Tests and dependency installation receive no API keys. The agent CLI processes require keys, so use only trusted private repositories and periodically rotate credentials.
Costs: up to 3 Claude sessions (each with a per-session CLI budget) plus up to 3 Codex runs and GitHub Actions minutes. Set provider-side spend limits.
A passing AI review is not proof of correctness or security. No autonomous payments, signing, merge or production deployment.
