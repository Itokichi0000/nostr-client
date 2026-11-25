// 設定の中を探す（Amethyst・細かい動き（書く））。設定の一覧の上の欄に打つと、まとまりの名前・ひとことの説明と、
// その中の主なスイッチ・項目の名前で絞り込む。押すとそのまとまりを開く
import { router } from "expo-router";
import { useMemo, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";

import type { IconName } from "@/components/icons/Icon";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { getLang, t } from "@/i18n";
import { PLAY_FEATURES } from "@/lib/play/features";
import { Card, Row } from "./parts";

export type SettingsSectionInfo = {
  id: string;
  title: string;
  icon: IconName;
  /** 行の頭の四角の色（まとまりごとに変えて、見分けやすくする） */
  color: string;
  /** 探すときに使う、ひとことの説明（一覧には出さない） */
  hint: string;
};

/**
 * まとまりの中の主な項目の名前（settings.tsx の SECTIONS の id ごと）。設定を足したら、ここにも名前を足す
 * （打ちそうな言いかえ・前の名前も入れる。画面に出す文と同じでなくてよい）
 */
export const SETTING_KEYWORDS: Record<string, string[]> = {
  look: ["テーマ", "ライト", "ダーク", "ダークモード", "端末に合わせる", "画面の明るさ", "色と投稿の見た目", "メインの色", "アクセントの色", "色", "投稿の見た目", "投稿の並べ方", "投稿のボタン", "区切り線のリスト", "カード", "プロフィールの形", "列の幅", "元の幅に戻す", "文字の大きさ", "文字サイズ", "フォント", "明るさ", "言語", "表示する言葉", "日本語", "English", "Language", "翻訳", "翻訳する", "自動で訳す", "Translate"], // i18n-ignore
  display: ["表示", "ワンタップで付けるリアクション", "＋ の長押しで送るもの", "いつものリアクション", "ハートで付けるスタンプ", "リンクのプレビュー", "足あとを残す", "Kemuri を見たことを知らせる", "フォローの TL に返信も出す", "返信を隠す", "画像を押すまで読まない", "動画を押すまで読まない", "通信を減らす", "ギガ"], // i18n-ignore
  posting: ["投稿を 5 秒待ってから上げる", "送信の取り消し", "取り消す", "書き直しの出し方", "編集として出す", "消して出し直す", "下書きをほかの端末とそろえる", "アプリの名前を付ける", "投稿にアプリの名前（Noroshi）を付ける", "client タグ", "via Noroshi"], // i18n-ignore
  effects: ["効果音", "音", "触覚", "振動", "バイブ", "Zap で空に花火", "新しいブロックで流れ星"], // i18n-ignore
  play: ["音・演出・遊び", "効果音", "音", "触覚", "振動", "バイブ", "遊び機能", "機能フラグ", "演出を出す", "演出オフ", "演出をためす", "煙", "火", "紙吹雪", "絵文字の雨", "コイン", "この端末の記録", "連続投稿", "Zap で空に花火", "新しいブロックで流れ星", "自分へのメモ", "リマインダーを端末の通知でも", "聴いている曲", "薪をくべる", "ショート動画", "ブックマークのフォルダ", "フォルダ", "合言葉投稿", "合言葉", "俳句モード", "俳句", "川柳", "語尾フィルター", "口調", "酔っ払いガード", "計算問題", "タイプライター音", "打鍵", "投稿ルーレット", "ルーレット", "使い捨て投稿", "使い捨て", "スクラッチ投稿", "手紙モード", "サイコロ投稿", "おみくじ投稿", "効果音付き投稿", "絵文字だけ投稿", "21 文字チャレンジ", "ブロック高の時刻表示", "ブロック高", "新ブロックの区切り線", "価格で天気が変わる", "天気", "時間帯で景色が変わる", "空の色", "半減期カウントダウン", "半減期", "ドット絵", "手描きアイコン", "署名", "署名を描く", "写真フレームとステッカー", "ステッカー", "投稿を画像にして共有", "表示モード", "Instagram モード", "Hacker News モード", "2 ちゃんねるモード", "2ch", "LINE モード", "パソコン通信モード", "ターミナルモード", "RPG モード", "朝刊モード", "新聞", "実績バッジ", "実績", "今日のお題", "お題", "絵文字図鑑", "図鑑", "年間まとめ", "フォローおみくじ", "はじめましてボタン", "あいさつ", "穴に叫ぶ", "下書き供養", "供養", "相性チェック", "相性", "去年の今日", "風の便り", "ラジオモード", "読み上げ", "壁紙", "模様", "起動音", "季節フレーム", "季節", "消える投稿の煙", "狼煙ボタン", "狼煙", "合図", "Kemuri のハイライト", "ハイライト", "mixi モード", "マイミク", "Discord モード", "チャンネル", "回覧板モード", "回覧板", "ハンコ", "草モード", "草", "早送りモード", "早送り", "星空モード", "星空", "水槽モード", "水槽", "デスクトップモード", "ウィンドウ", "文通モード", "文通", "手紙", "燃える投稿", "大炎上", "リアクションの雨", "Zap コメントの吹き出し", "連打リアクション", "連打", "合いの手", "伝書鳩", "鳩", "Zap の着信音と振動", "着信音", "今日の焚き火", "割り勘 Zap", "割り勘", "投げ銭の瓶", "Zap ゴール", "みんなで遊ぶ", "焚き火部屋", "乾杯ボタン", "乾杯", "絵しりとり", "しりとり", "リレー小説・連歌", "リレー小説", "連歌", "じゃんけん", "深夜タイムライン", "深夜", "一斉投稿モード", "一斉投稿", "会場チェックイン", "チェックイン"], // i18n-ignore
  character: ["のろしくんを出す", "アプリの口調", "関西弁", "武士", "ギャル", "ゆるキャラ"], // i18n-ignore
  account: ["ログアウト", "ログインのしかた", "アカウントを追加", "アカウントの切り替え", "秘密鍵を控える", "nsec", "Face ID", "指紋", "アプリを開いたときに 1 回だけ", "アカウントを消す"], // i18n-ignore
  wallet: ["NWC", "ウォレットをつなぐ", "既定の金額", "Zap の金額の並び", "Zap の金額", "ワンタップ Zap", "残高", "最近の出入り", "接続を解除"], // i18n-ignore
  push: ["プッシュ通知", "ntfy", "通知の種類", "いいね", "返信", "メンション", "リポスト", "Zap", "DM"], // i18n-ignore
  alerts: ["通知", "通知の出し方", "おやすみ時間", "フォローしている人からの通知だけ", "通知を切った会話", "通知を止める", "すべて戻す"], // i18n-ignore
  dm: ["既読", "既読を送る・見る", "入力中", "入力中を送る・見る", "DM", "メッセージ", "既読をつけない", "オンライン", "オンラインを出す", "今ひま", "ステータス"], // i18n-ignore
  keyword: ["キーワード通知", "言葉を通知", "通知する言葉"], // i18n-ignore
  mute: ["ミュートする言葉", "ミュートした人", "リポストを非表示にした人", "ミュート一覧をそろえる", "ほかの端末・クライアントとそろえる", "非公開で書く", "ブロック"], // i18n-ignore
  lists: ["新しいブックマークを非公開に", "ブックマークを、はじめから非公開にする", "非公開のブックマーク", "人のリスト", "非公開の項目を読む"], // i18n-ignore
  safety: ["安全（スパム・荒らし対策）", "荒らし", "スパム", "知らない人の返信・通知", "スパムらしい投稿をたたむ", "知らない人の DM をリクエストに分ける", "フォローしている人の通報", "籠城モード", "城門", "PoW", "ミュート一覧を借りる", "この人は大丈夫"], // i18n-ignore
  privacy: ["プライバシーロック", "開くときに確かめる", "DM を開くとき", "パスコード", "Face ID", "Touch ID", "指紋", "確かめ直すまで"], // i18n-ignore
  relays: ["リレー（このアプリ）", "いつもつなぐリレー", "リレーを足す", "初期値に戻す", "公開リレー", "開発リレー", "つなぎ直す", "自分のリレー一覧（NIP-65）も使う", "おすすめの組", "日本向け", "世界向け"], // i18n-ignore
  nip65: ["NIP-65", "書き込み", "読み込み", "read", "write", "署名して公開"], // i18n-ignore
  dmRelays: ["kind 10050", "DM 用リレー", "おすすめの DM 用リレー", "NIP-17"], // i18n-ignore
  blockedRelays: ["使わないリレー", "NIP-51", "kind 10006"], // i18n-ignore
  searchRelays: ["検索のリレー", "kind 10007", "NIP-50"], // i18n-ignore
  upload: ["Blossom", "画像のアップロード先", "kind 10063", "サーバー"], // i18n-ignore
  perf: ["重さの記録", "記録をコピー", "重い"], // i18n-ignore
  about: ["アプリの情報", "版", "バージョン", "build", "新しい版を確かめる", "更新", "利用規約", "プライバシーポリシー"], // i18n-ignore
};

/** 英語の言いかえ（英語の画面で英語の言葉でも探せるように。日本語の画面でも当たる） */
export const SETTING_KEYWORDS_EN: Record<string, string[]> = {
  look: ["theme", "light", "dark", "dark mode", "match device", "brightness", "colors", "main color", "accent color", "post style", "post layout", "post buttons", "profile layout", "column width", "text size", "font size", "font", "language", "English", "Japanese", "translate", "translation", "auto-translate"],
  display: ["display", "timeline", "quick reaction", "long-press reaction", "link preview", "footprints", "story views", "replies in timeline", "hide replies", "load images on tap", "load videos on tap", "data saver", "reduce data"],
  posting: ["posting", "undo send", "wait 5 seconds", "edit", "edit mode", "delete and repost", "drafts", "sync drafts", "client tag", "app name", "via Noroshi"],
  effects: ["sound", "sound effects", "haptics", "vibration", "fireworks", "shooting star", "new block"],
  play: ["sound", "sound effects", "haptics", "vibration", "fun features", "play", "feature flags", "effects", "turn off effects", "try effects", "smoke", "fire", "confetti", "emoji rain", "coins", "local stats", "streak", "fireworks", "shooting star", "drawing", "sketch", "reply with a drawing", "drawing replay", "hand-drawn stickers", "handwritten DM", "notes to self", "reminder notifications", "now playing", "music", "feed the fire", "short videos", "shorts", "bookmark folders", "folders", "secret word", "passphrase", "haiku", "senryu", "dialect", "speech style", "drunk guard", "math quiz", "typewriter", "typing sound", "draft roulette", "roulette", "burner post", "throwaway", "anonymous", "scratch-off", "scratch card", "letter mode", "envelope", "dice", "fortune", "omikuji", "sound post", "emoji only", "21-character challenge", "block height timestamps", "block height", "new block dividers", "price weather", "weather", "time-of-day sky", "sky", "halving countdown", "halving", "pixel art", "hand-drawn avatar", "signature", "photo frames", "stickers", "share as image", "view modes", "instagram mode", "hacker news mode", "2channel mode", "2ch", "line mode", "bbs mode", "terminal mode", "rpg mode", "morning paper", "newspaper", "achievements", "badges", "growing campfire", "campfire", "gm streak", "daily topic", "topic", "emoji dex", "collection", "year in review", "follow omikuji", "say hello", "greeting", "shout into a hole", "shout", "draft farewell", "compatibility", "on this day", "memories", "wind mail", "discover", "radio mode", "text to speech", "read aloud", "wallpaper", "pattern", "startup sound", "boot sound", "season frame", "seasons", "vanishing smoke", "beacon", "status", "kemuri highlights", "story highlights", "mixi mode", "mutuals", "discord mode", "channels", "circular mode", "seals", "grass mode", "contribution graph", "fast-forward mode", "starry sky mode", "stars", "aquarium mode", "fish", "desktop mode", "windows", "pen pal mode", "letters", "burning posts", "blazing", "reaction rain", "zap comment bubbles", "rapid reaction", "chime-ins", "quick text reactions", "carrier pigeon", "pigeon", "zap chime", "zap vibration", "daily fire", "split zap", "tip jar", "zap goal", "campfire room", "cheers", "drawing chain", "relay story", "rock paper scissors", "janken", "midnight timeline", "big bang", "check-in", "venue"],
  character: ["Noroshi-kun", "mascot", "app tone", "Kansai", "samurai", "gyaru"],
  account: ["account", "log out", "logout", "sign out", "login method", "add account", "switch account", "private key", "back up key", "export key", "nsec", "Face ID", "fingerprint", "delete account"],
  wallet: ["wallet", "NWC", "connect wallet", "default amount", "zap amounts", "one-tap zap", "balance", "transactions", "disconnect"],
  push: ["push notifications", "ntfy", "notification types", "likes", "replies", "mentions", "reposts", "zaps", "DMs"],
  alerts: ["notifications", "quiet hours", "do not disturb", "only from people you follow", "silenced threads", "mute thread"],
  dm: ["read receipts", "seen", "typing indicator", "typing", "DM", "messages", "online", "show online", "free to chat", "status"],
  keyword: ["keyword alerts", "keywords", "word alerts"],
  mute: ["mute", "muted words", "muted people", "hidden reposts", "mute list", "sync mutes", "block"],
  lists: ["bookmarks", "private bookmarks", "lists", "people lists"],
  safety: ["safety", "spam", "harassment", "trolls", "strangers", "requests", "reports", "Lockdown mode", "PoW", "proof of work", "borrow mute lists"],
  privacy: ["privacy lock", "lock", "passcode", "Face ID", "Touch ID", "fingerprint", "biometrics"],
  relays: ["relays", "add relay", "reset relays", "relay presets", "presets", "recommended relays", "Japan", "global", "public relays", "dev relay", "reconnect", "NIP-65"],
  nip65: ["relay list", "NIP-65", "write relays", "read relays", "outbox", "publish"],
  dmRelays: ["DM relays", "inbox relays", "kind 10050", "NIP-17"],
  blockedRelays: ["blocked relays", "block relay", "NIP-51", "kind 10006"],
  searchRelays: ["search relays", "kind 10007", "NIP-50"],
  upload: ["upload", "media server", "Blossom", "images", "videos", "kind 10063"],
  perf: ["performance log", "diagnostics", "slow", "lag", "copy log"],
  about: ["about", "version", "build", "check for updates", "update", "terms", "privacy policy"],
};

/** 比べるための形：全角・半角をそろえ、小文字にし、カタカナはひらがなに、空白は除く */
export function foldSearch(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, "");
}

type Hit = { section: SettingsSectionInfo; matched: string[] };

/** パソコンとブラウザにだけある設定の言葉（iPhone・Android では当てない。開いてもその設定がないため） */
const WEB_ONLY = new Set(["文字の大きさ", "文字サイズ", "フォント", "列の幅", "元の幅に戻す", "text size", "font size", "font", "column width"]); // i18n-ignore

/** 打った言葉に当たるまとまり（名前・説明に当たったものを先に） */
export function searchSettings(sections: SettingsSectionInfo[], query: string): Hit[] {
  const q = foldSearch(query);
  if (!q) return [];
  const strong: Hit[] = [];
  const weak: Hit[] = [];
  for (const section of sections) {
    // 日本語と英語の両方の言葉で当てる（いまの画面の言葉のものを先に出す）
    const ja = SETTING_KEYWORDS[section.id] ?? [];
    const en = SETTING_KEYWORDS_EN[section.id] ?? [];
    const all = getLang() === "en" ? [...en, ...ja] : [...ja, ...en];
    const words = Platform.OS === "web" ? all : all.filter((k) => !WEB_ONLY.has(k));
    const matched = words.filter((k) => foldSearch(k).includes(q));
    if (foldSearch(section.title).includes(q)) strong.push({ section, matched });
    else if (matched.length > 0) weak.push({ section, matched });
    else if (foldSearch(section.hint).includes(q)) weak.push({ section, matched: [] });
  }
  return [...strong, ...weak];
}

/**
 * 遊び機能のスイッチは、まとまりごとにたたんである。検索した言葉に当たる機能があれば、そのまとまりを開いて見せる
 * （/settings?section=play&group=<id>）。当たらなければ、いままでどおりまとまりの画面だけ
 */
function playGroupFor(query: string): string | undefined {
  const q = foldSearch(query);
  if (!q) return undefined;
  const hit = PLAY_FEATURES.find((f) => foldSearch(f.label).includes(q) || foldSearch(t(f.label)).includes(q));
  return hit?.group;
}

const openSection = (id: string, query?: string) => {
  const group = id === "play" && query ? playGroupFor(query) : undefined;
  router.push({ pathname: "/settings", params: group ? { section: id, group } : { section: id } });
};

/** まとまりへの 1 行（色の四角・名前・いまの値・＞）。読み上げの名前は「<名前>の設定」（自動の確認もこれで探す） */
export function SectionRow({ section, hint, right, valueText, query }: { section: SettingsSectionInfo; hint?: ReactNode; right?: ReactNode; valueText?: string; query?: string }) {
  return (
    <Row
      icon={section.icon}
      iconColor={section.color}
      label={section.title}
      hint={hint}
      right={right}
      accessibilityLabel={t("{title}の設定", { title: section.title })}
      // 右のいまの値は、名前に入れずに値として読ませる（名前は自動の確認が探している）
      accessibilityValue={valueText ? { text: valueText } : undefined}
      onPress={() => openSection(section.id, query)}
    />
  );
}

/** 設定の一覧の上の検索の欄。打っているあいだは、一覧の代わりに当たったまとまりを出す */
export function SettingsSearch({ sections, children, initialQuery }: { sections: SettingsSectionInfo[]; children: ReactNode; initialQuery?: string }) {
  // initialQuery：メニューの「設定の中をさがす」から来たときの、はじめの言葉（欄を埋めるだけ）
  const [query, setQuery] = useState(initialQuery ?? "");
  const hits = useMemo(() => searchSettings(sections, query), [sections, query]);
  const searching = foldSearch(query).length > 0;
  return (
    <>
      <View className="px-[16px] pb-[16px] pt-[12px]">
        <TextField
          value={query}
          onChangeText={setQuery}
          icon="search"
          surface="panel"
          placeholder={t("設定をさがす")}
          accessibilityLabel={t("設定をさがす")}
          // さがす画面の欄（search.tsx）とそろえる：文字を大きくする設定でも、欄の中で虫めがねより大きく浮かない
          maxFontSizeMultiplier={1.3}
          returnKeyType="search"
          clearButtonMode="while-editing"
          onSubmitEditing={() => {
            if (hits.length > 0) openSection(hits[0].section.id, query);
          }}
        />
      </View>
      {searching ? (
        hits.length === 0 ? (
          <Txt tone="sub" className="px-[32px] py-[12px] text-[13.5px] leading-[20px]">
            {t("「{q}」に当たる設定は見つかりませんでした。ほかの言いかたでさがしてみてください", { q: query.trim() })}
          </Txt>
        ) : (
          <Card title={t("見つかった設定（{n}）", { n: hits.length })}>
            {hits.map(({ section, matched }) => (
              <SectionRow
                key={section.id}
                section={section}
                query={query}
                hint={
                  <Txt tone={matched.length > 0 ? "accent" : "sub"} className="text-[12.5px] leading-[17px]" numberOfLines={1}>
                    {matched.length > 0 ? matched.slice(0, 3).join(t("・")) : section.hint}
                  </Txt>
                }
              />
            ))}
          </Card>
        )
      ) : (
        children
      )}
    </>
  );
}
