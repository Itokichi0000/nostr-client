// 設定の中を探す（Amethyst・細かい動き（書く））。設定の一覧の上の欄に打つと、まとまりの名前・ひとことの説明と、
// その中の主なスイッチ・項目の名前で絞り込む。押すとそのまとまりを開く
import { router } from "expo-router";
import { useMemo, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";

import type { IconName } from "@/components/icons/Icon";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { getLang, t } from "@/i18n";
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
  look: ["テーマ", "ライト", "ダーク", "ダークモード", "端末に合わせる", "画面の明るさ", "色と投稿の見た目", "メインの色", "アクセントの色", "色", "投稿の見た目", "投稿の並べ方", "投稿のボタン", "区切り線のリスト", "カード", "プロフィールの形", "列の幅", "元の幅に戻す", "文字の大きさ", "文字サイズ", "フォント", "明るさ", "かんたん表示", "初心者", "機能をしぼる", "言語", "表示する言葉", "日本語", "English", "Language", "翻訳", "翻訳する", "自動で訳す", "Translate", "翻訳のしかた", "翻訳サーバー", "LibreTranslate", "DeepL", "Google 翻訳", "API キー"], // i18n-ignore
  display: ["表示", "ワンタップで付けるリアクション", "＋ の長押しで送るもの", "いつものリアクション", "ハートで付けるスタンプ", "リンクのプレビュー", "足あとを残す", "Kemuri を見たことを知らせる", "フォローの TL に返信も出す", "返信を隠す", "画像を押すまで読まない", "動画を押すまで読まない", "通信を減らす", "ギガ"], // i18n-ignore
  posting: ["投稿を 5 秒待ってから上げる", "送信の取り消し", "取り消す", "書き直しの出し方", "編集として出す", "消して出し直す", "下書きをほかの端末とそろえる", "アプリの名前を付ける", "投稿にアプリの名前（Noroshi）を付ける", "client タグ", "via Noroshi"], // i18n-ignore
  effects: ["効果音", "音", "触覚", "振動", "バイブ", "Zap で空に花火", "新しいブロックで流れ星"], // i18n-ignore
  play: ["音と演出", "音・演出・遊び", "効果音", "音", "触覚", "振動", "バイブ", "演出を出す", "演出オフ", "演出", "Zap で空に花火", "花火", "新しいブロックで流れ星", "流れ星"], // i18n-ignore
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
  tor: ["Tor", "トーア", "オニオン", ".onion", "IP アドレス", "匿名", "プロキシ", "つながりを隠す"], // i18n-ignore
  searchRelays: ["検索のリレー", "kind 10007", "NIP-50"], // i18n-ignore
  upload: ["Blossom", "画像のアップロード先", "kind 10063", "サーバー"], // i18n-ignore
  perf: ["重さの記録", "記録をコピー", "重い"], // i18n-ignore
  about: ["アプリの情報", "版", "バージョン", "build", "新しい版を確かめる", "更新", "利用規約", "プライバシーポリシー"], // i18n-ignore
};

/** 英語の言いかえ（英語の画面で英語の言葉でも探せるように。日本語の画面でも当たる） */
export const SETTING_KEYWORDS_EN: Record<string, string[]> = {
  look: ["theme", "light", "dark", "dark mode", "match device", "brightness", "colors", "main color", "accent color", "post style", "post layout", "post buttons", "profile layout", "simple mode", "beginner", "column width", "text size", "font size", "font", "language", "English", "Japanese", "translate", "translation", "auto-translate", "translation method", "translation server", "LibreTranslate", "DeepL", "Google Translate", "API key"],
  display: ["display", "timeline", "quick reaction", "long-press reaction", "link preview", "footprints", "story views", "replies in timeline", "hide replies", "load images on tap", "load videos on tap", "data saver", "reduce data"],
  posting: ["posting", "undo send", "wait 5 seconds", "edit", "edit mode", "delete and repost", "drafts", "sync drafts", "client tag", "app name", "via Noroshi"],
  effects: ["sound", "sound effects", "haptics", "vibration", "fireworks", "shooting star", "new block"],
  play: ["sound", "sound effects", "haptics", "vibration", "effects", "turn off effects", "fireworks", "shooting star"],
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
  tor: ["Tor", "onion", ".onion", "IP address", "anonymity", "proxy", "hide connection"],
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

const openSection = (id: string) => {
  router.push({ pathname: "/settings", params: { section: id } });
};

/** まとまりへの 1 行（色の四角・名前・いまの値・＞）。読み上げの名前は「<名前>の設定」（自動の確認もこれで探す） */
export function SectionRow({ section, hint, right, valueText }: { section: SettingsSectionInfo; hint?: ReactNode; right?: ReactNode; valueText?: string }) {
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
      onPress={() => openSection(section.id)}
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
            if (hits.length > 0) openSection(hits[0].section.id);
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
