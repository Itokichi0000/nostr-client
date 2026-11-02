// 設定の中を探す（Amethyst・細かい動き（書く））。設定の一覧の上の欄に打つと、まとまりの名前・ひとことの説明と、
// その中の主なスイッチ・項目の名前で絞り込む。押すとそのまとまりを開く
import { router } from "expo-router";
import { useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";

import type { IconName } from "@/components/icons/Icon";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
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
  look: ["テーマ", "ライト", "ダーク", "ダークモード", "端末に合わせる", "画面の明るさ", "色と投稿の見た目", "アクセントの色", "色", "投稿の見た目", "スタンプの見た目", "リポストの見た目", "Kemuri の輪", "列の幅", "元の幅に戻す", "文字の大きさ", "文字サイズ", "フォント", "色のテーマ", "デザイン", "投稿のデザイン", "Sats-OS", "Genesis", "Cold Storage", "Lightning", "Mempool", "Paper Wallet", "和紙", "桜", "ターミナル", "新聞", "号外", "ネオン", "RPG", "コミック", "明るさ", "明朝", "等幅"],
  display: ["表示", "＋ の長押しで送るもの", "いつものリアクション", "リンクのプレビュー", "足あとを残す", "Kemuri を見たことを知らせる", "フォローの TL に返信も出す", "返信を隠す", "画像を押すまで読まない", "動画を押すまで読まない", "通信を減らす", "ギガ"],
  posting: ["投稿を 5 秒待ってから上げる", "送信の取り消し", "取り消す", "書き直しの出し方", "編集として出す", "消して出し直す", "下書きをほかの端末とそろえる", "投稿にアプリの名前（Noroshi）を付ける", "client タグ", "via Noroshi"],
  effects: ["効果音", "音", "触覚", "振動", "バイブ", "Zap で空に花火", "新しいブロックで流れ星", "ちゃぶ台返しの演出", "季節の行事の演出", "Zap を賽銭箱にする", "お賽銭"],
  character: ["のろしくんを出す", "アプリの口調", "関西弁", "武士", "ギャル", "ゆるキャラ"],
  plaza: ["広場の服", "法被", "浴衣", "甚平", "着ぐるみ"],
  account: ["ログアウト", "ログインのしかた", "アカウントを追加", "アカウントの切り替え", "秘密鍵を控える", "nsec", "Face ID", "指紋", "アプリを開いたときに 1 回だけ", "アカウントを消す"],
  wallet: ["NWC", "ウォレットをつなぐ", "既定の金額", "Zap の金額の並び", "Zap の金額", "ワンタップ Zap", "残高", "最近の出入り", "接続を解除"],
  push: ["プッシュ通知", "ntfy", "通知の種類", "いいね", "返信", "メンション", "リポスト", "Zap", "DM"],
  alerts: ["おやすみ時間", "フォローしている人からの通知だけ", "通知を切った会話", "通知を止める", "すべて戻す"],
  keyword: ["キーワード通知", "言葉を通知", "通知する言葉"],
  mute: ["ミュートする言葉", "ミュートした人", "リポストを非表示にした人", "ミュート一覧をそろえる", "ほかの端末・クライアントとそろえる", "非公開で書く", "ブロック"],
  lists: ["ブックマークを、はじめから非公開にする", "非公開のブックマーク", "人のリスト", "非公開の項目を読む"],
  safety: ["安全（スパム・荒らし対策）", "荒らし", "スパム", "知らない人の返信・通知", "スパムらしい投稿をたたむ", "知らない人の DM をリクエストに分ける", "フォローしている人の通報", "籠城モード", "城門", "PoW", "ミュート一覧を借りる", "この人は大丈夫"],
  privacy: ["プライバシーロック", "開くときに確かめる", "DM を開くとき", "パスコード", "Face ID", "Touch ID", "指紋", "確かめ直すまで"],
  relays: ["リレー（このアプリ）", "いつもつなぐリレー", "リレーを足す", "初期値に戻す", "公開リレー", "開発リレー", "つなぎ直す", "自分のリレー一覧（NIP-65）も使う"],
  nip65: ["NIP-65", "書き込み", "読み込み", "read", "write", "署名して公開"],
  dmRelays: ["kind 10050", "DM 用リレー", "おすすめの DM 用リレー", "NIP-17"],
  blockedRelays: ["使わないリレー", "NIP-51", "kind 10006"],
  searchRelays: ["検索のリレー", "kind 10007", "NIP-50"],
  upload: ["Blossom", "画像のアップロード先", "kind 10063", "サーバー"],
  perf: ["重さの記録", "記録をコピー", "重い"],
  about: ["アプリの情報", "版", "バージョン", "build", "新しい版を確かめる", "更新", "利用規約", "プライバシーポリシー"],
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

/** 打った言葉に当たるまとまり（名前・説明に当たったものを先に） */
export function searchSettings(sections: SettingsSectionInfo[], query: string): Hit[] {
  const q = foldSearch(query);
  if (!q) return [];
  const strong: Hit[] = [];
  const weak: Hit[] = [];
  for (const section of sections) {
    const matched = (SETTING_KEYWORDS[section.id] ?? []).filter((k) => foldSearch(k).includes(q));
    if (foldSearch(section.title).includes(q)) strong.push({ section, matched });
    else if (matched.length > 0) weak.push({ section, matched });
    else if (foldSearch(section.hint).includes(q)) weak.push({ section, matched: [] });
  }
  return [...strong, ...weak];
}

const openSection = (id: string) => router.push({ pathname: "/settings", params: { section: id } });

/** まとまりへの 1 行（色の四角・名前・いまの値・＞）。読み上げの名前は「<名前>の設定」（自動の確認もこれで探す） */
export function SectionRow({ section, hint, right }: { section: SettingsSectionInfo; hint?: ReactNode; right?: ReactNode }) {
  return (
    <Row
      icon={section.icon}
      iconColor={section.color}
      label={section.title}
      hint={hint}
      right={right}
      accessibilityLabel={`${section.title}の設定`}
      onPress={() => openSection(section.id)}
    />
  );
}

/** 設定の一覧の上の検索の欄。打っているあいだは、一覧の代わりに当たったまとまりを出す */
export function SettingsSearch({ sections, children }: { sections: SettingsSectionInfo[]; children: ReactNode }) {
  const [query, setQuery] = useState("");
  const hits = useMemo(() => searchSettings(sections, query), [sections, query]);
  const searching = foldSearch(query).length > 0;
  return (
    <>
      <View className="px-[16px] pb-[16px] pt-[12px]">
        <TextField
          value={query}
          onChangeText={setQuery}
          placeholder="設定をさがす（例：おやすみ時間・文字の大きさ）"
          accessibilityLabel="設定をさがす"
          returnKeyType="search"
          clearButtonMode="while-editing"
          onSubmitEditing={() => {
            if (hits.length > 0) openSection(hits[0].section.id);
          }}
        />
      </View>
      {searching ? (
        hits.length === 0 ? (
          <Txt tone="sub" className="px-[28px] py-[12px] text-[13.5px] leading-[20px]">
            「{query.trim()}」に当たる設定は見つかりませんでした。ほかの言いかたでさがしてみてください
          </Txt>
        ) : (
          <Card title={`見つかった設定（${hits.length}）`}>
            {hits.map(({ section, matched }) => (
              <SectionRow
                key={section.id}
                section={section}
                hint={
                  <Txt tone={matched.length > 0 ? "accent" : "sub"} className="text-[12.5px] leading-[17px]" numberOfLines={1}>
                    {matched.length > 0 ? matched.slice(0, 3).join("・") : section.hint}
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
