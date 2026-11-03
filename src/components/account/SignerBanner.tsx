// ログインの状態の知らせ。読み取り専用・署名者を読み込めなかったときに、わけとログインし直す入り口を出す。
// 出るときは下からふわっと浮かび、ログインし直して直ったら、少し縮みながら薄くなって消える（SoftPresence。消えるあいだは前の文のまま）
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { SoftPresence } from "@/components/SoftPresence";
import { Txt } from "@/components/Txt";
import { retrySignerRestore, SIGNING_LOGINS, useSignerHealth, type SignerHealth } from "@/nostr/signerHealth";

/** 知らせの中身が替わったか（useSignerHealth は描くたびに新しいものを返すので、中身で比べる） */
const signature = (h: SignerHealth) => (h.state === "lost" ? `lost|${h.kind}|${h.error ?? ""}|${h.retrying}` : h.state);

export function SignerBanner() {
  const h = useSignerHealth();
  const show = h.state !== "ok";
  const [held, setHeld] = useState({ sig: signature(h), h });
  if (show && held.sig !== signature(h)) setHeld({ sig: signature(h), h });
  const view = show ? h : held.h;
  return <SoftPresence visible={show}>{view.state === "ok" ? null : <BannerBody h={view} />}</SoftPresence>;
}

function BannerBody({ h }: { h: Exclude<SignerHealth, { state: "ok" }> }) {
  const lost = h.state === "lost";
  return (
    <View className="mx-[12px] mb-[10px] gap-[8px] rounded-[18px] bg-soft px-[14px] py-[12px]" accessibilityRole="alert">
      <View className="flex-row items-start gap-[8px]">
        <Icon name={lost ? "key" : "eye"} size={17} tone={lost ? "hot" : "accent"} />
        <View className="flex-1 gap-[3px]">
          <Txt className="text-[14px] font-bold">{lost ? "ログインを読み込めませんでした" : "読み取り専用でログインしています"}</Txt>
          <Txt tone="sub" className="text-[12.5px] leading-[18px]">
            {lost
              ? h.retrying
                ? `${h.kind} のログインを読み込み直しています…`
                : `${h.kind} のログインを作り直せませんでした${h.error ? `（${h.error}）` : ""}。いまは読むだけになっています。ログインし直すと、投稿・いいね・DM・プロフィールの編集が使えます`
              : `npub だけでログインしているので、投稿・いいね・DM・プロフィールの編集は使えません。${SIGNING_LOGINS}でログインし直すと使えます`}
          </Txt>
        </View>
      </View>
      <View className="flex-row flex-wrap gap-[8px]">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="署名方式でログインし直す"
          onPress={() => router.push("/account-add")}
          className="flex-row items-center gap-[5px] rounded-full bg-accent px-[14px] py-[7px]"
        >
          <Icon name="key" size={14} tone="panel" />
          <Txt tone="panel" className="text-[13px] font-bold">
            ログインし直す
          </Txt>
        </Pressable>
        {lost && !h.retrying ? (
          <Pressable accessibilityRole="button" accessibilityLabel="読み込みをもう一度試す" onPress={retrySignerRestore} className="rounded-full bg-panel px-[14px] py-[7px]">
            <Txt tone="accent" className="text-[13px] font-bold">
              もう一度読み込む
            </Txt>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
