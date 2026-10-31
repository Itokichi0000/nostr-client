// 設定の中を探す（Amethyst・細かい動き（書く））。設定の一覧の上の欄に打つと、まとまりの名前・ひとことの説明と、
// その中の主なスイッチ・項目の名前で絞り込む。押すとそのまとまりを開く
import { router } from "expo-router";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";

export type SettingsSectionInfo = { id: string; title: string; icon: IconName; hint: string };

/**
 * まとまりの中の主な項目の名前（settings.tsx の SECTIONS の id ごと）。設定を足したら、ここにも名前を足す
 * （打ちそうな言いかえも入れる。画面に出す文と同じでなくてよい）
 */
export const SETTING_KEYWORDS: Record<string, string[]> = {
  look: ["テーマ", "ライト", "ダーク", "ダークモード", "端末に合わせる", "アクセントの色", "色", "投稿の見た目", "スタンプの見た目", "リポストの見た目", "Kemuri の輪", "列の幅", "文字の大きさ", "文字サイズ", "フォント"],
  display: ["＋ の長押しで送るもの", "いつものリアクション", "リンクのプレビュー", "足あとを残す", "Kemuri を見たことを知らせる", "投稿を 5 秒待ってから上げる", "送信の取り消し", "フォローの TL に返信も出す", "画像を押すまで読まない", "動画を押すまで読まない", "通信を減らす"],
  posting: ["書き直しの出し方", "編集として出す", "消して出し直す", "下書きをほかの端末とそろえる", "投稿にアプリの名前（Noroshi）を付ける", "client タグ"],
  effects: ["効果音", "音", "触覚", "振動", "Zap で空に花火", "新しいブロックで流れ星", "ちゃぶ台返しの演出", "季節の行事の演出", "Zap を賽銭箱にする", "お賽銭"],
  character: ["のろしくんを出す", "アプリの口調", "関西弁", "武士", "ギャル", "ゆるキャラ"],
  plaza: ["広場の服", "法被", "浴衣", "甚平", "着ぐるみ"],
  account: ["ログアウト", "アカウントを追加", "アカウントの切り替え", "秘密鍵を控える", "nsec", "Face ID", "アプリを開いたときに 1 回だけ", "アカウントを消す"],
  wallet: ["NWC", "ウォレットをつなぐ", "既定の金額", "Zap の金額の並び", "Zap の金額", "ワンタップ Zap", "残高", "最近の出入り"],
  push: ["プッシュ通知", "ntfy", "通知の種類", "いいね", "返信", "メンション", "リポスト", "Zap", "DM"],
  alerts: ["おやすみ時間", "フォローしている人からの通知だけ", "通知を切った会話", "通知を止める"],
  keyword: ["キーワード通知", "言葉を通知"],
  mute: ["ミュートする言葉", "ミュートした人", "ミュート一覧をそろえる", "非公開で書く", "ブロック"],
  lists: ["ブックマークを、はじめから非公開にする", "人のリスト", "非公開の項目を読む"],
  safety: ["知らない人の返信・通知", "スパムらしい投稿をたたむ", "知らない人の DM をリクエストに分ける", "フォローしている人の通報", "籠城モード", "城門", "PoW", "借りたミュート一覧", "荒らし"],
  privacy: ["プライバシーロック", "開くときに確かめる", "DM を開くとき", "パスコード", "Face ID", "指紋"],
  relays: ["リレーを足す", "初期値に戻す", "公開リレー", "開発リレー", "つなぎ直す", "自分のリレー一覧（NIP-65）も使う"],
  nip65: ["NIP-65", "書き込み", "読み込み", "署名して公開"],
  dmRelays: ["kind 10050", "DM 用リレー", "おすすめの DM 用リレー"],
  blockedRelays: ["使わないリレー", "kind 10006"],
  searchRelays: ["検索のリレー", "kind 10007", "NIP-50"],
  upload: ["Blossom", "画像のアップロード先", "kind 10063", "サーバー"],
  perf: ["重さの記録", "記録をコピー", "重い"],
  about: ["アプリの情報", "版", "build", "新しい版を確かめる", "更新", "利用規約", "プライバシーポリシー"],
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

/** 設定の一覧の上の検索の欄。打っているあいだは、一覧の代わりに当たったまとまりを出す */
export function SettingsSearch({ sections, children }: { sections: SettingsSectionInfo[]; children: ReactNode }) {
  const [query, setQuery] = useState("");
  const hits = useMemo(() => searchSettings(sections, query), [sections, query]);
  const searching = foldSearch(query).length > 0;
  return (
    <>
      <View className="px-[12px] pb-[2px] pt-[6px]">
        <TextField
          value={query}
          onChangeText={setQuery}
          placeholder="設定をさがす（例：おやすみ時間・文字の大きさ）"
          accessibilityLabel="設定をさがす"
          returnKeyType="search"
          clearButtonMode="while-editing"
          onSubmitEditing={() => {
            if (hits.length > 0) router.push({ pathname: "/settings", params: { section: hits[0].section.id } });
          }}
        />
      </View>
      {searching ? (
        <View className="pt-[10px]">
          {hits.length === 0 ? (
            <Txt tone="sub" className="px-[20px] py-[16px] text-[13px] leading-[19px]">
              「{query.trim()}」に当たる設定は見つかりませんでした。ほかの言いかたでさがしてみてください
            </Txt>
          ) : (
            hits.map(({ section, matched }, i) => (
              <Pressable
                key={section.id}
                accessibilityRole="button"
                accessibilityLabel={`${section.title}の設定`}
                onPress={() => router.push({ pathname: "/settings", params: { section: section.id } })}
                className={`mx-[12px] flex-row items-center gap-[12px] border-line bg-panel px-[14px] py-[11px] ${i === 0 ? "rounded-t-[16px]" : "border-t"} ${i === hits.length - 1 ? "rounded-b-[16px]" : ""}`}
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              >
                <View className="h-[32px] w-[32px] items-center justify-center rounded-full bg-soft">
                  <Icon name={section.icon} size={17} tone="accent" />
                </View>
                <View className="flex-1 gap-[1px]">
                  <Txt className="text-[15px] font-bold" numberOfLines={1}>
                    {section.title}
                  </Txt>
                  <Txt tone={matched.length > 0 ? "accent" : "sub"} className="text-[12px]" numberOfLines={1}>
                    {matched.length > 0 ? matched.slice(0, 3).join("・") : section.hint}
                  </Txt>
                </View>
                <Icon name="chevron-right" size={18} tone="sub" />
              </Pressable>
            ))
          )}
        </View>
      ) : (
        children
      )}
    </>
  );
}
