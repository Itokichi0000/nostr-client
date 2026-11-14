// 書き直しの履歴（kind 1010）：いまの版から元の投稿まで、新しい順に並べる。書いた本人の、署名を確かめた版だけ
import { useLocalSearchParams } from "expo-router";
import { ScrollView, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { NoteContent } from "@/components/note/NoteContent";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { cleanName, fullTime } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { editedView, useEditsOf } from "@/nostr/edits";
import { useNote } from "@/nostr/eventCache";
import { t } from "@/i18n";

function Version({ label, at, summary, content, tags, current }: { label: string; at?: number; summary?: string; content: string; tags: string[][]; current?: boolean }) {
  return (
    <View className={`gap-[6px] rounded-[18px] px-[14px] py-[12px] ${current ? "border border-accent/50 bg-panel" : "bg-panel"}`}>
      <View className="flex-row items-center gap-[8px]">
        <Txt tone={current ? "accent" : "sub"} className="text-[12.5px] font-bold">
          {label}
        </Txt>
        <Txt tone="sub" className="text-[11.5px]">
          {fullTime(at)}
        </Txt>
      </View>
      {summary ? (
        <Txt tone="sub" className="text-[12px]" numberOfLines={2}>
          {summary}
        </Txt>
      ) : null}
      <NoteContent event={{ content, tags }} size="sm" />
    </View>
  );
}

export default function EditsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const original = useNote(id);
  // 開いたときに聞き直す（一覧で前に聞いたあとに書き直されたかもしれない）
  const edits = useEditsOf(original, true);
  return (
    <ScreenFrame>
      <Window title={t("編集の履歴")} onClose={goBack}>
        {original === undefined ? (
          <Loading />
        ) : original === null ? (
          <EmptyState title={t("投稿が見つかりません")} body={t("消されたか、リレーにつながっていないのかもしれません")} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 14, gap: 10 }}>
            <Txt tone="sub" className="px-[4px] text-[12px] leading-[18px]">
              {t("書いた本人が直した版（kind 1010）を、新しい順に並べています。編集に対応していないアプリでは、元の投稿のまま見えます")}
            </Txt>
            {[...edits].reverse().map((e, i) => {
              const v = editedView(original, e);
              const summary = e.tags.find((t) => t[0] === "summary" && t[1])?.[1];
              return (
                <Version
                  key={e.id}
                  label={i === 0 ? t("いまの版") : t("{n} 回目の編集", { n: edits.length - i })}
                  at={e.created_at}
                  summary={summary ? cleanName(summary).slice(0, 200) : undefined}
                  content={v.content}
                  tags={v.tags}
                  current={i === 0}
                />
              );
            })}
            <Version label={t("元の投稿")} at={original.created_at} content={original.content} tags={original.tags} current={edits.length === 0} />
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
