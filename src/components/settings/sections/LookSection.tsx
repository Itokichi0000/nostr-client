// 設定 → 見た目と操作のまとまり：見た目（言語・テーマ・色と投稿・文字の大きさ・列の幅）・タイムラインと表示・音と触覚と演出
import { router } from "expo-router";
import { Platform, View } from "react-native";

import { TranslateSettings } from "@/components/note/TranslateSettings";
import { ReactionGlyph } from "@/components/note/NoteRow";
import { openQuickReactionChooser } from "@/components/note/quickReaction";
import { useLookName } from "@/components/settings/LookPickers";
import { Card, ChoiceRow, Row, SwitchRow } from "@/components/settings/parts";
// Amethyst・細かい動き（書く）：文字の大きさ
import { TextSizeChoice } from "@/components/settings/UxSettings";
import { useWide } from "@/hooks/useWide";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { DEFAULT_LAYOUT, usePrefs, type HapticLevel } from "@/lib/prefs";
import { THEME_MODES } from "@/theme/themes";

const isWeb = Platform.OS === "web";
/** 訳す文の印（ここでは訳さず、出すところで t() を通す。鍵は日本語の文） */
const tr = (ja: string) => ja;

/** 触覚の強さ（iPhone・Android だけ。Web・Mac は触覚がない）。選ぶと、その強さで試しに震わせる */
const HAPTIC_CHOICES: { id: HapticLevel; label: string; desc: string }[] = [
  { id: "off", label: tr("オフ"), desc: tr("震わせません（通知の振動は端末の設定に従います）") },
  { id: "gentle", label: tr("ひかえめ"), desc: tr("いいね・長押し・送れたときだけ、そっと震えます") },
  { id: "normal", label: tr("ふつう"), desc: tr("タブやスイッチの切り替えにも、軽い手ごたえを返します") },
  { id: "strong", label: tr("しっかり"), desc: tr("どれも一段強く震えます") },
];

function HapticChoice() {
  const level = usePrefs((s) => s.haptics);
  const setLevel = usePrefs((s) => s.setHaptics);
  return (
    <ChoiceRow
      label={t("触覚")}
      options={HAPTIC_CHOICES.map((c) => ({ ...c, label: t(c.label), desc: t(c.desc) }))}
      value={level}
      onChange={(id) => {
        setLevel(id);
        feedback.preview();
      }}
    />
  );
}

/** 見た目：言語・テーマ・色と投稿の見た目・文字の大きさ（Web）・列の幅（広い画面） */
export function LookSection() {
  const prefs = usePrefs();
  const { wide } = useWide();
  const lookName = useLookName();
  return (
    <>
      {/* 画面の言葉（src/i18n）。端末に合わせる・日本語・English */}
      <Card title={t("言語")} footer={t("端末の言葉が日本語なら日本語、それ以外なら英語で出します")}>
        <ChoiceRow
          label={t("表示する言葉")}
          title={t("言語")}
          options={[
            { id: "auto", label: t("端末に合わせる") },
            { id: "ja", label: "日本語" }, // i18n-ignore（言葉の名前はその言葉で出す）
            { id: "en", label: "English" },
          ]}
          value={prefs.language}
          onChange={(id) => prefs.setLanguage(id)}
        />
      </Card>
      {/* 投稿の翻訳（本文の下の「翻訳する」・自動で訳す。components/note/TranslateSettings.tsx） */}
      <TranslateSettings />
      <Card title={t("テーマ")}>
        <ChoiceRow
          label={t("画面の明るさ")}
          title={t("テーマ")}
          options={THEME_MODES.map((m) => ({ id: m.id, label: t(m.label), desc: m.id === "system" ? t("端末のダークモードに合わせて切り替えます") : undefined }))}
          value={prefs.themeMode}
          onChange={(id) => prefs.setThemeMode(id)}
        />
      </Card>
      {/* 色（アクセントの色・色のテーマ）と投稿の見た目は、見本を見ながら選ぶ画面（app/look.tsx）で */}
      <Card title={t("色と投稿")} footer={t("見本を見ながら、色・投稿の並べ方・スタンプ・リポスト・Kemuri の輪を選べます。")}>
        <Row
          icon="smile"
          iconColor="#ff7a2f"
          label={t("色と投稿の見た目")}
          bold
          value={lookName}
          accessibilityLabel={t("色と投稿の見た目（いまは {name}）", { name: lookName })}
          onPress={() => router.push("/look")}
        />
      </Card>
      {/* 文字の大きさ（パソコンとブラウザだけ。iPhone・Android は端末の設定に従う） */}
      {isWeb ? <TextSizeChoice /> : null}
      {wide ? (
        <Card title={t("列の幅")} footer={t("左のメニュー・真ん中・右の列の右の端にあるつまみを、左右に引くと幅を変えられます。")}>
          <Row
            icon="sliders"
            label={t("元の幅に戻す")}
            value={[prefs.layout.nav, prefs.layout.column, prefs.layout.rail].join(t("・"))}
            chevron={false}
            onPress={() => {
              feedback.tap();
              prefs.setLayout(DEFAULT_LAYOUT);
            }}
          />
        </Card>
      ) : null}
    </>
  );
}

/** タイムラインと表示：ワンタップのリアクション・返信を出す・通信を減らす・相手に知らせること */
export function DisplaySection() {
  const prefs = usePrefs();
  return (
    <>
      <Card title={t("リアクション")}>
        <Row
          label={t("ワンタップで付けるリアクション")}
          hint={t("ハートを押したとき（枠つきのボタンでは ＋ の長押し）・写真のダブルタップで付くもの")}
          onPress={openQuickReactionChooser}
          right={
            <View className="h-[34px] w-[34px] items-center justify-center rounded-full bg-chip">
              <ReactionGlyph label={prefs.quickReaction.label === "+" ? "❤️" : prefs.quickReaction.label} url={prefs.quickReaction.url} size={18} />
            </View>
          }
        />
      </Card>
      <Card title={t("タイムライン")}>
        <SwitchRow label={t("フォローの TL に返信も出す")} hint={t("オフにすると、ほかの人あての返信を隠します")} value={prefs.showReplies} onChange={prefs.setShowReplies} />
      </Card>
      {/* Amethyst・動画と写真：通信を減らしたい人向け */}
      <Card title={t("通信を減らす")}>
        <SwitchRow label={t("画像を押すまで読まない")} hint={t("押した画像だけを読みます")} value={prefs.imagesOnTap} onChange={prefs.setImagesOnTap} />
        <SwitchRow label={t("動画を押すまで読まない")} hint={t("表紙（サムネイル）も読みません")} value={prefs.videosOnTap} onChange={prefs.setVideosOnTap} />
        <SwitchRow label={t("リンクのプレビュー")} hint={t("題名と画像を出します（相手のサイトに接続します）")} value={prefs.linkPreviews} onChange={prefs.setLinkPreviews} />
      </Card>
      <Card title={t("相手に知らせること")} footer={t("どちらも、秘密鍵でログインしているときだけです。その人にだけ暗号化して知らせます。")}>
        <SwitchRow label={t("足あとを残す")} hint={t("プロフィールを 3 秒ほど見ると知らせます")} value={prefs.leaveFootprints} onChange={prefs.setLeaveFootprints} />
        <SwitchRow label={t("Kemuri を見たことを知らせる")} hint={t("オフにすると「見た人」に出ません")} value={prefs.storyViews} onChange={prefs.setStoryViews} />
      </Card>
    </>
  );
}

/** 音・触覚・演出 */
export function EffectsSection() {
  const prefs = usePrefs();
  return (
    <>
      <Card title={isWeb ? t("音") : t("音と触覚")} footer={t("マナーモード中は鳴りません。")}>
        <SwitchRow label={t("効果音")} hint={t("送ったとき・Zap・通知のときだけ鳴ります")} value={prefs.sound} onChange={prefs.setSound} />
        {isWeb ? null : <HapticChoice />}
      </Card>
      <Card title={t("演出")} footer={t("ホームを開いているあいだだけ動きます。ホームの空を長押しすると、花火と流れ星を試せます。")}>
        <SwitchRow label={t("Zap で空に花火")} hint={t("金額が大きいほど大きく。朝・昼は紙吹雪")} value={prefs.zapFireworks} onChange={prefs.setZapFireworks} />
        <SwitchRow label={t("新しいブロックで流れ星")} hint={t("1 分ごとに mempool.space で確かめます")} value={prefs.blockMeteors} onChange={prefs.setBlockMeteors} />
      </Card>
    </>
  );
}
