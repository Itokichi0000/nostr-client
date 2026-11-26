# EAS Update の署名と main の守り（準備のメモ）

2026-11-27 の点検（F2）で見つかったことのメモです。**鍵を作る・持つのは持ち主だけ**なので、このリポジトリには証明書も鍵も入れていません。`app.json` も今のままです。手順そのものは README の「外の人に配る前に、本人がすること」の 1〜3 にあり、ここでは足りないところを補います。

### いまの状態

`app.json` の `updates` に `codeSigningCertificate` がないので、アプリは署名のない更新も受け付けます。`.eas/workflows/testflight.yml` は main への push で、点検（typecheck・lint）のあと production の channel に EAS Update を送ります。なので、main に push できる人か、Expo のアカウント・トークンを持つ人なら、全員のアプリに好きな JavaScript を届けられます（秘密鍵・DM・ウォレットにも触れられます）。

### 署名を始める

鍵はネットにつながない場所（自分の Mac の外のディスクなど）で作り、その外には出しません。

```bash
npx expo-updates codesigning:generate --key-output-directory ~/noroshi-keys --certificate-output-directory certs --certificate-validity-duration-years 10 --certificate-common-name "Noroshi"
npx expo-updates codesigning:configure --certificate-input-directory certs --key-input-directory ~/noroshi-keys
```

`configure` は `app.json` に次の 2 つを書きます。中身を確かめてからコミットします。

```json
"updates": {
  "codeSigningCertificate": "./certs/certificate.pem",
  "codeSigningMetadata": { "keyid": "main", "alg": "rsa-v1_5-sha256" }
}
```

- `certs/certificate.pem`（公開の証明書）はコミットしてよいです。`~/noroshi-keys/private-key.pem` は**コミットしない・EAS の環境変数（secrets）にも入れない**でください。入れると、Expo のアカウントが乗っ取られたときに守れません
- 署名を確かめるのはネイティブの側なので、一度ビルドし直して（`npm run testflight`）、新しいビルドを全員に入れてもらうまでは効きません
- 署名したあとの更新は、鍵のある手元から送ります：`npx eas-cli@27.11.0 update --channel production --private-key-path ~/noroshi-keys/private-key.pem`
- `.eas/workflows/testflight.yml` の自動の更新（`update_ios`）は鍵を持たないので、署名を始めたら止めます（ビルドと TestFlight だけにする）。署名を始めたあとのビルドは、署名のない更新を受け付けません

### main を守る（branch protection）

GitHub の Settings → Rules → Rulesets で `main` に「Require a pull request before merging」「Require status checks to pass」「Block force pushes」「Restrict deletions」を付け、Bypass list は空にします（GitHub Actions も入れません）。AI Factory（`.github/workflows/ai-factory.yml`）は PR を作るだけで、main には push しません。この守りがあれば、Actions のトークンが漏れても main は書き換えられません。

<details>
<summary>English</summary>

Prep note for audit finding F2. OTA updates are currently unsigned and `.eas/workflows/testflight.yml` ships them from `main` automatically. The owner should generate an expo-updates code-signing key offline (`npx expo-updates codesigning:generate` / `codesigning:configure`), commit only the certificate plus the `updates.codeSigningCertificate` and `codeSigningMetadata` entries in `app.json`, rebuild, publish signed updates from the machine holding the key, disable the unsigned `update_ios` job, and protect `main` with a ruleset (PRs plus required checks, no force pushes, empty bypass list). No key or certificate is in this repository.

</details>
