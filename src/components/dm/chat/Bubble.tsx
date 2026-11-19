// DM の会話の吹き出し（Bubble）と、一覧の 1 行（MessageRow）。文・スタンプ・写真・投票・リアクション・届いたかどうかを出す
// 吹き出しの出方（送ったばかり・届いたばかり）と、送信中 → 送信済みの入れ替わりもここ
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { router } from "expo-router";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Enter } from "@/components/Enter";
import { FxOnce, Kick, useRiseCount } from "@/components/Flair";
import { DURATION } from "@/components/motionTokens";
import { ReactionChips, type ReactionGroup } from "@/components/dm/DmParts";
import { Loading } from "@/components/Cursor";
import { SwipeReply } from "@/components/dm/SwipeReply";
import { FormattedText, PollCard, useMemberName } from "@/components/dm/ChatExtras";
import { DmMedia } from "@/components/dm/DmMedia";
import { DmEmbeds, type DmEmbed } from "@/components/dm/DmCards";
import { Gallery } from "@/components/note/Gallery";
import { VideoPlayer } from "@/components/note/VideoPlayer";
import { Inline } from "@/components/note/NoteContent";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { openSheet } from "@/components/overlay/ActionSheet";
import { Tag } from "@/components/Tag";
import { BodyText, Txt, type Tone } from "@/components/Txt";
import { parseContent, type Segment } from "@/lib/content";
import { clockTime, displayName } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { mentionsMe, type PollTally } from "@/nostr/dm/extras";
import type { DmMessage } from "@/nostr/dm/types";
import { useMyLists } from "@/nostr/lists";
import { stampByShortcode } from "@/nostr/stamps";
// 細かい動き：絵文字だけのメッセージは吹き出しなしで大きく（3 つまで）
import { jumboEmojiCount, jumboSize } from "@/lib/emojiOnly";
import { PaletteScope, useSkin, useTheme } from "@/theme/ThemeProvider";
import { paperTheme } from "@/components/skin/Pop";
import { withAlpha } from "@/theme/themes";
import { countRender } from "@/nostr/diagnostics";
import { t } from "@/i18n";
import { openFailedMenu, ownEmojiUrl, previewText } from "@/components/dm/chat/messageActions";

/** 1 つのメッセージに出す投稿・記事のカードの数 */
const MAX_EMBEDS = 3;

/** DM の文の中の 1 かたまり。投稿の参照は開けるリンクにする（DM の中には埋め込まない）。画像・動画は吹き出しの下に出す */
function DmSegment({ seg, tone }: { seg: Segment; tone: Tone }) {
  switch (seg.type) {
    case "text":
      // Discord と同じ書き方：**太字**・`コード`・||ネタバレ||
      return <FormattedText text={seg.text} tone={tone === "accent" ? "fg" : tone} />;
    case "link":
    case "mention":
    case "hashtag":
    case "emoji":
      return <Inline seg={seg} tone={tone} />;
    case "image":
    case "video":
      return null;
    case "note":
      return (
        <Txt inherit tone={tone} className={tone === "accent" ? "" : "underline"} onPress={() => router.push(`/thread/${seg.id}`)}>
          {t("[投稿]")}
        </Txt>
      );
    case "address":
      return (
        <Txt inherit tone={tone} className={tone === "accent" ? "" : "underline"} onPress={() => router.push(`/article/${seg.naddr}`)}>
          {t("[記事]")}
        </Txt>
      );
    case "invoice":
      return `${seg.pr.slice(0, 16)}…`;
  }
}

/** 自分のメッセージの下に出す、届いたかどうか */
function DeliveryMark({ m, last }: { m: DmMessage; last: boolean }) {
  if (m.status === "sending")
    return (
      <View className="flex-row items-center gap-[4px] px-[4px]">
        <Loading label={m.stage === "encrypt" ? t("暗号化しています") : m.stage === "upload" ? t("アップロードしています") : t("送信中")} className="text-[11px]" />
      </View>
    );
  if (m.status === "failed")
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityHint={t("押すと、送り直す・消すを選べます")}
        onPress={() => openFailedMenu(m)}
        hitSlop={6}
        className="max-w-[260px] flex-row items-start gap-[5px] rounded-[12px] bg-soft px-[9px] py-[5px]"
      >
        <Icon name="flag" size={13} tone="hot" />
        <View className="shrink">
          <Txt tone="hot" className="text-[12px] font-bold">
            {t("送れませんでした · 押して送り直す")}
          </Txt>
          {m.error ? (
            <Txt tone="sub" className="text-[11px] leading-[15px]" numberOfLines={3}>
              {m.error}
            </Txt>
          ) : null}
        </View>
      </Pressable>
    );
  // いちばん新しい自分のメッセージにだけ「送信済み」を出す（全部に出すとうるさい）
  if (!last) return null;
  const relays = m.relays ?? [];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("送信済み") + (relays.length > 0 ? t("、{n} 個のリレーに届いた", { n: relays.length }) : "")}
      accessibilityHint={t("押すと、届いたリレーを見られます")}
      disabled={relays.length === 0}
      onPress={() =>
        openSheet({
          title: t("{n} 個のリレーに届きました", { n: relays.length }),
          header: (
            <Txt tone="sub" className="px-[12px] pb-[6px] text-[12px] leading-[18px]">
              {t("相手がこのリレーから DM を読んでいれば届きます。相手に見えないときは、相手の DM 用リレー（kind 10050）を確かめてもらってください")}
            </Txt>
          ),
          items: relays.map((url) => ({ label: hostOf(url), icon: "server" as const, onPress: () => void Clipboard.setStringAsync(url).then(() => toast(t("コピーしました"))) })),
        })
      }
      hitSlop={8}
      className="flex-row items-center gap-[3px] px-[4px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name="check" size={12} tone="sub" weight={2.4} />
      <Txt tone="sub" className="text-[11px]">
        {t("送信済み")}
        {relays.length > 0 ? t(" · {n} リレー", { n: relays.length }) : ""}
      </Txt>
    </Pressable>
  );
}

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** 返信先の吹き出しの、ひとこと */
function ReplyQuote({ target, mine, onPress }: { target?: DmMessage; mine: boolean; onPress?: () => void }) {
  const name = useProfileValue(target?.sender);
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("返信先")}
      onPress={onPress}
      className={`max-w-[260px] flex-row gap-[6px] rounded-[12px] px-[9px] py-[5px] ${pop ? "" : "border-l-[3px] border-accent/70 bg-chip"}`}
      style={[
        { alignSelf: mine ? "flex-end" : "flex-start" },
        pop ? { backgroundColor: colors.chip, borderWidth: chipLine - 0.5, borderColor: skin.ink, borderLeftWidth: 5, borderLeftColor: skin.hi.like, borderStyle: "dashed" } : null,
      ]}
    >
      <View className="shrink">
        <Txt tone="accent" className="text-[11px] font-bold" numberOfLines={1}>
          {target ? displayName(name, target.sender) : t("返信")}
        </Txt>
        <Txt tone="sub" className="text-[12px]" numberOfLines={2}>
          {target ? previewText(target) : t("（前のメッセージ）")}
        </Txt>
      </View>
    </Pressable>
  );
}

/** 吹き出しに出すものを分ける：写真・動画・投稿と記事のカード・プロフィールのカード・文 */
function splitSegments(segments: Segment[], content: string) {
  const images = segments.filter((x): x is Extract<Segment, { type: "image" }> => x.type === "image");
  const videos = segments.filter((x): x is Extract<Segment, { type: "video" }> => x.type === "video");
  // 送られてきた投稿・記事は、文の中の参照を抜いて、吹き出しの下にカードで出す（X の「DM で送る」と同じ見せ方）
  const embeds: DmEmbed[] = [];
  for (const x of segments) {
    if (embeds.length >= MAX_EMBEDS) break;
    if (x.type === "note" && !embeds.some((e) => e.type === "note" && e.id === x.id)) embeds.push({ type: "note", id: x.id, ref: x.ref });
    else if (x.type === "address" && !embeds.some((e) => e.type === "address" && e.naddr === x.naddr)) embeds.push({ type: "address", naddr: x.naddr });
  }
  let textSegments = segments.filter((x) => x.type !== "image" && x.type !== "video" && x.type !== "note" && x.type !== "address");
  // プロフィール（npub・nprofile）だけを送ってきたメッセージは、プロフィールのカードにする
  const filled = textSegments.filter((x) => x.type !== "text" || x.text.trim().length > 0);
  const profileCard = filled.length === 1 && filled[0].type === "mention" ? filled[0].pubkey : null;
  if (profileCard) textSegments = [];
  // 文のはじめと終わりの空白・改行は詰める（画像の URL・投稿の参照を抜いたあとに残る）
  if (textSegments[0]?.type === "text") textSegments[0] = { type: "text", text: textSegments[0].text.trimStart() };
  const lastSeg = textSegments.at(-1);
  if (lastSeg?.type === "text") textSegments[textSegments.length - 1] = { type: "text", text: lastSeg.text.trimEnd() };
  const body = textSegments.some((x) => x.type !== "text" || x.text.length > 0) ? content : "";
  return { images, videos, embeds, textSegments, profileCard, body };
}

/** 吹き出しの横の小さな丸いボタン（パソコンでマウスを乗せたとき） */
function HoverButton({ icon, label, onPress }: { icon: "smile" | "corner-left"; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="h-[30px] w-[30px] items-center justify-center rounded-full border border-line bg-panel"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name={icon} size={16} tone="sub" />
    </Pressable>
  );
}

/** グループで、相手のまとまりの頭に出す名前 */
function SenderName({ pubkey, nicks }: { pubkey: string; nicks?: Map<string, string> }) {
  // グループでの呼び名があればそれ（Discord のサーバーのニックネーム）
  const name = useMemberName(pubkey, nicks);
  return (
    <Txt tone="sub" className="px-[4px] text-[11.5px] font-bold" numberOfLines={1}>
      {name}
    </Txt>
  );
}

/** 吹き出し。会話の画面が描き直されても、中身が同じ吹き出しは描き直さない（渡す関数は同じものにしてある） */
const Bubble = memo(function Bubble({
  m,
  mine,
  last,
  head,
  tail,
  group,
  replyTarget,
  reactions,
  me,
  onMenu,
  onReact,
  onDoubleTap,
  onJump,
  onReply,
  edited,
  tally,
  onVote,
  nicks,
  canHeart,
}: {
  m: DmMessage;
  mine: boolean;
  last: boolean;
  head: boolean;
  tail: boolean;
  group: boolean;
  replyTarget?: DmMessage;
  reactions?: ReactionGroup[];
  me: string | null;
  onMenu: (m: DmMessage) => void;
  onReact: (m: DmMessage, g: ReactionGroup) => void;
  /** ダブルタップ（❤️ を付ける） */
  onDoubleTap: (m: DmMessage) => void;
  /** 返信先へ移る */
  onJump: (id: string) => void;
  /** 返信する（左へはらう・パソコンでマウスを乗せたときのボタン） */
  onReply?: (m: DmMessage) => void;
  /** 書き直した文（あれば、本文の代わりに出して「編集済み」と添える） */
  edited?: string;
  /** 投票のメッセージなら、その数 */
  tally?: PollTally;
  onVote?: (m: DmMessage, choices: number[]) => void;
  /** グループでの呼び名 */
  nicks?: Map<string, string>;
  /** ダブルタップで ❤️ を付けられる（署名できる）。付けられるときだけ、吹き出しの上にハートを出す */
  canHeart?: boolean;
}) {
  countRender("DmBubble");
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  // ふつうのメッセージアプリと同じく、ダブルタップで ❤️（押すのは 1 回ずつ数える）。吹き出しの上に大きなハートがぽんっと出る
  const lastTap = useRef(0);
  const [hearts, setHearts] = useState<number[]>([]);
  const tap = () => {
    if (m.status) {
      if (m.status === "failed") openFailedMenu(m);
      return;
    }
    const now = Date.now();
    if (now - lastTap.current < 320) {
      lastTap.current = 0;
      onDoubleTap(m);
      if (canHeart) setHearts((h) => [...h.slice(-1), now]);
    } else lastTap.current = now;
  };
  // 自分が送ったばかりの吹き出しは、入力欄のほうから、すっと上がって入る（iMessage・Messenger のように）。
  // 開いているあいだに届いた相手の吹き出しは、下からふわっと浮かぶ（さかのぼって出た過去の吹き出しは動かさない）。
  // 決めるのは吹き出しが出たときの 1 回だけ（一覧の行が別のメッセージに使い回されたら決め直す）
  const [sent, setSent] = useState(() => ({ id: m.id, play: entryOf(m, mine) }));
  if (sent.id !== m.id) setSent({ id: m.id, play: entryOf(m, mine) });
  // 同じ吹き出しを、さかのぼって戻ってきたときに浮かべ直さない
  useEffect(() => {
    if (sent.play === "rise") rememberArrival(sent.id);
  }, [sent]);
  // 吹き出しが出た時刻（このあとに付いたリアクションの札だけ、ぽんっと出す）
  const [born] = useState(nowMs);
  // 一度でもリアクションの札があったら、なくなっても並びを残す（最後の札もふわっと消えてから外す）
  const [hadReactions, setHadReactions] = useState(!!reactions?.length);
  if (reactions?.length && !hadReactions) setHadReactions(true);
  const pending = m.status === "sending";
  const failed = m.status === "failed";
  const media = !!(m.file || m.local);
  const content = edited ?? m.content;
  // 自分へのメンション（@みんなを含む）は吹き出しに色を付ける（LINE・Discord と同じ）
  const mentioned = !mine && mentionsMe(content, me);
  // のろしスタンプだけのメッセージは大きく出す（中の emoji タグ、のろしスタンプ、自分の絵文字セットの順に探す）
  const code = media ? "" : (content.trim().match(/^:([a-zA-Z0-9_+-]+):$/)?.[1] ?? "");
  const customs = useMyLists((s) => s.emojis);
  const stampUri = code ? (ownEmojiUrl(m.emojis, code) ?? stampByShortcode(code)?.uri ?? customs.find((c) => c.shortcode === code)?.url) : undefined;
  // リンク・nostr: の参照・ハッシュタグ・カスタム絵文字を押せる・見えるようにする。画像・動画の URL は吹き出しの下に出す
  const segments = useMemo(
    () => (media || m.x?.poll ? [] : parseContent(content, Object.entries(m.emojis ?? {}).map(([k, url]) => ["emoji", k, url]))),
    [content, m.emojis, media, m.x?.poll],
  );
  const { images, videos, embeds, textSegments, profileCard, body } = useMemo(() => splitSegments(segments, content), [segments, content]);
  // 絵文字だけ（3 つまで）のメッセージは、吹き出しの地なしで大きく出す（送れなかったものは、わかるよう吹き出しのまま）
  const jumbo =
    !failed && !stampUri && !m.x?.poll && embeds.length === 0 && !profileCard && textSegments.every((x) => x.type === "text")
      ? jumboEmojiCount(body)
      : 0;
  // リンクのプレビューは、自分とフォローしている人のメッセージだけ（知らない人のリンクを開いただけで、読んだことが相手のサイトにわからないように）
  const follows = useFollows();
  const linkPreviews = usePrefs((p) => p.linkPreviews);
  const previewLink =
    linkPreviews && embeds.length === 0 && !profileCard && images.length === 0 && videos.length === 0 && (mine || follows.has(m.sender))
      ? (textSegments.find((x): x is Extract<Segment, { type: "link" }> => x.type === "link")?.url ?? null)
      : null;
  // まとまりの中の吹き出しは、つながって見えるよう内側の角を小さく（Messenger と同じ。しっぽは付けない）
  const near = 5;
  const corners = mine
    ? { borderTopRightRadius: head ? 18 : near, borderBottomRightRadius: tail ? 18 : near }
    : { borderTopLeftRadius: head ? 18 : near, borderBottomLeftRadius: tail ? 18 : near };
  // パソコン（Web 版・Mac アプリ）では、マウスを乗せると吹き出しの横にリアクション・返信のボタンを出す（長押しに気づかなくても使えるように）
  const [hover, setHover] = useState(false);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverable = Platform.OS === "web" && !m.status;
  // ボタンへ動かすあいだに消えないよう、離れてから少し待って隠す
  const enter = () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    setHover(true);
  };
  const leave = () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => setHover(false), 250);
  };
  useEffect(() => () => void (leaveTimer.current && clearTimeout(leaveTimer.current)), []);
  const bubbleBody = (
    <>
    {/* 左へはらうと返信（送っている途中・送れなかったものは返信できない） */}
      <SwipeReply enabled={!!onReply && !m.status} onReply={() => onReply?.(m)} rowStyle={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
        {hover ? (
          <View
            className="absolute top-0 flex-row gap-[4px]"
            style={mine ? { right: "100%", paddingRight: 6 } : { left: "100%", paddingLeft: 6 }}
          >
            <HoverButton icon="smile" label={t("リアクション・スタンプ・コピー")} onPress={() => onMenu(m)} />
            {onReply ? <HoverButton icon="corner-left" label={t("返信")} onPress={() => onReply(m)} /> : null}
          </View>
        ) : null}
        {/* 相手のまとまりの最後にだけアイコン（ほかは同じ幅をあけてそろえる） */}
        {!mine ? (
          <View style={{ width: 28 }}>
            {tail ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t("プロフィールを開く")} onPress={() => router.push(`/user/${m.sender}`)}>
                <Avatar pubkey={m.sender} size={28} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        <View className="shrink gap-[3px]" style={{ alignItems: mine ? "flex-end" : "flex-start", minWidth: 0 }}>
          {head && group && !mine ? <SenderName pubkey={m.sender} nicks={nicks} /> : null}
          {head && m.proto === "nip04" ? <Tag kind="legacy" label={t("NIP-04 旧形式")} size={9} /> : null}
          {m.replyTo ? <ReplyQuote target={replyTarget} mine={mine} onPress={() => onJump(m.replyTo!)} /> : null}
          {m.x?.poll && tally && !media ? (
            <PollCard
              m={m}
              tally={tally}
              mine={mine}
              canVote={!!onVote && !m.status}
              onVote={(choices) => onVote?.(m, choices)}
              onLongPress={pending || failed ? undefined : () => onMenu(m)}
            />
          ) : media ? (
            <DmMedia
              file={m.file}
              local={m.local}
              dim={pending || failed}
              onPress={failed ? () => openFailedMenu(m) : undefined}
              onLongPress={pending || failed ? undefined : () => onMenu(m)}
            />
          ) : stampUri ? (
            <Pressable onPress={tap} onLongPress={() => onMenu(m)} delayLongPress={350} accessibilityHint={t("ダブルタップで ❤️、長押しで返信・リアクション")}>
              <Image
                source={stampUri}
                style={{ width: 120, height: 120, opacity: pending || failed ? 0.55 : 1 }}
                contentFit="contain"
                accessibilityLabel={t("スタンプ {code}", { code })}
              />
            </Pressable>
          ) : jumbo > 0 ? (
            <Pressable
              testID="dm-jumbo"
              accessibilityRole="button"
              accessibilityLabel={t("{who}、{time}：{text}", { who: mine ? t("あなた") : t("相手"), time: clockTime(m.createdAt), text: body.trim() })}
              onPress={tap}
              onLongPress={() => onMenu(m)}
              delayLongPress={350}
              accessibilityHint={t("ダブルタップで ❤️、長押しで返信・転送・コピー")}
              style={{ opacity: pending ? 0.6 : 1, paddingHorizontal: 2 }}
            >
              <Txt style={{ fontSize: jumboSize(jumbo), lineHeight: Math.round(jumboSize(jumbo) * 1.22) }} maxFontSizeMultiplier={1.3}>
                {body.trim()}
              </Txt>
            </Pressable>
          ) : body ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("{who}、{time}：{text}", { who: mine ? t("あなた") : t("相手"), time: clockTime(m.createdAt), text: body })}
              onPress={tap}
              onLongPress={() => onMenu(m)}
              delayLongPress={350}
              accessibilityHint={t("ダブルタップで ❤️、長押しで返信・転送・コピー")}
              style={{
                ...(pop
                  ? {
                      // ポップ：自分は淡いピンク・相手は白（メンションは淡い水色）。太い線と、小さなずらした影
                      backgroundColor: failed ? colors.soft : mine ? skin.hi.like : mentioned ? skin.hi.reply : colors.panel,
                      borderWidth: chipLine,
                      borderColor: failed ? colors.hot : skin.ink,
                      boxShadow: `2px 2px 0 ${skin.ink}`,
                      marginRight: 2,
                      marginBottom: 2,
                    }
                  : {
                      backgroundColor: failed || mentioned ? colors.soft : mine ? colors.accent : colors.chip,
                      borderWidth: failed || mentioned ? 1.5 : 0,
                      borderColor: failed ? colors.hot : colors.accent,
                    }),
                borderRadius: 18,
                ...corners,
                paddingVertical: 8,
                paddingHorizontal: 13,
                maxWidth: "100%",
                // 届くまでは少し淡く（Web 版は届いたらすっと濃くなる）
                opacity: pending ? 0.7 : 1,
                ...BUBBLE_FADE,
              }}
            >
              {pop && (mine || mentioned) && !failed ? (
                // 淡い色の地なので、夜でも濃い文字で
                <PaletteScope theme={paperTheme(colors)}>
                  <BodyText tone="fg">
                    {textSegments.map((seg, i) => (
                      <DmSegment key={i} seg={seg} tone="fg" />
                    ))}
                  </BodyText>
                  {edited !== undefined ? (
                    <Txt tone="sub" className="mt-[1px] text-[10.5px]">
                      {t("編集済み")}
                    </Txt>
                  ) : null}
                </PaletteScope>
              ) : (
                <>
              <BodyText tone={mine && !failed && !pop ? "panel" : "fg"}>
                {textSegments.map((seg, i) => (
                  <DmSegment key={i} seg={seg} tone={mine && !failed && !pop ? "panel" : "accent"} />
                ))}
              </BodyText>
              {edited !== undefined ? (
                <Txt tone={mine && !failed && !pop ? "panel" : "sub"} className="mt-[1px] text-[10.5px]" style={{ opacity: 0.8 }}>
                  {t("編集済み")}
                </Txt>
              ) : null}
                </>
              )}
            </Pressable>
          ) : null}
          <DmEmbeds embeds={embeds} profile={profileCard} link={previewLink} onLongPress={pending || failed ? undefined : () => onMenu(m)} />
          {images.length > 0 ? (
            <View style={{ width: 240 }}>
              <Gallery images={images.map((x) => ({ url: x.url, meta: x.meta }))} />
            </View>
          ) : null}
          {videos.map((v) => (
            <View key={v.url} style={{ width: 260 }}>
              <VideoPlayer url={v.url} />
            </View>
          ))}
          {hadReactions ? <ReactionChips groups={reactions ?? NO_GROUPS} me={me} onPress={(g) => onReact(m, g)} since={born} /> : null}
          {/* 時刻は会話の真ん中に出す（間があいたとき）。自分のものは、届いたかどうかだけ（いちばん新しいもの・送っている途中・送れなかったもの） */}
          {mine && (m.status || last) ? (
            <StatusSwap status={m.status ?? "sent"}>
              <DeliveryMark m={m} last={last} />
            </StatusSwap>
          ) : null}
          {hearts.length > 0 ? (
            <View pointerEvents="none" style={HEART_LAYER}>
              {hearts.map((at) => (
                <FxOnce key={at} kind="heart" onDone={() => setHearts((h) => h.filter((x) => x !== at))} style={HEART_BOX}>
                  <Txt testID="dm-heart" maxFontSizeMultiplier={1} style={{ fontSize: 44, lineHeight: 52 }}>
                    ❤️
                  </Txt>
                </FxOnce>
              ))}
            </View>
          ) : null}
        </View>
      </SwipeReply>
    </>
  );
  return (
    <View
      onPointerEnter={hoverable ? enter : undefined}
      onPointerLeave={hoverable ? leave : undefined}
      style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "86%", marginTop: head ? 10 : 2 }}
    >
      {sent.play ? (
        <Enter playKey={sent.id} kind={sent.play}>
          {bubbleBody}
        </Enter>
      ) : (
        bubbleBody
      )}
    </View>
  );
});

const NO_GROUPS: ReactionGroup[] = [];

/** Web 版：届くまで淡くしていた吹き出しが、届いたらすっと濃くなる（iPhone・Android は style の transition を読まない） */
const BUBBLE_FADE = (Platform.OS === "web" ? { transitionProperty: "opacity", transitionDuration: `${DURATION.crossfade}ms` } : {}) as object;

/** いまの時刻。描くあいだに呼ぶので、関数で包む */
const nowMs = () => Date.now();

/** 開いているあいだに届いた（書かれて少ししかたっていない）とみなす長さ（秒）。相手の端末の時計のずれも見込む */
const ARRIVAL_SEC = 30;
/** 浮かべた吹き出し（さかのぼって戻ってきたとき・開き直したときに、もう一度浮かべない） */
const arrived = new Set<string>();
function rememberArrival(id: string) {
  arrived.add(id);
  if (arrived.size > 300) arrived.delete(arrived.values().next().value as string);
}

/** 吹き出しの出方：自分が送ったばかりなら send（入力欄から上がる）、届いたばかりの相手のものなら rise（下からふわっと）、ほかは動かさない */
function entryOf(m: DmMessage, mine: boolean): "send" | "rise" | null {
  if (mine) return justSent(m) ? "send" : null;
  if (m.status || arrived.has(m.id)) return null;
  return Math.abs(nowMs() / 1000 - m.createdAt) < ARRIVAL_SEC ? "rise" : null;
}

/**
 * 送信中 → 送信済み・送れませんでした の入れ替わり。新しい表示がふわっと出る（ぱっと替わらない）。
 * 送れなかったときは、小さく横に首を振る。最初に出たときは動かさない
 */
function StatusSwap({ status, children }: { status: string; children: ReactNode }) {
  const [seen, setSeen] = useState({ status, n: 0 });
  if (seen.status !== status) setSeen({ status, n: seen.n + 1 });
  const fails = useRiseCount(status === "failed");
  return (
    <Enter playKey={seen.n > 0 ? `s${seen.n}` : null} kind="fade">
      <Kick fire={fails} kind="shake" swap>
        {children}
      </Kick>
    </Enter>
  );
}

/** 吹き出しの操作（会話の画面が 1 つだけ作り、同じものを渡し続ける） */
export type BubbleActions = {
  menu: (m: DmMessage) => void;
  react: (m: DmMessage, g: ReactionGroup) => void;
  doubleTap: (m: DmMessage) => void;
  jump: (id: string) => void;
  vote: (m: DmMessage, choices: number[]) => void;
  reply: (m: DmMessage) => void;
  members: () => void;
};

/** 送ったばかり（送っている途中で、押してから少ししかたっていない）の吹き出しか */
function justSent(m: DmMessage): boolean {
  return m.status === "sending" && Date.now() / 1000 - m.createdAt < 5;
}

/** ダブルタップのハートを、吹き出しのまんなかに重ねる */
const HEART_LAYER = { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" } as const;
const HEART_BOX = { position: "absolute", width: 64, height: 64, alignItems: "center", justifyContent: "center" } as const;

/** 一覧の 1 行の吹き出し（探したもの・返信先へ移ったものは、少しのあいだ色を付ける） */
export const MessageRow = memo(function MessageRow({
  highlighted,
  actions,
  canSign,
  ...bubble
}: {
  m: DmMessage;
  highlighted: boolean;
  mine: boolean;
  last: boolean;
  head: boolean;
  tail: boolean;
  group: boolean;
  replyTarget?: DmMessage;
  reactions?: ReactionGroup[];
  me: string | null;
  actions: BubbleActions;
  canSign: boolean;
  edited?: string;
  tally?: PollTally;
  nicks?: Map<string, string>;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ marginHorizontal: -12, paddingHorizontal: 12, backgroundColor: highlighted ? withAlpha(colors.accent, 0.13) : undefined }}>
      <Bubble
        {...bubble}
        onMenu={actions.menu}
        onReact={actions.react}
        onDoubleTap={actions.doubleTap}
        onJump={actions.jump}
        onVote={canSign ? actions.vote : undefined}
        onReply={canSign ? actions.reply : undefined}
        canHeart={canSign}
      />
    </View>
  );
});
