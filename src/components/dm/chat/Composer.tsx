// DM の入力欄（Composer）と、そのまわり：下書きの保存・「@」の候補・編集中と返信先の帯・送る前の写真と動画の欄（StagedTray）
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { AppState, Platform, Pressable, ScrollView, TextInput, View } from "react-native";

import { Enter } from "@/components/Enter";
import { useLeaving } from "@/components/leaving";
import { MOTION, Squish } from "@/components/motion";
import { Vanish } from "@/components/Vanish";
import { FocusRing } from "@/components/TextField";
import { MentionSuggestions } from "@/components/dm/ChatExtras";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { explainReadonly } from "@/components/note/noteMenu";
import { displayName } from "@/lib/format";
import type { PickedMedia } from "@/lib/upload";
import { mentionQuery } from "@/nostr/dm/extras";
import type { DmMessage } from "@/nostr/dm/types";
import { loadDraft, saveDraft, useConvPrefs } from "@/nostr/dm/convPrefs";
import { useWide } from "@/hooks/useWide";
import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";
import { previewText } from "@/components/dm/chat/messageActions";

/** 何も打っていないとき、ひと押しで送る絵文字 */
export const QUICK_HEART = "❤️";

/** 送る前の欄に置ける写真・動画の数 */
export const MAX_STAGED = 10;

/** 下書きを端末に書くまでの間（打つたびに書かない。iPhone は SQLite へ同期で書く。投稿画面と同じ長さ） */
const DRAFT_SAVE_MS = 400;

/**
 * 下書きを、打ち終わって少ししてから書く。会話を替える・閉じる・裏に回る・入力欄を離れるときは、すぐ書く
 * （書くのを待つあいだにアカウントを替えたら、前のアカウントの下書きは書かない）
 */
function draftSaver() {
  let pending: { owner: string | null; peer: string; text: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const p = pending;
    pending = null;
    if (p && p.owner === useConvPrefs.getState().owner) saveDraft(p.peer, p.text);
  };
  const schedule = (peer: string, text: string) => {
    if (pending && pending.peer !== peer) flush();
    if (timer) clearTimeout(timer);
    timer = null;
    // 端末にあるものと同じなら書かない（開いたとき・打ち直して元に戻ったとき）
    if (loadDraft(peer) === text) {
      pending = null;
      return;
    }
    pending = { owner: useConvPrefs.getState().owner, peer, text };
    timer = setTimeout(flush, DRAFT_SAVE_MS);
  };
  return { schedule, flush };
}

/** 会話の画面から入力欄を動かすもの（送るときに文を読む・空にする・編集の文を入れる） */
export type ComposerHandle = {
  read: () => { text: string; picked: Record<string, string> };
  setText: (t: string | ((prev: string) => string)) => void;
  clear: () => void;
  focus: () => void;
};

/**
 * 入力欄と、そのまわり（「@」の候補・編集中・返信先・送る前の写真）。打っている文はここだけが持つ
 * （会話の画面が持つと、1 文字打つたびに吹き出しを全部描き直していた）
 */
export function Composer({
  ref,
  peer,
  group,
  canSign,
  members,
  nicks,
  editing,
  onCancelEdit,
  replyTo,
  onCancelReply,
  staged,
  onUnstage,
  uploading,
  onAttach,
  onDraw,
  onSend,
  onHeart,
  onOpenLater,
  onOpenStamps,
}: {
  ref: Ref<ComposerHandle>;
  peer: string;
  group: boolean;
  canSign: boolean;
  members: string[];
  nicks: Map<string, string>;
  editing: DmMessage | null;
  onCancelEdit: () => void;
  replyTo: DmMessage | null;
  onCancelReply: () => void;
  staged: PickedMedia[];
  onUnstage: (index: number) => void;
  uploading: boolean;
  onAttach: () => void;
  /** 手書きメモ（落書きのキャンバスを開く） */
  onDraw: () => void;
  onSend: () => void;
  onHeart: () => void;
  onOpenLater: () => void;
  onOpenStamps: () => void;
}) {
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  const { wide } = useWide();
  const input = useRef<TextInput>(null);
  // 書きかけは会話ごとに端末に残す（ほかの会話を見て戻っても消えない）
  // （開き直した直後は、会話の設定を読み終わってから下書きを読む）
  const prefsOwner = useConvPrefs((s) => s.owner);
  const draftKey = prefsOwner ? `${prefsOwner}:${peer}` : "";
  const [text, setText] = useState(() => loadDraft(peer));
  const [draftFor, setDraftFor] = useState(draftKey);
  if (draftFor !== draftKey) {
    setDraftFor(draftKey);
    // 別の会話へ移ったら、その会話の下書きに替える（設定を読み込む前に打ち始めていたら、それを残す）
    if (draftFor) setText(draftKey ? loadDraft(peer) : "");
    else if (draftKey) setText((t) => t || loadDraft(peer));
  }
  const [saver] = useState(draftSaver);
  useEffect(() => {
    if (draftKey && draftFor === draftKey) saver.schedule(peer, text);
  }, [peer, draftKey, draftFor, text, saver]);
  // 閉じる・裏に回る・Web 版でページを離れるときは、待たずに書く
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => st !== "active" && saver.flush());
    const web = Platform.OS === "web" && typeof window !== "undefined";
    if (web) window.addEventListener("pagehide", saver.flush);
    return () => {
      sub.remove();
      if (web) window.removeEventListener("pagehide", saver.flush);
      saver.flush();
    };
  }, [saver]);
  // 打った「@名前」と、その人（送るときに nostr:npub… に置き換える）
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [inputFocused, setInputFocused] = useState(false);
  useImperativeHandle(
    ref,
    () => ({
      read: () => ({ text, picked }),
      setText,
      clear: () => {
        setText("");
        setPicked({});
      },
      focus: () => input.current?.focus(),
    }),
    [text, picked],
  );
  // 打っているところの「@…」（グループの参加者の候補を出す）
  const mention = group ? mentionQuery(text) : null;
  const replyName = useProfileValue(replyTo?.sender);
  const typed = text.trim().length > 0;
  // 送るボタンと ❤️ の入れ替わり（入れ替わった回数。0 のあいだは動かさない）
  const sendMode = typed || staged.length > 0;
  const [sendSwap, setSendSwap] = useState({ mode: sendMode, n: 0 });
  if (sendSwap.mode !== sendMode) setSendSwap({ mode: sendMode, n: sendSwap.n + 1 });
  return (
    <>
      {group && mention !== null && canSign ? (
        <MentionSuggestions
          members={members}
          query={mention}
          nicks={nicks}
          onPick={(label, pubkey) => {
            // 打っている「@…」を、選んだ名前に置き換える
            setText((t) => `${t.replace(/@[^\s@]{0,20}$/, "")}${label} `);
            if (pubkey) setPicked((p) => ({ ...p, [label]: pubkey }));
            input.current?.focus();
          }}
        />
      ) : null}
      {editing ? (
        // 編集・返信の帯は、入力欄のうしろから、すっと出る
        <Enter playKey={editing.id} kind="rise">
        <View className="mx-[10px] mb-[-2px] flex-row items-center gap-[8px] rounded-t-[14px] bg-soft px-[12px] py-[7px]">
          <Icon name="edit" size={14} tone="accent" />
          <View className="flex-1">
            <Txt tone="accent" className="text-[11.5px] font-bold" numberOfLines={1}>
              {t("メッセージを編集中")}
            </Txt>
            <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
              {previewText(editing)}
            </Txt>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("編集をやめる")}
            hitSlop={8}
            onPress={() => {
              onCancelEdit();
              setText("");
            }}
          >
            <Icon name="close" size={16} tone="sub" />
          </Pressable>
        </View>
        </Enter>
      ) : null}
      {replyTo ? (
        <Enter playKey={replyTo.id} kind="rise">
        <View
          className="mx-[10px] mb-[-2px] flex-row items-center gap-[8px] rounded-t-[14px] bg-chip px-[12px] py-[7px]"
          style={pop ? { backgroundColor: colors.panel, borderWidth: chipLine, borderColor: skin.ink, borderBottomWidth: 0, marginBottom: 0, borderLeftWidth: 5, borderLeftColor: skin.hi.like } : undefined}
        >
          <Icon name="corner-left" size={14} tone="accent" />
          <View className="flex-1">
            <Txt tone="accent" className="text-[11.5px] font-bold" numberOfLines={1}>
              {t("{name} に返信", { name: displayName(replyName, replyTo.sender) })}
            </Txt>
            <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
              {previewText(replyTo)}
            </Txt>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={t("返信をやめる")} hitSlop={8} onPress={onCancelReply}>
            <Icon name="close" size={16} tone="sub" />
          </Pressable>
        </View>
        </Enter>
      ) : null}
      {/* 置いたものがなくなっても、消える動きのあいだは並びを残す（StagedTray が自分で消える） */}
      <StagedTray items={staged} onRemove={onUnstage} onAdd={canSign && !uploading ? onAttach : undefined} />
      <View className="flex-row items-end gap-[4px] px-[8px] pb-[8px] pt-[6px]">
        <ComposerIcon icon="image-plus" label={t("写真・動画を送る（暗号化）")} dim={!canSign || uploading} onPress={!canSign ? explainReadonly : uploading ? undefined : onAttach} />
        <ComposerIcon icon="pencil" label={t("手書きメモを送る（暗号化）")} dim={!canSign || uploading} onPress={!canSign ? explainReadonly : uploading ? undefined : onDraw} />
        <ComposerIcon icon="clock" label={t("あとで送る（予約・タイムカプセル）")} dim={!canSign} onPress={canSign ? onOpenLater : explainReadonly} />
        <ComposerIcon
          icon="poll"
          label={t("投票を作る")}
          dim={!canSign}
          onPress={canSign ? () => router.push({ pathname: "/dm/new-poll", params: { conv: peer } }) : explainReadonly}
        />
        <View
          className="ml-[2px] min-h-[38px] flex-1 flex-row items-center gap-[2px] rounded-[20px] pl-[14px] pr-[4px]"
          style={pop ? { backgroundColor: colors.panel, borderWidth: chipLine, borderColor: skin.ink } : { backgroundColor: colors.chip, borderWidth: 1.5, borderColor: "transparent" }}
        >
          {/* 打っているあいだの縁と明るい地は、すっと浮かび上がる（TextField と同じ） */}
          <FocusRing on={inputFocused} radius={20} />
          <TextInput
            ref={input}
            underlineColorAndroid="transparent"
            onFocus={() => setInputFocused(true)}
            onBlur={() => {
              setInputFocused(false);
              saver.flush();
            }}
            value={text}
            onChangeText={setText}
            placeholder={wide ? t("メッセージ（Enter で送信・Shift + Enter で改行）") : "Aa"}
            placeholderTextColor={colors.sub}
            selectionColor={colors.accent}
            accessibilityLabel={t("メッセージ")}
            editable={canSign}
            multiline
            // パソコンでは Enter で送る（Shift + Enter で改行。日本語の変換中の Enter は送らない）
            onKeyPress={
              wide
                ? (e) => {
                    const ev = e as unknown as { key: string; shiftKey?: boolean; nativeEvent: { isComposing?: boolean; keyCode?: number }; preventDefault: () => void };
                    if (ev.key !== "Enter" || ev.shiftKey || ev.nativeEvent.isComposing || ev.nativeEvent.keyCode === 229) return;
                    ev.preventDefault();
                    onSend();
                  }
                : undefined
            }
            style={{
              // Web 版で、打っているあいだの板（FocusRing）より上に描く
              position: "relative",
              flex: 1,
              minWidth: 0,
              maxHeight: 120,
              color: colors.fg,
              fontSize: 16,
              lineHeight: 22,
              paddingVertical: 9,
              paddingHorizontal: 0,
              outlineWidth: 0,
              outlineStyle: "none" as never,
            }}
          />
          <Squish
            accessibilityRole="button"
            accessibilityLabel={t("スタンプ・絵文字")}
            onPress={canSign ? onOpenStamps : explainReadonly}
            hitSlop={6}
            to={MOTION.pressIcon}
            style={{ opacity: canSign ? 1 : 0.45 }}
          >
            <View className="h-[36px] w-[32px] items-center justify-center">
              <Icon name="smile" size={21} tone="accent" />
            </View>
          </Squish>
        </View>
        {/* 打ちはじめると ❤️ が送るボタンに、消すと ❤️ に、ふわっと入れ替わる（開いたときは動かさない）。
            大きさは変えない（打ってすぐ押しても、押す場所が動かない） */}
        <Enter playKey={sendSwap.n > 0 ? `b${sendSwap.n}` : null} kind="fade">
          {sendMode ? (
            <Squish
              accessibilityRole="button"
              accessibilityLabel={t("送信")}
              onPress={canSign ? onSend : explainReadonly}
              onLongPress={canSign && typed && staged.length === 0 ? onOpenLater : undefined}
              hitSlop={4}
              to={MOTION.pressIcon}
              style={{ opacity: canSign ? 1 : 0.4 }}
            >
              {pop ? (
                // ポップ：黄の丸に太い線とずらした影（ホームの投稿のボタンと同じ形）
                <View className="h-[38px] w-[40px] items-center justify-center">
                  <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: skin.hi.fab, borderWidth: chipLine, borderColor: skin.ink, boxShadow: `2px 2px 0 ${skin.ink}` }}>
                    <Icon name="send" size={18} color={skin.hi.hiText} weight={2.6} />
                  </View>
                </View>
              ) : (
                <View className="h-[38px] w-[40px] items-center justify-center">
                  <Icon name="send" size={23} tone="accent" />
                </View>
              )}
            </Squish>
          ) : (
            // 何も打っていないときは ❤️ をひと押しで送る（Messenger の「いいね」と同じ置き方）
            <Squish
              accessibilityRole="button"
              accessibilityLabel={t("❤️ を送る")}
              onPress={canSign ? onHeart : explainReadonly}
              hitSlop={4}
              to={MOTION.pressIcon}
              style={{ opacity: canSign ? 1 : 0.4 }}
            >
              <View className="h-[38px] w-[40px] items-center justify-center">
                <Txt className="text-[25px] leading-[30px]" maxFontSizeMultiplier={1}>
                  {QUICK_HEART}
                </Txt>
              </View>
            </Squish>
          )}
        </Enter>
      </View>
    </>
  );
}

/** 入力欄の左のボタン（写真・あとで送る） */
function ComposerIcon({ icon, label, dim, onPress }: { icon: "image-plus" | "pencil" | "clock" | "poll"; label: string; dim?: boolean; onPress?: () => void }) {
  const { pop } = useSkin();
  return (
    <Squish accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4} to={MOTION.pressIcon} style={{ opacity: dim ? 0.45 : 1 }}>
      <View className="h-[38px] w-[36px] items-center justify-center">
        <Icon name={icon} size={23} tone={pop ? "fg" : "accent"} weight={pop ? 2.5 : 2.2} />
      </View>
    </Squish>
  );
}

/** 置いた写真・動画の見分け（同じものは同じ文字。外す・足すで変わらない） */
const stagedIds = new WeakMap<PickedMedia, string>();
let stagedSeq = 0;
function stagedKey(m: PickedMedia): string {
  let k = stagedIds.get(m);
  if (!k) {
    k = `st${++stagedSeq}`;
    stagedIds.set(m, k);
  }
  return k;
}

/**
 * 送る前の欄：置いた写真・動画を並べる（× で外す・＋ で足す）。送信を押すまで送らない。
 * 欄は入力欄のうしろからすっと出て、あとから足したものはぽんっと出る。× で外したものは縮みながら薄くなって消え、
 * 全部なくなったら（送った・最後の 1 つを外した）欄ごと消える。データはすぐ外すので、消えている途中のものは送らない
 */
function StagedTray({ items, onRemove, onAdd }: { items: PickedMedia[]; onRemove: (index: number) => void; onAdd?: () => void }) {
  const { colors } = useTheme();
  const { shown, drop, clear } = useLeaving(items, stagedKey);
  const open = shown.length > 0;
  // 欄が出たときにあったもの（欄ごと上がってくるので、1 つずつは弾ませない）
  const [base, setBase] = useState(() => new Set(items.map(stagedKey)));
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setBase(new Set(items.map(stagedKey)));
  }
  if (!open) return null;
  const emptied = items.length === 0;
  return (
    <Vanish gone={emptied} onGone={clear}>
      <Enter playKey="tray" kind="rise">
        <View
          accessibilityLabel={emptied ? undefined : t("送る前の写真・動画 {n} 個", { n: items.length })}
          className="mx-[10px] mb-[6px] rounded-[16px] bg-chip px-[8px] py-[8px]"
        >
          <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollsToTop={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 8, paddingRight: 4 }}>
            {shown.map((sh) => {
              const m = sh.item;
              const i = sh.gone ? -1 : items.indexOf(m);
              const video = m.mime.startsWith("video/");
              return (
                // 入れもの（Vanish・Enter）は、出ているものも消えている途中のものも同じにする（替えると写真を読み直して一瞬白くなる）
                <Vanish key={sh.key} gone={sh.gone && !emptied} onGone={() => drop(sh.key)}>
                  <Enter playKey={base.has(sh.key) ? null : sh.key} kind="pop">
                    <View className="h-[72px] w-[72px] overflow-hidden rounded-[12px]" style={{ backgroundColor: colors.panel }}>
                      {video ? (
                        <View className="flex-1 items-center justify-center">
                          <Icon name="play" size={24} tone="sub" />
                        </View>
                      ) : (
                        <Image source={{ uri: m.uri }} style={{ width: 72, height: 72 }} contentFit="cover" accessibilityLabel={i < 0 ? undefined : t("置いた写真")} />
                      )}
                      {video ? (
                        <View pointerEvents="none" className="absolute bottom-[4px] left-[4px] rounded-[6px] px-[4px]" style={{ backgroundColor: "rgba(0,0,0,0.55)" }}>
                          <Txt className="text-[10px] font-bold" style={{ color: "#fff" }} maxFontSizeMultiplier={1}>
                            {t("動画")}
                          </Txt>
                        </View>
                      ) : null}
                      {i < 0 ? null : (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={video ? t("{n} つ目の動画を外す", { n: i + 1 }) : t("{n} つ目の写真を外す", { n: i + 1 })}
                          onPress={() => onRemove(i)}
                          hitSlop={8}
                          className="absolute right-[4px] top-[4px] h-[22px] w-[22px] items-center justify-center rounded-full"
                          style={{ backgroundColor: "rgba(0,0,0,0.6)" }}
                        >
                          <Icon name="close" size={13} color="#fff" weight={2.6} />
                        </Pressable>
                      )}
                    </View>
                  </Enter>
                </Vanish>
              );
            })}
            {onAdd && !emptied && items.length < MAX_STAGED ? (
              <Squish accessibilityRole="button" accessibilityLabel={t("写真・動画を足す")} onPress={onAdd} to={MOTION.pressIcon}>
                <View className="h-[72px] w-[72px] items-center justify-center rounded-[12px] border border-dashed" style={{ borderColor: colors.sub }}>
                  <Icon name="plus" size={22} tone="sub" />
                </View>
              </Squish>
            ) : null}
          </ScrollView>
        </View>
      </Enter>
    </Vanish>
  );
}
