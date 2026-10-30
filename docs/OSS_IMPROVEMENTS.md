# OSS-informed Noroshi improvements — 2026-10-30

## Status

PR #40 was merged at the owner's request. This follow-up is a **draft**, not a tested production release. It adds group UX and consent-based YouTube playback. It does **not** implement synchronized watch parties, Canvas, Huddle, or AI voice participants.

## Sources inspected

| Project | Inspected source | License at review | Applied pattern |
| --- | --- | --- | --- |
| noStrudel | `hzrd149/nostrudel@d2b85f1046bbfbd4b5795323fc310f660b610da1`, `src/components/content/links/youtube.tsx` | Repository declares MIT | Opt-in YouTube embeds; no-cookie embed origin; preserve external-open fallback |
| Flotilla | `coracle-social/flotilla@10cf8244e3d21d98c5281add0b4655bdbcb97639`, `src/app/features/access.ts`, README | Repository declares MIT | Separate room-list persistence from relay admission; explicit access state; thread-focused room UX |

These are behavior/design references, **not copied source files**. Noroshi helpers and components are original implementations. No upstream dependencies, logos, keys, or source files were vendored. Before future copying, inspect file-level provenance and preserve every applicable notice; a repository-level license alone does not establish the license of every embedded snippet.

Primary references:
- https://github.com/hzrd149/nostrudel/blob/d2b85f1046bbfbd4b5795323fc310f660b610da1/src/components/content/links/youtube.tsx
- https://github.com/coracle-social/flotilla/blob/10cf8244e3d21d98c5281add0b4655bdbcb97639/src/app/features/access.ts
- https://github.com/nostr-protocol/nips/blob/master/29.md
- https://github.com/nostr-protocol/nips/blob/master/25.md
- https://developers.google.com/youtube/iframe_api_reference
- https://docs.expo.dev/versions/v57.0.0/

## Implemented in this follow-up

- Group-only conversation/thread view, restricted to already-loaded history. Missing or muted parents do not leak their text through reply previews.
- Relay-signed member/admin lists, not kind 10009 saved-room entries, govern the UI's membership status. The relay remains authoritative for authorization.
- Deduplicate likes by author and emoji, exclude muted accounts, reject ambiguous/wrong group tags and mismatched reaction target author/kind.
- Synchronous in-flight guards for messages and likes; preserve a failed draft; reset conversation-local state on account/room changes.
- Explicit warning **before** every public Blossom upload, including the fact that uploading begins when files are selected rather than when a message is sent.
- Parse official YouTube video URLs with strict host/ID validation, bounded timestamps, and canonical URLs without tracking query parameters.
- Web: click-to-load cross-origin YouTube iframe, no remote thumbnail or YouTube script before consent. The provider's scripts do not run in the Noroshi document. Only `frame-src` is expanded to the exact no-cookie host; `script-src 'self'` remains unchanged.
- Native: an explicit external YouTube link. No uninstalled WebView import and no new native dependency.
- Guard malformed video timestamp labels; preserve zero-second comments.

## YouTube: what is NOT implemented

This PR is **individual playback inside a shared conversation**, not synchronized playback. Each person controls their own player. Native iPhone/Android builds open YouTube externally. Web embeds may still be blocked by the video owner's settings, region, age restrictions, or browser policy. Actual YouTube/network and iOS/Android device tests have not run.

A synchronized watch party must be a separate, tested feature:
1. Explicitly join a session; identify it by `(relay, group, session event id)`. No automatic YouTube connection on receiving a message.
2. A signed host identity controls play/pause/seek; validate membership, session reference, sequence numbers, expiry, replay/clock skew and room identity.
3. Use the official IFrame Player API for playback state and seek operations. Isolate any third-party script from Nostr signing/key storage, and authenticate parent/child messaging origins and message schemas.
4. Resynchronize late joiners and reconnects; tolerate ads/buffering; never promise frame-exact sync. No per-second Nostr signing loop.
5. Preserve player controls/branding and autoplay restrictions. Do not download, proxy or re-stream YouTube media.
6. Validate Expo-compatible native WebView integration separately, with a new device build; do not imply the external-open fallback synchronizes.

## Verification performed

- Node v22.16.0: `node --experimental-strip-types --test scripts/test-group-collaboration.mjs` — **31 passed, 0 failed**.
- TypeScript 5.8.3: isolated `--strict --noEmit --target ES2023 --module ESNext --lib ES2023,DOM` check of the two pure helper modules — passed. The app declares TypeScript ~6.0.3; this is not the full app's type check.
- Syntax transpilation of the six added/modified TS/TSX files — passed (not dependency/type integration validation).

Not performed: repository-wide `npm run typecheck`, `npm run lint`, Expo export, actual relay interoperability, rendered UI/browser tests, real YouTube playback and native-device tests. Full repository dependencies were not available in the execution container; no passing result is asserted for these checks.

## Acceptance gates before merge

- Run the full type check, lint, web build and the above unit tests.
- Verify public/open, closed/pending and private groups against a real NIP-29 relay; check membership revocation, signer cancellation, reconnects and account switching.
- Test long threads, filtered/muted parents, repeated likes and concurrent uploads.
- In the web Network panel, verify no request to YouTube for a lone video link until consent; then test playback, close/unmount, error fallback and timestamps on Safari/Chrome.
- Confirm the minimum iframe viewport, keyboard layout and tap targets on small screens.
- Verify existing uploaded-video comments and ordinary timeline/DM rendering are unaffected.

## Next priorities (not background jobs)

1. CI/type/lint and real relay tests for the merged #40 code and this follow-up.
2. Signed synchronized YouTube sessions, as specified above.
3. Per-room mute/unread state, membership management and thread pagination, taking Flotilla as a reference and preserving Noroshi's own UI.
4. Canvas/Huddle/AI participation only after server, authorization and privacy requirements are tested.
