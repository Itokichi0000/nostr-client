// 投稿画面と、遊びの札（registry.ts）のつなぎ。投稿画面はこの hook の返すものだけを使う。
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";

import type { IconName } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { usePlayCheck } from "@/lib/play/flags";
import "./index";
import { composePlays, type ComposeDraft, type ComposePlay, type ComposePlayCtx } from "./registry";

export type ComposePlayChip = { id: string; icon: IconName; label: string; text: string; active: boolean; onPress: () => void };

export type ComposePlayHost = {
  /** 投稿の設定の並びに足す札 */
  chips: ComposePlayChip[];
  /** オンの札の部品（入力欄の下に出す） */
  panels: ReactNode;
  /** 打った文をしぼる・打つたびの知らせ（入力欄の onChangeText から呼ぶ） */
  filter: (next: string, prev: string) => string;
  /** 送る前の確かめ（わけがあれば知らせを出して false） */
  check: () => Promise<boolean>;
  /** 人が打った文（秘密鍵の確かめに通す分） */
  secrets: () => string[];
  /** 送る直前：本文とタグを変える */
  apply: (draft: ComposeDraft) => Promise<ComposeDraft>;
  /** 連投に分けない札がオンか */
  noThread: boolean;
  /** 送る手はずが済んだ */
  sent: () => void;
};

export function useComposePlays(ctx: ComposePlayCtx): ComposePlayHost {
  const playOn = usePlayCheck();
  // オンにした札と、その値
  const [values, setValues] = useState<Record<string, unknown>>({});
  // 最新の様子は ref から読む（送る・打つときの関数を、描くたびに作り直さない）
  const ctxRef = useRef(ctx);
  useEffect(() => {
    ctxRef.current = ctx;
  });
  const usable = useMemo(() => composePlays().filter((p) => playOn(p.flag)), [playOn]);
  // いま働いている札（札を押してオンにしたもの＋いつもオンのもの）と値
  const active = useMemo(() => {
    const out: { play: ComposePlay; value: unknown }[] = [];
    for (const p of usable) {
      if (p.available && !p.available(ctx)) continue;
      if (p.ambient) out.push({ play: p, value: undefined });
      else if (Object.hasOwn(values, p.id)) out.push({ play: p, value: values[p.id] });
    }
    return out;
    // ctx は描くたびに新しいので、札が見る項目だけを並べる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usable, values, ctx.plain, ctx.isReply, ctx.isQuote, ctx.mediaCount, ctx.author, ctx.text]);
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  });

  const toggle = useCallback((p: ComposePlay) => {
    feedback.tap();
    setValues((cur) => {
      const next = { ...cur };
      if (Object.hasOwn(next, p.id)) {
        delete next[p.id];
        return next;
      }
      // 一緒に選べない仲間は外す
      if (p.group) for (const other of composePlays()) if (other.group === p.group && other.id !== p.id) delete next[other.id];
      next[p.id] = p.initial ? p.initial() : true;
      return next;
    });
  }, []);

  const chips = useMemo<ComposePlayChip[]>(
    () =>
      usable
        .filter((p) => !p.ambient && (!p.available || p.available(ctx)))
        .map((p) => ({ id: `play-${p.id}`, icon: p.icon, label: t(p.label), text: t(p.short), active: Object.hasOwn(values, p.id), onPress: () => toggle(p) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [usable, values, toggle, ctx.plain, ctx.isReply, ctx.isQuote, ctx.mediaCount, ctx.author],
  );

  const withPanel = active.filter((a) => a.play.Panel);
  const panels =
    withPanel.length > 0 ? (
      <View className="gap-[8px]">
        {withPanel.map(({ play, value }) => {
          const Panel = play.Panel!;
          return <Panel key={play.id} value={value} onChange={(next) => setValues((cur) => (Object.hasOwn(cur, play.id) ? { ...cur, [play.id]: next } : cur))} ctx={ctx} />;
        })}
      </View>
    ) : null;

  const filter = useCallback((next: string, prev: string) => {
    let out = next;
    for (const { play, value } of activeRef.current) if (play.filterText) out = play.filterText(out, value, prev);
    for (const { play, value } of activeRef.current) play.onType?.(prev, out, value);
    return out;
  }, []);

  const check = useCallback(async () => {
    for (const { play, value } of activeRef.current) {
      const why = play.validate?.(ctxRef.current, value);
      if (why) {
        feedback.error();
        toast(t(why), "error");
        return false;
      }
    }
    for (const { play, value } of activeRef.current) if (play.confirm && !(await play.confirm(ctxRef.current, value))) return false;
    return true;
  }, []);

  const secrets = useCallback(() => activeRef.current.flatMap(({ play, value }) => play.secrets?.(value) ?? []), []);

  const apply = useCallback(async (draft: ComposeDraft) => {
    let out = draft;
    for (const { play, value } of activeRef.current) if (play.apply) out = await play.apply(out, value, ctxRef.current);
    return out;
  }, []);

  const sent = useCallback(() => {
    for (const { play, value } of activeRef.current) {
      try {
        play.onSent?.(ctxRef.current, value);
      } catch {
        // 記録・音の失敗で、投稿を止めない
      }
    }
  }, []);

  return { chips, panels, filter, check, secrets, apply, noThread: active.some((a) => a.play.noThread), sent };
}
