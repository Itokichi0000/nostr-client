import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { scheduleLabel } from "@/components/SchedulePicker";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { cancelScheduled, sendScheduled, useScheduled, type ScheduledPost } from "@/nostr/scheduled";

/** 「あと 3 時間 20 分」 */
function until(at: number, now: number): string {
  const s = at - now;
  if (s <= 60) return "まもなく";
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  if (h >= 48) return `あと ${Math.round(h / 24)} 日`;
  return h > 0 ? `あと ${h} 時間 ${m} 分` : `あと ${m} 分`;
}

function PostCard({ post, now }: { post: ScheduledPost; now: number }) {
  const profile = useProfileValue(post.pubkey);
  const first = post.events[0];
  const waiting = post.status === "waiting" || post.status === "failed";
  const sendNow = () =>
    sendScheduled(post.id)
      .then(() => {
        feedback.sent();
        toast("のろしを上げました");
      })
      .catch((e: unknown) => {
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      });
  const cancel = () =>
    Alert.alert("予約を取り消しますか？", "まだ上げていないので、リレーには何も残りません。", [
      { text: "やめる", style: "cancel" },
      {
        text: "取り消す",
        style: "destructive",
        onPress: () => {
          void cancelScheduled(post.id);
          toast("予約を取り消しました");
        },
      },
    ]);
  return (
    <View className="mx-[12px] mb-[10px] gap-[8px] rounded-[18px] border border-line bg-panel p-[14px]">
      <View className="flex-row items-center gap-[8px]">
        <Icon name={post.status === "sent" ? "check" : "clock"} size={16} tone={post.status === "failed" ? "hot" : "accent"} weight={2.3} />
        <Txt round className="flex-1 text-[14px]">
          {scheduleLabel(post.at)}
        </Txt>
        <Txt tone={post.status === "failed" ? "hot" : "sub"} className="text-[12px] font-bold">
          {post.status === "sent" ? "上げました" : post.status === "sending" ? "送っています…" : post.status === "failed" ? "送れませんでした" : until(post.at, now)}
        </Txt>
      </View>
      <View className="flex-row items-center gap-[6px]">
        <Avatar pubkey={post.pubkey} size={18} />
        <Txt tone="sub" className="text-[12px]">
          {displayName(profile, post.pubkey)}
          {post.events.length > 1 ? ` · ${post.events.length} つの連投` : ""}
          {first?.kind === 1068 ? " · 投票" : ""}
        </Txt>
      </View>
      <Txt className="text-[14.5px] leading-[22px]" numberOfLines={4}>
        {first?.content ?? ""}
      </Txt>
      {post.error ? (
        <Txt tone="hot" className="text-[12px]">
          {post.error}
        </Txt>
      ) : null}
      {waiting ? (
        <View className="flex-row gap-[8px]">
          <Button size="sm" icon="flame" variant="primary" label="今すぐ上げる" onPress={sendNow} />
          <Button size="sm" icon="close" label="取り消す" onPress={cancel} />
        </View>
      ) : post.status === "sent" && first ? (
        <Button size="sm" icon="chevron-right" label="投稿を見る" style={{ alignSelf: "flex-start" }} onPress={() => router.push(`/thread/${first.id}`)} />
      ) : null}
    </View>
  );
}

/** のろし便（予約投稿）の一覧。待っているもの・上げたもの（3 日まで） */
export default function ScheduledScreen() {
  const posts = useScheduled((s) => s.posts);
  const now = useNow();
  const waiting = posts.filter((p) => p.status !== "sent");
  const sent = posts.filter((p) => p.status === "sent").sort((a, b) => (b.sentAt ?? 0) - (a.sentAt ?? 0));
  return (
    <ScreenFrame>
      <Window title="のろし便" status="予約した投稿" onClose={goBack}>
        <ScrollView className="bg-page" contentContainerStyle={{ paddingVertical: 12 }}>
          {posts.length === 0 ? (
            <EmptyState
              title="予約はありません"
              body="投稿画面の時計のボタンで、時刻を決めて上げられます"
              action={{ label: "書く", icon: "edit", onPress: () => router.push("/compose") }}
            />
          ) : null}
          {waiting.map((p) => (
            <PostCard key={p.id} post={p} now={now} />
          ))}
          {sent.length > 0 ? (
            <Txt tone="sub" className="px-[18px] pb-[6px] pt-[8px] text-[12px] font-bold">
              上げたもの
            </Txt>
          ) : null}
          {sent.map((p) => (
            <PostCard key={p.id} post={p} now={now} />
          ))}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
