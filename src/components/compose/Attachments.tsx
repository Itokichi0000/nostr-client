// 投稿画面の添付（写真・動画）。選んだらすぐ手元の絵を出し、裏で Blossom に置く。
// 本文には URL を入れず（長い URL が文に混ざらないように）、送るときに本文の最後へ足す。
// 外す・置けなかったものを置き直す・画像の説明（alt、NIP-92）を付ける
import type { NDKSigner } from "@nostr-dev-kit/ndk";
import { Image } from "expo-image";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { Enter } from "@/components/Enter";
import { Kick, useRiseCount } from "@/components/Flair";
import { Icon } from "@/components/icons/Icon";
import { useLeaving } from "@/components/leaving";
import { CURVE, DURATION } from "@/components/motionTokens";
import { Vanish } from "@/components/Vanish";
import { closeSheet, openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { uploadMedia, uploadMediaMany, type PickedMedia, type UploadedMedia } from "@/lib/upload";
import { trackDoodleUpload } from "@/components/draw/doodleRegistry";
import { Button } from "../Button";
import { t } from "@/i18n";

export type Attachment = {
  key: string;
  /** 手元の絵（置き終わる前から出す） */
  preview: string;
  mime: string;
  status: "uploading" | "done" | "failed";
  picked?: PickedMedia;
  up?: UploadedMedia;
  alt?: string;
  error?: string;
};

/** 1 つの投稿に付けられる数 */
export const MAX_ATTACHMENTS = 8;

let seq = 0;

/**
 * signer：置くときに認可（kind 24242）へ署名するアカウント（投稿画面で選んだアカウント）。
 * サーバーには、だれが置いたかが残るので、ほかのアカウントで投稿するときに使用中のアカウントで置かない
 */
export function useAttachments(server: string, initial: UploadedMedia[] = [], signer?: () => NDKSigner | undefined) {
  const [items, setItems] = useState<Attachment[]>(() =>
    initial.map((up) => ({ key: `a${++seq}`, preview: up.url, mime: up.mime, status: "done" as const, up, alt: up.alt })),
  );
  const serverRef = useRef(server);
  const signerRef = useRef(signer);
  useEffect(() => {
    serverRef.current = server;
    signerRef.current = signer;
  }, [server, signer]);
  const patch = (key: string, p: Partial<Attachment>) => setItems((list) => list.map((a) => (a.key === key ? { ...a, ...p } : a)));
  // 置いている途中のもの（投稿画面を閉じたあとも、送る仕事が終わるのを待てるように）
  const flights = useRef(new Map<string, Promise<UploadedMedia>>());

  /** 置くときに署名するアカウント。選んだアカウントの署名者がない（ログアウトした）ときは false（使用中のアカウントで代わりに置かない） */
  const chooseSigner = (): NDKSigner | undefined | false => {
    const choose = signerRef.current;
    const chosen = choose?.();
    return choose && !chosen ? false : chosen;
  };
  const cannotSign = (key: string) => {
    feedback.error();
    patch(key, { status: "failed", error: t("このアカウントでは署名できません。投稿するアカウントを選び直してください") });
  };
  const track = useCallback((key: string, flight: Promise<UploadedMedia>) => {
    flights.current.set(key, flight);
    patch(key, { status: "uploading", error: undefined });
    flight
      .then((up) => {
        patch(key, { status: "done", up });
        feedback.tap();
      })
      .catch((e: unknown) => {
        feedback.error();
        const error = e instanceof Error ? e.message : String(e);
        patch(key, { status: "failed", error });
        // わけを出す（前は幕に「もう一度」だけで、なぜ置けなかったかが見えなかった。2026-12-15 本人の報告）
        toast(t("写真を置けませんでした：{error}", { error }), "error", { ms: 12000 });
      })
      .finally(() => {
        if (flights.current.get(key) === flight) flights.current.delete(key);
      });
  }, []);

  const upload = useCallback(
    (key: string, picked: PickedMedia) => {
      const chosen = chooseSigner();
      if (chosen === false) return cannotSign(key);
      track(key, trackDoodleUpload(picked, uploadMedia(picked, serverRef.current, undefined, chosen)));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [track],
  );

  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  const add = useCallback(
    (picked: PickedMedia[]) => {
      const room = MAX_ATTACHMENTS - itemsRef.current.length;
      if (picked.length > room) toast(t("添付は {n} つまでです", { n: MAX_ATTACHMENTS }), "error");
      const next: Attachment[] = picked
        .slice(0, Math.max(0, room))
        .map((p) => ({ key: `a${++seq}`, preview: p.uri, mime: p.mime, status: "uploading" as const, picked: p, alt: p.alt }));
      if (next.length === 0) return;
      itemsRef.current = [...itemsRef.current, ...next];
      setItems((list) => [...list, ...next]);
      const chosen = chooseSigner();
      if (chosen === false) {
        for (const a of next) cannotSign(a.key);
        return;
      }
      // 何枚か選んだときは、置くための署名を 1 回にまとめる（リモート署名では、写真の数だけ署名アプリを待っていた）
      const flightsNow = uploadMediaMany(
        next.map((a) => a.picked!),
        serverRef.current,
        chosen,
      );
      // 落書きは、置き終わった絵のハッシュから線のデータを引けるようにする（描き順のイベントを作る。doodleRegistry.ts）
      next.forEach((a, i) => track(a.key, trackDoodleUpload(a.picked, flightsNow[i])));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [track],
  );

  const retry = (key: string) => {
    const a = items.find((x) => x.key === key);
    if (a?.picked) upload(key, a.picked);
  };
  const remove = (key: string) => setItems((list) => list.filter((a) => a.key !== key));
  const setAlt = (key: string, alt: string) => patch(key, { alt });
  const move = (key: string, d: -1 | 1) =>
    setItems((list) => {
      const i = list.findIndex((a) => a.key === key);
      const j = i + d;
      if (i < 0 || j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const done = items.filter((a) => a.status === "done" && a.up).map((a) => ({ ...a.up!, alt: a.alt }));
  /**
   * 送るときの添付（並んでいる順）。置いている途中のものは、終わるのを待つ約束で渡す（投稿画面を閉じたあとも待てる）。
   * 置けなかったもの（もう一度を押していないもの）は入れない
   */
  const slots = (): MediaSlot[] => {
    const server = serverRef.current;
    const chosen = chooseSigner();
    return items.flatMap((a): MediaSlot[] => {
      if (a.status === "done" && a.up) return [{ ready: { ...a.up, alt: a.alt }, alt: a.alt }];
      const wait = flights.current.get(a.key);
      if (a.status !== "uploading" || !wait) return [];
      const picked = a.picked;
      const again = picked && chosen !== false ? () => trackDoodleUpload(picked, uploadMedia(picked, server, undefined, chosen)) : undefined;
      return [{ wait, again, alt: a.alt }];
    });
  };
  /** 置いている途中のものが終わるまで待ち、置けたものを返す（連投・予約・書き直しは、そろってから署名する） */
  const settle = async (): Promise<UploadedMedia[]> => {
    const out = await Promise.allSettled(slots().map((s) => (s.ready ? Promise.resolve(s.ready) : s.wait!.then((up) => ({ ...up, alt: s.alt })))));
    return out.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  };
  return {
    items,
    add,
    retry,
    remove,
    setAlt,
    move,
    done,
    slots,
    settle,
    uploading: items.filter((a) => a.status === "uploading").length,
    failed: items.filter((a) => a.status === "failed").length,
  };
}

export type Attachments = ReturnType<typeof useAttachments>;

/**
 * 送るときの添付 1 つ。ready：置き終わったもの。wait：置いている途中（投稿画面を閉じたあとも、終わるのを待てる）。
 * again：置けなかったときに、もう一度置く
 */
export type MediaSlot = { ready?: UploadedMedia; wait?: Promise<UploadedMedia>; again?: () => Promise<UploadedMedia>; alt?: string };

/** Web 版：貼り付け（⌘V）と、ファイルを落とす（ドラッグ）で添付する */
export function useWebFileDrop(add: (p: PickedMedia[]) => void) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const toPicked = (files: FileList | File[] | null | undefined): PickedMedia[] =>
      [...(files ?? [])].filter((f) => /^(image|video)\//.test(f.type)).map((f) => ({ uri: URL.createObjectURL(f), mime: f.type }));
    const onPaste = (e: ClipboardEvent) => {
      const picked = toPicked(e.clipboardData?.files);
      if (picked.length === 0) return;
      e.preventDefault();
      add(picked);
    };
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(false);
      const picked = toPicked(e.dataTransfer?.files);
      if (picked.length > 0) add(picked);
      else toast(t("画像か動画を落としてください"), "error");
    };
    document.addEventListener("paste", onPaste);
    document.addEventListener("dragover", onOver);
    document.addEventListener("dragleave", onLeave);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("dragover", onOver);
      document.removeEventListener("dragleave", onLeave);
      document.removeEventListener("drop", onDrop);
    };
  }, [add]);
  return over;
}

function AltEditor({ initial, onSave }: { initial: string; onSave: (alt: string) => void }) {
  const [alt, setAlt] = useState(initial);
  return (
    <View className="gap-[8px] px-[12px] pb-[8px]">
      <Txt tone="sub" className="text-[12.5px] leading-[18px]">
        {t("目の見えない人の読み上げや、画像が読めないときに出る説明です")}
      </Txt>
      <TextField value={alt} onChangeText={setAlt} placeholder={t("例：夕焼けの丘で上がる狼煙")} accessibilityLabel={t("画像の説明")} maxLength={300} multiline autoFocus />
      <Button
        variant="primary"
        label={t("説明を付ける")}
        onPress={() => {
          onSave(alt.trim());
          closeSheet();
        }}
      />
    </View>
  );
}

/**
 * 添付の並び。足したものはぽんっと出て（開いたときからあったもの＝下書きから戻したものは動かさない）、
 * × で外したものは、少し縮みながら薄くなって消える（データはすぐ外すので、消えている途中のものは送らない）
 */
export function AttachmentStrip({ att }: { att: Attachments }) {
  const [initial] = useState(() => new Set(att.items.map((a) => a.key)));
  const { shown, drop, clear } = useLeaving(att.items, attachmentKey);
  if (shown.length === 0) return null;
  // 最後の 1 つを外したら、並び全体（上の線ごと）を一緒に消す
  const emptied = att.items.length === 0;
  // 入れもの（Vanish・Enter）は、出ているものも消えている途中のものも同じにする（替えると写真を読み直して一瞬白くなる）
  return (
    <Vanish gone={emptied} onGone={clear}>
      {/* keyboardShouldPersistTaps：投稿画面はキーボードが出たまま開くので、既定のままだと × や ALT の 1 回目がキーボードを閉じるだけだった */}
      <ScrollView scrollsToTop={false} horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, padding: 10 }} className="flex-grow-0 border-t border-line" accessibilityLabel={t("添付")}>
        {shown.map((sh) => (
          <Vanish key={sh.key} gone={sh.gone && !emptied} onGone={() => drop(sh.key)}>
            <Enter playKey={initial.has(sh.key) ? null : sh.key} kind="pop">
              <AttachmentThumb a={sh.item} i={sh.gone ? -1 : att.items.indexOf(sh.item)} att={att} />
            </Enter>
          </Vanish>
        ))}
      </ScrollView>
    </Vanish>
  );
}

const attachmentKey = (a: Attachment) => a.key;

/** 添付 1 つ。i が -1 のものは消えている途中（押せるものを出さない） */
function AttachmentThumb({ a, i, att }: { a: Attachment; i: number; att: Attachments }) {
  const video = a.mime.startsWith("video/");
  const ghost = i < 0;
  // 置けなかったら、小さく横に首を振る（幕が赤くなり「もう一度」）
  const fails = useRiseCount(a.status === "failed");
  return (
    <View className="gap-[4px]" style={{ width: 96 }}>
      <Kick fire={fails} kind="shake">
        <View
          className="h-[96px] w-[96px] overflow-hidden rounded-[16px] bg-chip"
          accessibilityLabel={ghost ? undefined : t("添付 {n}", { n: i + 1 }) + `${a.status === "uploading" ? t("（置いています）") : a.status === "failed" ? t("（置けませんでした）") : ""}`}
        >
          {video ? (
            <View className="flex-1 items-center justify-center">
              <Icon name="play" size={26} tone="accent" />
            </View>
          ) : (
            <Image source={{ uri: a.preview }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
          )}
          {ghost ? null : <UploadVeil status={a.status} onRetry={() => att.retry(a.key)} />}
          {ghost ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("添付 {n} を外す", { n: i + 1 })}
              onPress={() => {
                feedback.pop(false);
                att.remove(a.key);
              }}
              hitSlop={6}
              className="absolute right-[4px] top-[4px] h-[24px] w-[24px] items-center justify-center rounded-full"
              style={{ backgroundColor: "rgba(0,0,0,0.55)" }}
            >
              <Icon name="close" size={13} color="#fff" />
            </Pressable>
          )}
        </View>
      </Kick>
      {/* 消えている途中のものは、下の段（ALT・並べ替え）を出さない（高さだけそろえる） */}
      {ghost ? (
        <View style={{ height: 26 }} />
      ) : (
      <View className="flex-row items-center gap-[4px]">
        {!video ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={a.alt ? t("画像の説明：{alt}", { alt: a.alt }) : t("添付 {n} に説明を付ける", { n: i + 1 })}
            onPress={() => openSheet({ title: t("画像の説明（ALT）"), header: <AltEditor initial={a.alt ?? ""} onSave={(v) => att.setAlt(a.key, v)} />, items: [] })}
            hitSlop={8}
            className={`rounded-full px-[7px] py-[2px] ${a.alt ? "bg-accent" : "bg-chip"}`}
          >
            <Txt tone={a.alt ? "panel" : "sub"} className="text-[10.5px] font-bold">
              ALT
            </Txt>
          </Pressable>
        ) : null}
        <View className="flex-1" />
        {att.items.length > 1 ? (
          <>
            <Pressable accessibilityRole="button" accessibilityLabel={t("添付 {n} を前へ", { n: i + 1 })} disabled={i === 0} onPress={() => att.move(a.key, -1)} hitSlop={6} className="h-[26px] w-[26px] items-center justify-center" style={{ opacity: i === 0 ? 0.25 : 1 }}>
              <Icon name="chevron-left" size={15} tone="sub" />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t("添付 {n} を後ろへ", { n: i + 1 })} disabled={i === att.items.length - 1} onPress={() => att.move(a.key, 1)} hitSlop={6} className="h-[26px] w-[26px] items-center justify-center" style={{ opacity: i === att.items.length - 1 ? 0.25 : 1 }}>
              <Icon name="chevron-right" size={15} tone="sub" />
            </Pressable>
          </>
        ) : null}
      </View>
      )}
    </View>
  );
}

/**
 * 置いているあいだの暗い幕（置けなかったら赤い幕と「もう一度」）。置き終わったら、すっと薄くなってから外す（ぱっと消えない）。
 * iPhone・Android は画面の側で動かす（useNativeDriver）。Web 版は短いので JavaScript のままでよい（投稿画面に数枚だけ）
 */
function UploadVeil({ status, onRetry }: { status: Attachment["status"]; onRetry: () => void }) {
  const reduced = useReducedMotion();
  const done = status === "done";
  const [shown, setShown] = useState(!done);
  if (!done && !shown) setShown(true);
  const [fade] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!done) {
      fade.setValue(1);
      return;
    }
    // 「視差効果を減らす」の人には、すぐ外す（下の if）
    if (reduced) return;
    const a = Animated.timing(fade, {
      toValue: 0,
      duration: DURATION.crossfade,
      easing: Easing.bezier(CURVE.out[0], CURVE.out[1], CURVE.out[2], CURVE.out[3]),
      useNativeDriver: Platform.OS !== "web",
    });
    a.start(({ finished }) => {
      if (finished) setShown(false);
    });
    return () => a.stop();
  }, [done, reduced, fade]);
  if (!shown || (done && reduced)) return null;
  const failed = status === "failed";
  return (
    <Animated.View pointerEvents={done ? "none" : "box-none"} style={[StyleSheet.absoluteFill, { opacity: fade }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={failed ? t("もう一度置く") : done ? t("置きました") : t("置いています")}
        disabled={!failed}
        onPress={onRetry}
        className="flex-1 items-center justify-center gap-[2px]"
        style={{ backgroundColor: failed ? "rgba(255,82,104,0.55)" : "rgba(0,0,0,0.35)" }}
      >
        {failed ? <Icon name="repost" size={20} color="#fff" /> : done ? <Icon name="check" size={20} color="#fff" weight={3} /> : <ActivityIndicator color="#fff" />}
        <Txt className="text-[10.5px] font-bold" style={{ color: "#fff" }}>
          {failed ? t("もう一度") : done ? t("置きました") : t("置いています")}
        </Txt>
      </Pressable>
    </Animated.View>
  );
}
