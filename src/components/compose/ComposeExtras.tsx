// 投稿画面の小さな手助け（Amethyst・細かい動き（書く））：本文のリンクのプレビュー・投票の同じ選択肢
import { useEffect, useState } from "react";
import { View } from "react-native";

import { LinkPreviewCard } from "@/components/note/NoteContent";
import { Txt } from "@/components/Txt";
import { isHttpUrl } from "@/lib/openUrl";
import { usePrefs } from "@/lib/prefs";
import { t } from "@/i18n";

/** 本文の最初の http(s) の URL（終わりの句読点・かっこは外す）。量指定子には上限 */
const URL_IN_TEXT = /https?:\/\/[^\s<>"'「」『』（）]{3,2000}/i;
const TRAILING = /[.,!?;:)\]}。、！？）」』】]$/;

export function firstUrl(text: string): string | null {
  const m = URL_IN_TEXT.exec(text);
  if (!m) return null;
  let url = m[0];
  while (url.length > 8 && TRAILING.test(url)) url = url.slice(0, -1);
  return isHttpUrl(url) ? url : null;
}

/**
 * 本文の最初のリンクのプレビュー（ほかの人の画面でもこう見える、という見本）。打ち終わって少し待ってから読む
 * （打っているあいだに 1 文字ずつ読みに行かないように）。設定の「リンクのプレビュー」がオフなら出さない
 */
export function ComposeLinkPreview({ text }: { text: string }) {
  const on = usePrefs((p) => p.linkPreviews);
  const url = firstUrl(text);
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSettled(url), 800);
    return () => clearTimeout(t);
  }, [url]);
  if (!on || !url || settled !== url) return null;
  return (
    <View className="gap-[4px] px-[14px] pb-[10px]">
      <Txt tone="sub" className="text-[11.5px]">
        {t("リンクのプレビュー")}
      </Txt>
      <LinkPreviewCard key={url} url={url} />
    </View>
  );
}

/** 同じ文の選択肢の番号（大文字・小文字・前後の空白・全角半角のちがいは同じとみる。空の欄は数えない） */
export function duplicatePollOptions(options: string[]): Set<number> {
  const seen = new Map<string, number>();
  const dupes = new Set<number>();
  options.forEach((o, i) => {
    const k = o.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
    if (!k) return;
    const first = seen.get(k);
    if (first === undefined) seen.set(k, i);
    else {
      dupes.add(first);
      dupes.add(i);
    }
  });
  return dupes;
}
