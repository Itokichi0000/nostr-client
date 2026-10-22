import { nip19 } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionSigners, useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, ScrollView, TextInput, useWindowDimensions, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { DeliveryView } from "@/components/Delivery";
import { EmojiPicker } from "@/components/EmojiPicker";
import { Icon, type IconName } from "@/components/icons/Icon";
import { QuoteCard } from "@/components/note/NoteContent";
import { NoteBody } from "@/components/note/NoteRow";
import { closeSheet, openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { SchedulePicker, scheduleLabel } from "@/components/SchedulePicker";
import { VoiceRecorder, type Recorded } from "@/components/VoiceRecorder";
import { ScreenFrame } from "@/components/ScreenFrame";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useScreenWebKeys } from "@/hooks/useWebKeys";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { useDrafts, type SavedDraft } from "@/lib/drafts";
import { displayName, relativeTime, snippet } from "@/lib/format";
import { clearComposeSeed, peekComposeSeed } from "@/lib/composeSeed";
import { kv } from "@/lib/kv";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { imetaTag, pickMedia, uploadMedia, type UploadedMedia } from "@/lib/upload";
import { numberThread, splitThread, THREAD_CHUNK } from "@/lib/thread";
import { publishNote, signNote, type Delivery } from "@/nostr/actions";
import { schedulePost } from "@/nostr/scheduled";
import { VOICE_KIND } from "@/nostr/voice";
import { SIGNER_LABEL, useAccount, useAccounts } from "@/nostr/account";
import { searchDirectory, usePreloadProfiles, type DirectoryEntry } from "@/nostr/directory";
import { useNote } from "@/nostr/eventCache";
import { useMyLists } from "@/nostr/lists";
import { POLL_KIND, POLL_MAX_OPTIONS, POLL_MIN_OPTIONS, pollTags } from "@/nostr/polls";
import { useActiveRelays } from "@/nostr/userRelays";
import { ensureStampUrl, STAMPS } from "@/nostr/stamps";
import { useTheme } from "@/theme/ThemeProvider";

const draftKey = (kind: string) => `sats-os-nostr.draft.${kind}`;

type Draft = { text: string; mentions: [string, string][] };

function writeDraft(key: string, text: string, mentions: Map<string, string>) {
  if (text.trim()) kv.setItem(key, JSON.stringify({ text, mentions: [...mentions] } satisfies Draft));
  else kv.removeItem(key);
}

/** 保存してある書きかけ（以前の形式の、文だけのものも読む） */
function loadDraft(key: string): Draft {
  const raw = kv.getItem(key);
  if (!raw) return { text: "", mentions: [] };
  try {
    const d = JSON.parse(raw) as Partial<Draft>;
    if (typeof d?.text === "string") return { text: d.text, mentions: Array.isArray(d.mentions) ? d.mentions : [] };
  } catch {
    // 以前の形式（文だけ）
  }
  return { text: raw, mentions: [] };
}

/**
 * 入力の前後を比べて、変わったところの直後（＝カーソルの位置）を求める。
 * onSelectionChange は入力より遅れて届くことがあるので、こちらを基準にする
 */
function cursorAfterEdit(prev: string, next: string): number {
  const max = Math.min(prev.length, next.length);
  let head = 0;
  while (head < max && prev[head] === next[head]) head++;
  let tail = 0;
  while (tail < max - head && prev[prev.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  return next.length - tail;
}

/** カーソルの直前が「@名前」のときは、その名前（候補を出す） */
function mentionQuery(text: string, cursor: number): string | null {
  const m = text.slice(0, cursor).match(/(^|\s)@([^\s@]{0,30})$/);
  return m ? m[2] : null;
}

/** 投稿作成の下の小さな四角いボタン */
function ToolButton({
  icon,
  label,
  active,
  onPress,
}: {
  icon: IconName;
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active }}
      hitSlop={6}
      onPress={onPress}
      className={`h-[38px] w-[38px] items-center justify-center rounded-full ${active ? "bg-accent" : "bg-chip"}`}
    >
      <Icon name={icon} size={19} tone={active ? "panel" : "fg"} />
    </Pressable>
  );
}

function Suggestion({ entry, onPick }: { entry: DirectoryEntry; onPick: (e: DirectoryEntry) => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${entry.name} をメンション`}
      onPress={() => onPick(entry)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="flex-row items-center gap-[8px] px-[12px] py-[8px]"
    >
      <Avatar pubkey={entry.pubkey} size={24} />
      <Txt tone="accent" className="shrink text-[14px]" numberOfLines={1}>
        {entry.name}
      </Txt>
      {entry.nip05 ? (
        <Txt tone="sub" className="shrink text-[11px]" numberOfLines={1}>
          {entry.nip05}
        </Txt>
      ) : null}
    </Pressable>
  );
}

/** 下書きの一覧（シートの中）。押すと開き、× で消す */
function DraftList({ current, onPick }: { current: string | null; onPick: (d: SavedDraft) => void }) {
  const drafts = useDrafts((s) => s.drafts);
  const remove = useDrafts((s) => s.removeDraft);
  if (drafts.length === 0) {
    return (
      <Txt tone="sub" className="px-[16px] pb-[8px] text-[13px] leading-[20px]">
        下書きはまだありません。書きかけの文は「下書きに残して新しく書く」で、いくつでも残せます
      </Txt>
    );
  }
  return (
    <ScrollView style={{ maxHeight: 320 }}>
      {drafts.map((d) => (
        <View key={d.id} className={`flex-row items-center ${d.id === current ? "bg-soft" : ""}`}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`下書き「${snippet(d.text, 20)}」を開く`}
            onPress={() => onPick(d)}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            className="flex-1 gap-[2px] py-[10px] pl-[16px]"
          >
            <Txt className="text-[14px]" numberOfLines={2}>
              {d.text}
            </Txt>
            <Txt tone="sub" className="text-[11.5px]">
              {d.id === current ? "いま開いている · " : ""}
              {relativeTime(d.at)}
            </Txt>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`下書き「${snippet(d.text, 20)}」を消す`}
            hitSlop={6}
            onPress={() => remove(d.id)}
            className="h-[44px] w-[48px] items-center justify-center"
          >
            <Icon name="trash" size={16} tone="sub" />
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

/** 投票の締め切りの選択肢（秒。0 は締め切りなし） */
const POLL_DURATIONS: { label: string; seconds: number }[] = [
  { label: "1 時間", seconds: 3600 },
  { label: "6 時間", seconds: 6 * 3600 },
  { label: "1 日", seconds: 86400 },
  { label: "3 日", seconds: 3 * 86400 },
  { label: "1 週間", seconds: 7 * 86400 },
  { label: "なし", seconds: 0 },
];

type PollDraft = { options: string[]; multiple: boolean; seconds: number };

/** 投票の選択肢・1 つか複数か・締め切りを決める */
function PollEditor({ value, onChange }: { value: PollDraft; onChange: (v: PollDraft) => void }) {
  const setOption = (i: number, t: string) => onChange({ ...value, options: value.options.map((o, j) => (j === i ? t : o)) });
  return (
    <View className="mx-[14px] mb-[10px] gap-[8px] rounded-[18px] border border-line p-[12px]">
      <View className="flex-row items-center gap-[6px]">
        <Icon name="poll" size={15} tone="accent" weight={2.4} />
        <Txt round className="flex-1 text-[14px]">
          投票
        </Txt>
        <Txt tone="sub" className="text-[11.5px]">
          NIP-88
        </Txt>
      </View>
      {value.options.map((o, i) => (
        <View key={i} className="flex-row items-center gap-[6px]">
          <View className="flex-1">
            <TextField
              value={o}
              onChangeText={(t) => setOption(i, t)}
              placeholder={`選択肢 ${i + 1}`}
              accessibilityLabel={`選択肢 ${i + 1}`}
              maxLength={80}
            />
          </View>
          {value.options.length > POLL_MIN_OPTIONS ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`選択肢 ${i + 1} を消す`}
              hitSlop={6}
              onPress={() => onChange({ ...value, options: value.options.filter((_, j) => j !== i) })}
              className="h-[32px] w-[32px] items-center justify-center rounded-full bg-chip"
            >
              <Icon name="close" size={15} tone="sub" />
            </Pressable>
          ) : null}
        </View>
      ))}
      {value.options.length < POLL_MAX_OPTIONS ? (
        <Button
          size="sm"
          variant="accent"
          icon="plus"
          label="選択肢を足す"
          style={{ alignSelf: "flex-start" }}
          onPress={() => onChange({ ...value, options: [...value.options, ""] })}
        />
      ) : null}
      <View className="flex-row flex-wrap items-center gap-[6px]">
        <Txt tone="sub" className="text-[12px]">
          締め切り
        </Txt>
        {POLL_DURATIONS.map((d) => (
          <Button
            key={d.seconds}
            size="sm"
            label={d.label}
            variant={value.seconds === d.seconds ? "selected" : "outline"}
            accessibilityState={{ selected: value.seconds === d.seconds }}
            onPress={() => onChange({ ...value, seconds: d.seconds })}
          />
        ))}
      </View>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: value.multiple }}
        accessibilityLabel="いくつでも選べるようにする"
        onPress={() => onChange({ ...value, multiple: !value.multiple })}
        className="flex-row items-center gap-[8px]"
      >
        <View className={`h-[22px] w-[38px] justify-center rounded-full px-[2px] ${value.multiple ? "bg-accent" : "bg-line"}`}>
          <View className={`h-[18px] w-[18px] rounded-full bg-panel ${value.multiple ? "self-end" : "self-start"}`} />
        </View>
        <Txt className="text-[13px]">いくつでも選べるようにする</Txt>
      </Pressable>
    </View>
  );
}

/**
 * 投稿作成（新規・返信・引用）。@ に続けて名前を打つとフォロー中の人を候補に出す。
 * 書きかけの文は端末に保存しておき、閉じても次に開いたときに戻る
 */
/** 連投で、このタグをこの投稿に付けるか（絵文字・画像はその本文にあるときだけ。閲覧注意などは全部に） */
function tagBelongs(tag: string[], part: string): boolean {
  if (tag[0] === "emoji") return part.includes(`:${tag[1]}:`);
  if (tag[0] === "imeta") {
    const url = tag.find((v) => v.startsWith("url "))?.slice(4);
    return !url || part.includes(url);
  }
  return true;
}

export default function ComposeScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ reply?: string; quote?: string; text?: string }>();
  const me = useAccount((s) => s.pubkey);
  // 署名できるアカウントがいくつかあれば、切り替えずにほかのアカウントで投稿できる
  const signingAccounts = useAccounts().filter((a) => a.mode !== "readonly");
  const signers = useNDKSessionSigners();
  const profiles = useUserProfilesStore((s) => s.profiles);
  const [asPubkey, setAsPubkey] = useState(me);
  const author = signingAccounts.find((a) => a.pubkey === asPubkey) ?? signingAccounts.find((a) => a.pubkey === me);
  const authorPubkey = author?.pubkey ?? me;
  const myProfile = useProfileValue(authorPubkey ?? undefined);
  const mode = author?.mode ?? "readonly";
  const other = !!authorPubkey && authorPubkey !== me;
  const replyTo = useNote(params.reply);
  const quoted = useNote(params.quote);
  const isReply = !!params.reply;
  const isQuote = !!params.quote;
  const key = draftKey(isReply ? `reply:${params.reply}` : isQuote ? `quote:${params.quote}` : "new");

  const [draft] = useState(() => loadDraft(key));
  // 本文がリンク（satsosnostr:// や /compose?text=）から入ったときは、そのことを出す（知らずに送らないように）
  const [fromLink] = useState(() => typeof params.text === "string" && params.text.length > 0);
  // アプリの中から入れた文（今日のふりかえりなど）。新しい投稿のときだけ
  const [seeded] = useState(() => (params.text || params.reply || params.quote ? null : peekComposeSeed()));
  const [text, setText] = useState(() => params.text ?? seeded ?? draft.text);
  useEffect(() => clearComposeSeed(), []);
  const [cursor, setCursor] = useState(text.length);
  // 候補を入れた直後だけカーソルの位置を指定する（常に指定すると iOS で入力中にカーソルがちらつく）
  const [forcedSelection, setForcedSelection] = useState<{ start: number; end: number } | undefined>();
  const [busy, setBusy] = useState(false);
  // 送っている間の、リレーごとの届き具合
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [deliveryDone, setDeliveryDone] = useState(false);
  // 絵文字の一覧を開いているか、閲覧注意（NIP-36）を付けるか（付けるときは理由。空でもよい）
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  // 投票（新しい投稿のときだけ）。null なら投票なし
  const [poll, setPoll] = useState<PollDraft | null>(null);
  // 声ののろし（NIP-A0）：録った声を上げる（文の代わり）。新しい投稿のときだけ
  const [voiceOn, setVoiceOn] = useState(false);
  const [voice, setVoice] = useState<Recorded | null>(null);
  // のろし便：この時刻（秒）に上げる。null ならすぐ
  const [scheduleAt, setScheduleAt] = useState<number | null>(null);
  const pollRelays = useActiveRelays((st) => st.urls);
  const customEmojis = useMyLists((st) => st.emojis);
  // アップロード中の数と、アップロードした画像・動画（URL → imeta の情報）
  const [uploading, setUploading] = useState(0);
  const [media, setMedia] = useState<UploadedMedia[]>([]);
  const mediaServer = usePrefs((st) => st.mediaServer);
  // 候補から選んだメンション（「@名前」→ 公開鍵）。送るときに nostr:npub… に置き換える
  const mentions = useRef(new Map<string, string>(params.text ? [] : draft.mentions));
  // 送信が済んだら書きかけを保存し直さない
  const sent = useRef(false);
  // 下書きの一覧から開いた下書き（書きかけはその下書きに残す）
  const [draftId, setDraftId] = useState<string | null>(null);
  const draftIdRef = useRef<string | null>(null);
  const draftCount = useDrafts((st) => st.drafts.length);
  const latest = useRef(text);
  const input = useRef<TextInput>(null);

  const follows = useFollows();
  usePreloadProfiles(follows);
  const profileCount = useUserProfilesStore((s) => s.profiles.size);
  const query = mentionQuery(text, cursor);
  const suggestions = useMemo(
    () => (query === null ? [] : searchDirectory(query, follows, 6)),
    // 名簿が増えたら候補を出し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, follows, profileCount],
  );

  /** 書きかけを残す。一覧から開いた下書きならその下書きに、そうでなければいつもの場所に */
  const save = (t: string, m: Map<string, string>) => {
    if (sent.current) return;
    const id = draftIdRef.current;
    if (!id) return writeDraft(key, t, m);
    if (t.trim()) useDrafts.getState().keepDraft({ id, text: t, mentions: [...m] });
    else useDrafts.getState().removeDraft(id);
  };
  // 書きかけを保存（空になったら消す）。メンションの対応も一緒に残す
  useEffect(() => {
    latest.current = text;
    const id = setTimeout(() => save(text, mentions.current), 400);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, key]);
  // 閉じたときは待たずにすぐ保存する（閉じる直前に打った文も残す）
  useEffect(() => {
    const draftMentions = mentions.current;
    return () => save(latest.current, draftMentions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  /** 下書きを開く。いま書いている文は、下書きの一覧に残してから入れ替える */
  const openDraft = (d: SavedDraft) => {
    closeSheet();
    if (d.id === draftIdRef.current) return;
    if (text.trim()) useDrafts.getState().keepDraft({ id: draftIdRef.current ?? undefined, text, mentions: [...mentions.current] });
    // いつもの場所の書きかけは一覧に移したので消す
    if (!draftIdRef.current) kv.removeItem(key);
    draftIdRef.current = d.id;
    setDraftId(d.id);
    mentions.current = new Map(d.mentions);
    setText(d.text);
    setCursor(d.text.length);
    setForcedSelection({ start: d.text.length, end: d.text.length });
    feedback.tap();
  };
  /** いまの文を下書きの一覧に残して、空から書き始める */
  const stashDraft = () => {
    closeSheet();
    useDrafts.getState().keepDraft({ id: draftIdRef.current ?? undefined, text, mentions: [...mentions.current] });
    if (!draftIdRef.current) kv.removeItem(key);
    draftIdRef.current = null;
    setDraftId(null);
    mentions.current = new Map();
    setText("");
    setCursor(0);
    setPoll(null);
    toast("下書きに残しました");
    input.current?.focus();
  };
  const openSchedule = () =>
    openSheet({
      title: "のろし便（予約して上げる）",
      header: (
        <SchedulePicker
          onPick={(at) => {
            closeSheet();
            feedback.tap();
            setScheduleAt(at);
          }}
        />
      ),
      items: [
        ...(scheduleAt !== null ? [{ label: "予約をやめて、すぐ上げる", icon: "close" as const, onPress: () => setScheduleAt(null) }] : []),
        { label: "予約の一覧", icon: "list" as const, onPress: () => closeSheet(() => router.push("/scheduled")) },
      ],
    });
  const openDrafts = () =>
    openSheet({
      title: "下書き",
      header: <DraftList current={draftId} onPick={openDraft} />,
      items: text.trim()
        ? [{ label: "いまの文を下書きに残して、新しく書く", icon: "plus", onPress: stashDraft }]
        : [],
    });

  const pick = (entry: DirectoryEntry) => {
    const before = text.slice(0, cursor).replace(/@([^\s@]{0,30})$/, "");
    // 同じ名前の別の人をすでに入れていたら、印を変えて区別する（@mika と @mika_2）
    const baseLabel = `@${entry.name.replace(/\s+/g, "_")}`;
    let label = baseLabel;
    for (let i = 2; mentions.current.has(label) && mentions.current.get(label) !== entry.pubkey; i++) label = `${baseLabel}_${i}`;
    mentions.current.set(label, entry.pubkey);
    const next = `${before}${label} ${text.slice(cursor)}`;
    const at = before.length + label.length + 1;
    setText(next);
    setCursor(at);
    setForcedSelection({ start: at, end: at });
    feedback.tap();
    input.current?.focus();
  };

  /** カーソルの位置に文字を入れる */
  const insertText = (add: string) => {
    const at = cursor + add.length;
    setText(`${text.slice(0, cursor)}${add}${text.slice(cursor)}`);
    setCursor(at);
    setForcedSelection({ start: at, end: at });
    input.current?.focus();
  };

  const insertAt = () => {
    const pre = text.slice(0, cursor);
    const add = pre === "" || /\s$/.test(pre) ? "@" : " @";
    const at = cursor + add.length;
    setText(`${pre}${add}${text.slice(cursor)}`);
    setCursor(at);
    setForcedSelection({ start: at, end: at });
    input.current?.focus();
  };

  /** 写真ライブラリから選んで Blossom サーバーへ送り、本文の最後に URL を足す */
  const attach = async () => {
    let picked;
    try {
      picked = await pickMedia();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
      return;
    }
    for (const item of picked) {
      setUploading((n) => n + 1);
      try {
        const up = await uploadMedia(item, mediaServer);
        setMedia((m) => [...m, up]);
        setText((t) => `${t}${t && !t.endsWith("\n") ? "\n" : ""}${up.url}`);
        feedback.tap();
      } catch (e) {
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  /** 添付を外す（本文の URL も消す） */
  const detach = (url: string) => {
    setMedia((m) => m.filter((x) => x.url !== url));
    setText((t) =>
      t
        .split(url)
        .join("")
        .replace(/\n{3,}/g, "\n\n")
        .trimEnd(),
    );
  };
  const attached = media.filter((m) => text.includes(m.url));

  const body = () => {
    let out = text;
    // 長い名前から置き換える（「@mika」が「@mika_dev」の一部を置き換えないように）
    const labels = [...mentions.current.keys()].sort((a, b) => b.length - a.length);
    // 行頭か空白のあとにある印だけを置き換える（foo@mika.com のような文の一部は触らない）
    const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const label of labels)
      out = out.replace(
        new RegExp(`(^|\\s)${escape(label)}(?![\\w])`, "g"),
        (_m, pre: string) => `${pre}nostr:${nip19.npubEncode(mentions.current.get(label)!)}`,
      );
    // nevent に作者を入れておくと、NDK が引用元の人の p タグも付ける（note1… だと付かず、相手に通知が届かない）
    if (quoted)
      out = `${out.trim()}\n\nnostr:${nip19.neventEncode({ id: quoted.id, author: quoted.pubkey, relays: quoted.relay ? [quoted.relay.url] : [] })}`;
    return out;
  };

  /** 声ののろしを上げる：声を画像と同じサーバーへ置き、その URL を本文にして kind 1222 で上げる */
  const submitVoice = async () => {
    if (!voice || busy) return;
    if (scheduleAt !== null && scheduleAt <= Math.floor(Date.now() / 1000) + 30) {
      toast("予約の時刻を過ぎています。時刻を選び直してください", "error");
      return;
    }
    setBusy(true);
    try {
      setUploading((n) => n + 1);
      let up: UploadedMedia;
      try {
        up = await uploadMedia({ uri: voice.uri, mime: voice.mime }, mediaServer);
      } finally {
        setUploading((n) => n - 1);
      }
      const imeta = ["imeta", `url ${up.url}`, `m ${up.mime}`, `x ${up.sha256}`, `duration ${Math.max(1, Math.round(voice.seconds))}`];
      if (voice.waveform.length > 2) imeta.push(`waveform ${voice.waveform.join(" ")}`);
      const signer = other ? signers.get(authorPubkey!) : undefined;
      if (scheduleAt !== null) {
        const ev = await signNote(up.url, undefined, [imeta], signer, { kind: VOICE_KIND, createdAt: scheduleAt });
        await schedulePost([ev]);
        sent.current = true;
        feedback.sent();
        toast(`声ののろしを予約しました（${scheduleLabel(scheduleAt)}）`);
        goBack();
        return;
      }
      setDelivery({ targets: [], ok: [], failed: [] });
      setDeliveryDone(false);
      await publishNote(up.url, undefined, [imeta], setDelivery, signer, { kind: VOICE_KIND });
      sent.current = true;
      setDeliveryDone(true);
      feedback.sent();
      await new Promise((r) => setTimeout(r, 550));
      toast("声ののろしを上げました");
      goBack();
    } catch (e) {
      setDeliveryDone(true);
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
      setDelivery((d) => (d && d.targets.length > 0 ? d : null));
      setTimeout(() => setDelivery(null), 2500);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (voiceOn) return submitVoice();
    if (busy || (!text.trim() && !isQuote)) return;
    if ((isReply && !replyTo) || (isQuote && !quoted)) return;
    setBusy(true);
    try {
      const content = body();
      const tags: string[][] = [];
      // 本文に入っているカスタム絵文字（:shortcode:）の画像を NIP-30 のタグで添える
      // のろしスタンプは、本文に入っていれば画像の置き場所を用意して添える
      const emojiDone = new Set<string>();
      for (const st of STAMPS) {
        if (!content.includes(`:${st.shortcode}:`)) continue;
        tags.push(["emoji", st.shortcode, await ensureStampUrl(st)]);
        emojiDone.add(st.shortcode);
      }
      for (const e of customEmojis) {
        if (!content.includes(`:${e.shortcode}:`) || emojiDone.has(e.shortcode)) continue;
        tags.push(["emoji", e.shortcode, e.url]);
        emojiDone.add(e.shortcode);
      }
      for (const m of media) if (content.includes(m.url)) tags.push(imetaTag(m));
      if (warning !== null) tags.push(warning.trim() ? ["content-warning", warning.trim()] : ["content-warning"]);
      const pollLabels = poll ? poll.options.map((o) => o.trim()).filter(Boolean) : [];
      if (poll) {
        if (pollLabels.length < POLL_MIN_OPTIONS) throw new Error(`選択肢を ${POLL_MIN_OPTIONS} つ以上入れてください`);
        if (new Set(pollLabels).size !== pollLabels.length) throw new Error("同じ選択肢が 2 つあります");
        const endsAt = poll.seconds ? (scheduleAt ?? Math.floor(Date.now() / 1000)) + poll.seconds : undefined;
        tags.push(...pollTags(pollLabels, poll.multiple, endsAt, pollRelays));
      }
      const signer = other ? signers.get(authorPubkey!) : undefined;
      if (scheduleAt !== null) {
        // のろし便：予約した時刻で署名だけしておく（連投は 1 秒ずつずらしてつなげる）
        if (scheduleAt <= Math.floor(Date.now() / 1000) + 30) throw new Error("予約の時刻を過ぎています。時刻を選び直してください");
        const parts = threaded && !poll ? numberThread(splitThread(content)) : [content];
        const signed = [];
        let prev = replyTo ?? undefined;
        for (const [i, part] of parts.entries()) {
          const own = parts.length === 1 ? tags : tags.filter((t) => tagBelongs(t, part));
          prev = await signNote(part, prev, own, signer, { kind: poll ? POLL_KIND : undefined, createdAt: scheduleAt + i });
          signed.push(prev);
        }
        await schedulePost(signed);
        sent.current = true;
        kv.removeItem(key);
        if (draftIdRef.current) useDrafts.getState().removeDraft(draftIdRef.current);
        feedback.sent();
        toast(`のろし便を予約しました（${scheduleLabel(scheduleAt)}）`);
        goBack();
        return;
      }
      setDelivery({ targets: [], ok: [], failed: [] });
      setDeliveryDone(false);
      // 連投：分けた投稿を、ひとつ前の投稿への返信としてつなげて上げる
      const parts = threaded && !poll ? numberThread(splitThread(content)) : [content];
      let prev = replyTo ?? undefined;
      for (const part of parts) {
        // 絵文字・画像のタグは、その投稿の本文に入っているものだけを付ける
        const own = parts.length === 1 ? tags : tags.filter((t) => tagBelongs(t, part));
        prev = await publishNote(part, prev, own, setDelivery, signer, poll ? { kind: POLL_KIND } : undefined);
      }
      sent.current = true;
      kv.removeItem(key);
      if (draftIdRef.current) useDrafts.getState().removeDraft(draftIdRef.current);
      setDeliveryDone(true);
      feedback.sent();
      // 1 つ目のリレーに届いた時点で返ってくる。丘に火が灯ったところを少しだけ見せてから閉じる（残りは裏で送り続ける）
      await new Promise((r) => setTimeout(r, 550));
      const as = other ? `${displayName(myProfile, authorPubkey!)} として` : "";
      toast(
        parts.length > 1
          ? `${as}${parts.length} つ連投しました`
          : isReply
            ? `${as}返信しました`
            : poll
              ? `${as}投票を始めました`
              : `${as}のろしを上げました`,
      );
      goBack();
    } catch (e) {
      setDeliveryDone(true);
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
      // 署名の前に失敗した（送り先が決まっていない）ときは、丘を出さずにすぐ戻す
      setDelivery((d) => (d && d.targets.length > 0 ? d : null));
      setTimeout(() => setDelivery(null), 2500);
    } finally {
      setBusy(false);
    }
  };

  const chooseAuthor = () =>
    openSheet({
      title: "投稿するアカウント",
      items: signingAccounts.map((a) => ({
        label: displayName(profiles.get(a.pubkey), a.pubkey),
        icon: a.pubkey === authorPubkey ? ("check" as const) : ("user" as const),
        tone: a.pubkey === authorPubkey ? ("accent" as const) : undefined,
        hint: `${SIGNER_LABEL[a.mode]}${a.pubkey === me ? "・使用中" : ""}`,
        onPress: () => setAsPubkey(a.pubkey),
      })),
    });

  const [focused, setFocused] = useState(false);
  // 連投：長い文は、分けてつなげて上げられる
  const [threadOn, setThreadOn] = useState(false);
  const threadCount = useMemo(() => ([...text].length > THREAD_CHUNK ? splitThread(text).length : 1), [text]);
  const threaded = threadOn && threadCount > 1 && !poll;
  const keyboardInset = useKeyboardInset();
  const { height: windowHeight } = useWindowDimensions();
  const title = isReply ? "返信" : isQuote ? "引用して投稿" : "新しいのろし";
  const chars = [...text].length;
  const cannotPost = voiceOn
    ? busy || uploading > 0 || !voice
    : busy || uploading > 0 || (!text.trim() && !isQuote) || (isReply && !replyTo) || (isQuote && !quoted);
  // パソコンでは Ctrl + Enter（Mac は ⌘ + Enter）で投稿する
  useScreenWebKeys(
    (e) => {
      if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || cannotPost || delivery) return;
      submit();
      return true;
    },
    { whileTyping: true },
  );

  return (
    <ScreenFrame>
      <View className="flex-1" style={{ paddingBottom: keyboardInset }}>
        <Window
          title={title}
          onClose={() => {
            if (text.trim() && !sent.current) toast("下書きを保存しました");
            goBack();
          }}
        >
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
            {fromLink ? (
              <View className="mx-[12px] mt-[10px] flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[8px]">
                <Icon name="link" size={14} tone="sub" />
                <Txt tone="sub" className="flex-1 text-[12px] leading-[17px]">
                  本文はリンクから入ったものです。中身を確かめてから上げてください
                </Txt>
              </View>
            ) : null}
            {isReply ? (
              <>
                <View className="bg-chip p-[12px]">
                  {replyTo ? (
                    <NoteBody event={replyTo} showStats={false} />
                  ) : (
                    <Txt tone="sub" className="text-[12px]">
                      {replyTo === null ? "[ 返信先が見つかりません ]" : "読み込み中…"}
                    </Txt>
                  )}
                </View>
                <DashedLine />
              </>
            ) : null}
            <Pressable
              accessibilityRole={signingAccounts.length > 1 ? "button" : undefined}
              accessibilityLabel={signingAccounts.length > 1 ? "投稿するアカウントを選ぶ" : undefined}
              disabled={signingAccounts.length < 2 || busy}
              onPress={chooseAuthor}
              className="flex-row items-center gap-[10px] px-[16px] pt-[14px]"
            >
              {authorPubkey ? <Avatar pubkey={authorPubkey} size={40} /> : null}
              <View className="flex-1">
                <Txt className="text-[15px] font-bold" numberOfLines={1}>
                  {authorPubkey ? displayName(myProfile, authorPubkey) : ""}
                </Txt>
                <Txt tone={other ? "accent" : "sub"} className="text-[12px]">
                  {other ? "ほかのアカウントで投稿" : SIGNER_LABEL[mode]}
                </Txt>
              </View>
              {signingAccounts.length > 1 ? (
                // ほかのアカウントでも投稿できることを、アイコンを重ねた「切り替え」で見せる
                <View className="flex-row items-center gap-[6px] rounded-full bg-chip py-[4px] pl-[4px] pr-[10px]">
                  <View className="flex-row">
                    {signingAccounts
                      .filter((a) => a.pubkey !== authorPubkey)
                      .slice(0, 2)
                      .map((a, i) => (
                        <View key={a.pubkey} style={{ marginLeft: i === 0 ? 0 : -8 }}>
                          <Avatar pubkey={a.pubkey} size={22} border="line" />
                        </View>
                      ))}
                  </View>
                  <Txt tone="sub" className="text-[12px] font-bold">
                    切り替え
                  </Txt>
                  <Icon name="chevron-down" size={13} tone="sub" />
                </View>
              ) : null}
            </Pressable>
            {voiceOn ? (
              <View className="mt-[12px]">
                <VoiceRecorder value={voice} onChange={setVoice} />
              </View>
            ) : (
              <View
                className="mx-[14px] mb-[10px] mt-[12px] flex-row rounded-[22px] rounded-tl-[8px] px-[16px] py-[14px]"
                style={{
                  minHeight: isQuote || poll ? 110 : 200,
                  backgroundColor: focused ? colors.panel : colors.chip,
                  borderWidth: 1.5,
                  borderColor: focused ? colors.accent : "transparent",
                  boxShadow: focused ? "0 6px 20px rgba(255,122,47,0.16)" : undefined,
                }}
              >
                <TextInput
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  ref={input}
                  value={text}
                  onChangeText={(next) => {
                    setCursor(cursorAfterEdit(text, next));
                    setText(next);
                  }}
                  selection={forcedSelection}
                  onSelectionChange={(e) => {
                    setCursor(e.nativeEvent.selection.end);
                    if (forcedSelection) setForcedSelection(undefined);
                  }}
                  placeholder={isReply ? "返信を書く" : isQuote ? "ひとこと添える" : poll ? "問いを書く（例：お昼なに食べる？）" : "いまどうしてる？"}
                  placeholderTextColor={colors.sub}
                  selectionColor={colors.accent}
                  accessibilityLabel={isReply ? "返信の本文" : poll ? "投票の問い" : "投稿の本文"}
                  multiline
                  autoFocus
                  textAlignVertical="top"
                  style={{
                    flex: 1,
                    color: colors.fg,
                    fontSize: 17,
                    lineHeight: 27,
                    padding: 0,
                    outlineWidth: 0,
                    outlineStyle: "none" as never,
                  }}
                />
              </View>
            )}
            {poll && !voiceOn ? <PollEditor value={poll} onChange={setPoll} /> : null}
            {isQuote ? (
              <View className="gap-[6px] px-[14px] pb-[12px]">
                <View className="flex-row items-center gap-[5px] pl-[4px]">
                  <Icon name="quote" size={13} tone="sub" />
                  <Txt tone="sub" className="text-[12px] font-bold">
                    引用する投稿
                  </Txt>
                </View>
                {params.quote ? <QuoteCard id={params.quote} depth={0} /> : null}
              </View>
            ) : null}
          </ScrollView>
          {suggestions.length > 0 ? (
            <View className="border-t border-line">
              <ScrollView keyboardShouldPersistTaps="always" style={{ maxHeight: 180 }}>
                {suggestions.map((s) => (
                  <Suggestion key={s.pubkey} entry={s} onPick={pick} />
                ))}
              </ScrollView>
            </View>
          ) : null}
          {attached.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, padding: 10 }}
              className="flex-grow-0 border-t border-line"
            >
              {attached.map((m) => (
                <View key={m.url} className="h-[72px] w-[72px] overflow-hidden rounded-[12px] bg-chip">
                  {m.mime.startsWith("image/") ? (
                    <Image source={{ uri: m.url }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                  ) : (
                    <View className="flex-1 items-center justify-center">
                      <Icon name="play" size={24} tone="accent" />
                    </View>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="添付を外す"
                    onPress={() => detach(m.url)}
                    hitSlop={6}
                    className="absolute right-0 top-0 h-[22px] w-[22px] items-center justify-center bg-panel"
                  >
                    <Icon name="close" size={14} tone="fg" />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          ) : null}
          {emojiOpen ? (
            <View className="border-t border-line bg-panel pt-[8px]">
              <EmojiPicker
                height={Math.min(300, Math.round(windowHeight * 0.38))}
                onPick={(c) => {
                  usePrefs.getState().pushRecentEmoji({ label: c.label, url: c.custom?.url });
                  insertText(c.label === "+" ? "❤️" : c.label);
                }}
              />
            </View>
          ) : null}
          {warning !== null ? (
            <View className="gap-[6px] border-t border-line bg-soft p-[12px]">
              <Txt tone="hot" className="text-[12px]">
                閲覧注意を付けて投稿します（タップするまで本文が隠れます）
              </Txt>
              <TextField
                value={warning}
                onChangeText={setWarning}
                placeholder="理由（なくてもよい）"
                accessibilityLabel="閲覧注意の理由"
              />
            </View>
          ) : null}
          {!delivery && scheduleAt !== null ? (
            <View className="mx-[12px] mb-[8px] flex-row items-center gap-[10px] rounded-[16px] rounded-bl-[6px] bg-soft px-[12px] py-[9px]">
              <Icon name="clock" size={18} tone="accent" weight={2.2} />
              <View className="flex-1">
                <Txt round tone="accent" className="text-[13px]">
                  のろし便 · {scheduleLabel(scheduleAt)}
                </Txt>
                <Txt tone="sub" className="text-[11.5px] leading-[16px]">
                  この時刻に上げます。予約は Me →「のろし便」で見られます
                </Txt>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="予約をやめる" hitSlop={8} onPress={() => setScheduleAt(null)}>
                <Icon name="close" size={16} tone="sub" />
              </Pressable>
            </View>
          ) : null}
          {!delivery && threadCount > 1 && !poll && !voiceOn ? (
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: threadOn }}
              accessibilityLabel={`連投にする（${threadCount} つに分ける）`}
              onPress={() => {
                feedback.tap();
                setThreadOn((v) => !v);
              }}
              className={`mx-[12px] mb-[8px] flex-row items-center gap-[10px] rounded-[16px] rounded-bl-[6px] px-[12px] py-[9px] ${threadOn ? "bg-soft" : "bg-chip"}`}
              style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
            >
              <View className="flex-row items-end gap-[2px]">
                {Array.from({ length: Math.min(threadCount, 5) }, (_, i) => (
                  <View
                    key={i}
                    className={`w-[5px] rounded-full ${threadOn ? "bg-accent" : "bg-line"}`}
                    style={{ height: 8 + i * 3 }}
                  />
                ))}
              </View>
              <View className="flex-1">
                <Txt round className={`text-[13px] font-bold ${threadOn ? "text-accent" : ""}`}>
                  {threadOn ? `${threadCount} つの連投にします` : `連投にする（${threadCount} つに分ける）`}
                </Txt>
                <Txt tone="sub" className="text-[11.5px] leading-[16px]">
                  長い文を {THREAD_CHUNK} 文字ほどで区切り、返信でつなげて上げます。番号（1/{threadCount}）が付きます
                </Txt>
              </View>
              <View className={`h-[22px] w-[38px] justify-center rounded-full px-[2px] ${threadOn ? "bg-accent" : "bg-line"}`}>
                <View className={`h-[18px] w-[18px] rounded-full bg-panel ${threadOn ? "self-end" : "self-start"}`} />
              </View>
            </Pressable>
          ) : null}
          {!delivery && (text.trim() || uploading > 0) ? (
            <Txt tone="sub" className="px-[16px] pb-[6px] text-right text-[11px]" numberOfLines={1}>
              {uploading > 0 ? `アップロード中 ${uploading}…` : `${chars} 文字 · 下書き保存済み`}
              {Platform.OS === "web" ? "　Ctrl + Enter で投稿" : ""}
            </Txt>
          ) : null}
          {delivery ? (
            <View className="border-t border-line">
              <DeliveryView delivery={delivery} done={deliveryDone} waitingFor={mode} />
            </View>
          ) : (
            <View className="flex-row items-center gap-[6px] border-t border-line py-[10px] pr-[12px]">
              {/* 道具が増えても投稿ボタンを押し出さないよう、道具の列は横に送れる */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                className="flex-1"
                contentContainerStyle={{ gap: 6, paddingLeft: 12, paddingRight: 6, alignItems: "center" }}
              >
                <ToolButton icon="image-plus" label="画像・動画を添付" active={uploading > 0} onPress={attach} />
                <ToolButton icon="at" label="メンションを入れる" onPress={insertAt} />
                <ToolButton
                  icon="smile"
                  label="カスタム絵文字"
                  active={emojiOpen}
                  onPress={() => {
                    // 小さな画面では、キーボードと絵文字の一覧で本文が見えなくなるので、キーボードはしまう
                    if (!emojiOpen) Keyboard.dismiss();
                    setEmojiOpen((v) => !v);
                  }}
                />
                <ToolButton
                  icon="eye-off"
                  label="閲覧注意を付ける"
                  active={warning !== null}
                  onPress={() => setWarning((w) => (w === null ? "" : null))}
                />
                {!isReply && !isQuote ? (
                  <ToolButton
                    icon="poll"
                    label="投票を付ける"
                    active={poll !== null}
                    onPress={() => {
                      feedback.tap();
                      setPoll((p) => (p ? null : { options: ["", ""], multiple: false, seconds: 86400 }));
                    }}
                  />
                ) : null}
                {!isReply && !isQuote ? (
                  <ToolButton
                    icon="mic"
                    label="声ののろし（音声で上げる）"
                    active={voiceOn}
                    onPress={() => {
                      feedback.tap();
                      Keyboard.dismiss();
                      setVoiceOn((v) => !v);
                    }}
                  />
                ) : null}
                <ToolButton icon="clock" label="のろし便（予約して上げる）" active={scheduleAt !== null} onPress={openSchedule} />
                {!isReply && !isQuote ? (
                  <View>
                    <ToolButton icon="draft" label={`下書き（${draftCount} 件）`} active={!!draftId} onPress={openDrafts} />
                    {draftCount > 0 ? (
                      <View
                        pointerEvents="none"
                        className="absolute right-[-3px] top-[-3px] h-[16px] min-w-[16px] items-center justify-center rounded-full bg-hot px-[4px]"
                      >
                        <Txt tone="panel" className="text-[10px] font-bold">
                          {draftCount}
                        </Txt>
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </ScrollView>
              <Button
                icon={scheduleAt !== null ? "clock" : "flame"}
                label={
                  scheduleAt !== null
                    ? "予約する"
                    : voiceOn
                      ? "声を上げる"
                      : threaded
                      ? `${threadCount} つ連投する`
                      : isReply
                        ? "返信する"
                        : poll
                          ? "投票を始める"
                          : "のろしを上げる"
                }
                variant="primary"
                size="md"
                disabled={busy}
                onPress={() => {
                  if (!cannotPost) return void submit();
                  // 押せない理由は、押したときに知らせる
                  toast(
                    uploading > 0
                      ? "アップロードが終わるまで待ってください"
                      : voiceOn
                        ? "マイクのボタンを押して、声を録ってください"
                        : (isReply && !replyTo) || (isQuote && !quoted)
                        ? "返信先の投稿がまだ読み込めていません"
                        : "本文を入れてください",
                    "error",
                  );
                }}
              />
            </View>
          )}
        </Window>
      </View>
    </ScreenFrame>
  );
}
