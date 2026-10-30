# Noroshi Collaboration / Media Review / Huddle 実装仕様

更新: 2026-10-30。Buzzの共同ドキュメント・ファイル共有・スレッド・リアクション・動画コメント・音声Huddle・AI参加を、Noroshiの既存Expo/React Native/NDK構成へ取り込むための段階的な仕様。

**進捗の定義**: このブランチで実装したのは、NIP-29グループの返信（kind 9/eタグ）、リアクション（kind 7/hタグ）、画像・動画のBlossom添付（NIP-92 imeta）、動画の再生時刻付きコメント（独自 video-t タグ）のクライアント側変更のみ。リレー・端末での動作試験は未実施。**Canvas共同編集、汎用ファイル添付、Huddle通話、AI音声参加は未実装。**

## 1. 現状と方針

- 既存: src/nostr/groups29.ts、src/app/group/[id].tsx、src/lib/upload.ts、src/components/compose/Attachments.tsx、src/components/note/VideoPlayer.tsx、src/components/note/NoteContent.tsx。
- 同じグループIDでもリレーごとに実体が違う。全識別子は (relay URL, group id) で扱い、権限判断は常に対象リレーに委ねる。
- NIP-29のhタグをすべてのグループ内ユーザーイベントにつける。グループ向けイベントは当該リレーにだけ送る。各リレーのsupported_kindsを読み、未対応kindはUIで隠す。
- 一般投稿、通常DM、NIP-17、既存メディアアップロードを壊さない。
- データや鍵をログ出力しない。署名には既存NDKサイナーを利用。自己署名検証と不正イベントの破棄を継続。
- **NIP-29のprivate/closedは暗号化ではない**。Blossom URLを推測・取得されたら、媒体は公開されうる。公開アップロード時には常に警告。非公開ファイルは別途ファイル本体を暗号化し、鍵配布と失効を設計してから提供する。

## 2. Phase A — グループのメディア・返信・リアクション

今ブランチで変更したコード:
- src/nostr/groups29.ts: GROUP_REACTION(7)の購読/署名/送信、kind9の返信・添付拡張。NIP-29 hタグ、previous、NIP-25 e/p/k、NIP-92 imeta。
- src/app/group/[id].tsx: グループの返信選択、いいね、添付ピッカー、アップロード進行、表示、公開Blossomの注意。
- VideoPlayer / NoteContent: 再生中「この場面にコメント」から秒単位の再生位置を取得。返信のkind9イベントに ["video-t",秒文字列] と ["video",URL] を追加するNoroshi独自拡張。外部クライアントでは時間指定UIは出なくても通常返信を読める。

次のチェック:
1. 通常のテキスト/返信/いいねが1つのNIP-29リレーにだけ届く。グループを横断しない。
2. 他クライアントでkind9の返信とkind7が読み取れる。
3. 複数画像/動画をアップロードでき、 imeta と URL を送れる。途中の失敗は再試行でき、送信ボタンは停止する。
4. 動画を停止させずにコメント時刻を引用でき、スレッドのeタグと同じ返信先に紐付く。
5. モバイルのキーボード / iOS / Android / Webで、サイズが崩れず連続送信や二重送信が起きない。
6. センシティブファイルやDMでBlossomのプライバシー保護を誤認させない。
7. リレーがkind7を拒否した場合はエラー表示し、既存チャットは使える。

## 3. Phase B — ファイル共有（汎用文書）

- expo-document-pickerを **SDK 57に適合するバージョンで** `npx expo install expo-document-picker` から導入し、Expo development buildを再生成。ネイティブなしのWebはブラウザのFile APIを使用。
- アップロードには既存のBUD-02 Blossom認証/sha256を再利用。NIP-94 kind1063をグループへ投稿する場合は hタグと対応リレーがkind1063を許容するかチェック。拒否するリレーにはkind9でURL + MIME + size + SHA256付き参照を投稿するフォールバック。
- MIME allowlist、上限サイズ（当面50MB）、ドラッグ&ドロップ、アップロード中止、削除はユーザーにできる範囲で明示。URLだけでは削除・アクセス制御にならない。
- 「この部屋だけ」は公開Blossomでは**実現しない**。別途暗号化を採用するまで機密文書のアップロードを禁止/警告。
- NIP-94の暗号化を仮定しない。暗号化メディアには別途キー配布の仕様が必要。

## 4. Phase C — Canvas（複数人リアルタイム共同編集）

- エディタ本体: WebではTiptap/ProseMirror + Yjs。React NativeではWebView共有エディタまたはネイティブ向けYjsバインディングを比較し、Expoの制約を実機で確認。いずれも同一Y.Doc更新を送受信する。
- 文書識別子: relayURL + groupID + documentUUID。**公開鍵ではなく**、グループの所属・管理権限をサーバーが継続検証する。
- リアルタイム同期: 独立した認証付きYjs WebSocketサービス。メンバーはNostrのNIP-98チャレンジ/署名で本人確認。サーバーはグループリレーの所属を検証して接続許可。グループから除外後は接続を閉じ、再接続を拒否。
- 永続化: 差分更新ログ + 定期スナップショット + バックアップ。タイトル等の発見用メタデータのみNIP-29グループ内イベントとして投稿。共同編集内容全体をkind9で垂れ流さない。
- コンフリクト/オフライン: Yjs CRDTで再接続時にマージ。巨大履歴の圧縮、重複削除、破損時の回復、変更履歴を実装。
- 権限: read/edit/admin、作成・改名・削除、部外者のリンクからのアクセス禁止。非公開データのE2EEは別フェーズとして明示（同期サーバーから内容が見える構成はE2EEではない）。
- UI: 部屋内「Canvas」タブ、文書一覧、参加中アバター、カーソル、編集者表示、衝突のない自動保存、復元画面。

## 5. Phase D — Huddle音声チャット

標準ルートはNIP-29のLiveKit拡張:
1. kind39000のライブ対応タグ ["livekit"] を確認。認証先は relay URL のHTTP(S)対応URL + `/.well-known/nip29/livekit/<group-id>`。
2. NIP-98 kind27235でその正確なURLへアクセスする認証イベントをNDK署名者で署名。リレーは所属/権限/失効を検証して短命LiveKit JWTとLiveKit URLを返す。トークンに秘密鍵は含めない。
3. Expo 57に対応した @livekit/react-native, @livekit/react-native-expo-plugin, @livekit/react-native-webrtc, @config-plugins/react-native-webrtc, livekit-client を導入。SDKの公式Expo手順に従って設定し**開発ビルド必須**。Expo Goでは動作を期待しない。
4. 入室/退出、マイクON/OFF、スピーカー切替、ミュート、音声デバイス権限、接続断・復帰、参加者一覧を実装。退出時トラックを解放。
5. グループイベントkind39004（リレー署名・dタグ）を購読し、現在参加中の人を表示。未対応リレーには人数/参加状態の断定をしない。
6. 録音は**デフォルト無効**。全員に録音中の表示と同意取得、保管期間、削除を整えてから別リリースで提供。LiveKitの存在と自動的なE2EEは同義ではない。

運用上: LiveKit Cloudまたは自己ホスト + 信頼できるJWT発行サービス/対応NIP-29リレーが必要。**公開NIP-29リレーが必ずHuddle対応とは限らない**。

## 6. Phase E — AIエージェントのHuddle参加

- AIはbot用に独立したNostr公開鍵と、アクセス対象グループ限定のロールを持たせる。一般ユーザーのnsecをAIに渡さない。
- LiveKit Agentsで音声入出力、音声認識、モデル推論、合成音声を連携。AI参加は明示的な招待/承認で実行し、画面に常にAIバッジ表示。
- モデルに渡す会話データ・録音・保存/学習用途を明示し、既定は外部保存なし。AIが退出したらストリーミングを停止。
- 会話の発言者、AIに許可するツール、外部サイト/個人情報の参照権限を限定。ツール実行は原則ユーザー確認制。
- ステータス: 参加可能 / 接続中 / 聞いている / 発言中 / 退出。音声入出力失敗時は自動退出できる。
- テスト: Botの二重参加、権限失効、無関係グループへの誤参加、意図しない常時マイク入力、音声情報漏洩がないこと。

## 7. 共通受け入れテストと運用

- `npm run typecheck` と `npm run lint` が通る。これらはGitHubコネクタ操作のみの本ブランチでは**未実施**。
- 短命テスト鍵・ローカルリレーを使用し、本番の秘密鍵やNWC文字列をCIに保存しない。
- iOS/Android/Webのそれぞれで、ログイン署名方式、オンオフライン、グループ入退室、権限失効、メディア失敗、画面切替、録音拒否を確認。
- 機能フラグを段階別に設け、サーバー未接続・ネイティブSDK未導入時はUIを無効にして明確な理由を表示。
- 大型のSDKやサーバー導入はフェーズごとにPRを分ける。すべてをひとつの未検証コミットとしてmainに入れない。

公式仕様:
- NIP-29: https://github.com/nostr-protocol/nips/blob/master/29.md
- NIP-25: https://github.com/nostr-protocol/nips/blob/master/25.md
- NIP-94: https://github.com/nostr-protocol/nips/blob/master/94.md
- NIP-98: https://github.com/nostr-protocol/nips/blob/master/98.md
- Expo Video SDK57: https://docs.expo.dev/versions/v57.0.0/sdk/video/
- LiveKit Expo: https://docs.livekit.io/transport/sdk-platforms/expo/
