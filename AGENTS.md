# Noroshi — AI エージェントへの決まり / Notes for AI agents

Noroshi は Nostr のクライアントです（Expo / React Native ＋ EAS。iPhone・Android・Web・Mac アプリが同じコード。Tor の部品あり）。
くわしい仕様・経緯・作業の決まりは [`CLAUDE.md`](./CLAUDE.md)（とても大きいので、見出しを検索して最後の章から読む）、
変更の記録は [`HISTORY.md`](./HISTORY.md)、コードの地図は [`docs/review/ARCHITECTURE.md`](./docs/review/ARCHITECTURE.md)。

Noroshi is a Nostr client (Expo / React Native + EAS; iPhone, Android, Web and a Mac app share one codebase; includes Tor).
Project docs are written in Japanese. Reply to the user in the user's language.

## このプロジェクトの決まり / Project rules

- 返答はユーザーの言葉で（このリポジトリの持ち主には日本語）。 / Reply in the user's language (Japanese for the maintainer).
- ネイティブのビルド（Xcode・Gradle）は持ち主の Mac で行う。手順は [`docs/notes/handoff-local-build.md`](./docs/notes/handoff-local-build.md)、Android は `scripts/android.sh`。 / Native builds run on the maintainer's Mac.
- 暗号の輸出の申告（`app.json` の `ios.config.usesNonExemptEncryption`）と版の番号（`version`）は、変える前に必ず持ち主に聞く。 / Always ask before changing the export-compliance flag or the version number.
- Android のパッケージ名 `com.matthew.noroshi` と、Zapstore 用 APK の署名の鍵は変えない（[`docs/zapstore.md`](./docs/zapstore.md)）。 / Never change the Android package name or the Zapstore signing key.
- PR を作る前に、変更の内容を持ち主に見せる。 / Show the changes to the maintainer before opening a PR.
- 秘密鍵（nsec）・NWC の接続文字列・API キーを、ログ・コード・Git に入れない。暗号処理を自分で書かない（NDK・nostr-tools など実績のあるライブラリを使う）。 / Never log or commit nsec, NWC strings or API keys; never hand-roll crypto.
- 終わったと言う前に `npm run typecheck`・`npm run lint`・`npm run check:native`・`npm run test:unit` を通す。 / Run these checks before calling a task done.

---

This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
