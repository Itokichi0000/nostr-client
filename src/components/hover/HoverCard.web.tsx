// 人の名前・アイコンにマウスを乗せると、少し待ってから小さなプロフィールのカードを出す（パソコンの Web 版・Mac アプリ）。
// カードにはアイコン・名前・呼び名（確かめた NIP-05）・自己紹介の 2 行・フォロー・メッセージ。離れたら少し待って消す
// （カードへマウスを動かすあいだに消えないように）。Amethyst のデスクトップ版も同じ：UserHoverCardAnchor.kt（250ms で開き、300ms で閉じる）。
// 一覧の行の中では、ほかの行の下に隠れないよう、カードは body の直下に描く（createPortal）
import { NDKKind } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";

import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { useAccount, useCanSign } from "@/nostr/account";
import { ThemeScope } from "@/theme/ThemeProvider";
import { Avatar } from "../Avatar";
import { changeFollow } from "../followAction";
import { Handle } from "../Handle";
import { Icon } from "../icons/Icon";
import { toast } from "../overlay/Toast";
import { Txt } from "../Txt";
import { t } from "@/i18n";

/** 乗せてから出すまで・離れてから消すまで */
const OPEN_MS = 400;
const CLOSE_MS = 280;
const CARD_W = 300;

type Place = { left: number; top?: number; bottom?: number };

/** いま開いているカード（同時に 1 つだけ。別の人に乗せたら、前のものは閉じる） */
let closeOpen: (() => void) | null = null;

export function HoverCardAnchor({ pubkey, children, style }: { pubkey: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const ref = useRef<View>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = () => {
    if (openTimer.current) clearTimeout(openTimer.current);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    openTimer.current = null;
    closeTimer.current = null;
  };
  useEffect(() => clear, []);
  // アイコンだけのボタンの説明（lib/webTitles）を、カードの出るところには付けない
  useEffect(() => {
    (ref.current as unknown as HTMLElement | null)?.setAttribute?.("data-hovercard", "1");
  }, []);
  const hideSoon = () => {
    if (openTimer.current) clearTimeout(openTimer.current);
    openTimer.current = null;
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setPlace(null), CLOSE_MS);
  };
  const stay = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const enter = (e: { nativeEvent: { pointerType?: string } }) => {
    // 指で触ったとき（スマホのブラウザ）は出さない。マウスだけ
    if (e.nativeEvent.pointerType && e.nativeEvent.pointerType !== "mouse") return;
    stay();
    if (place || openTimer.current) return;
    openTimer.current = setTimeout(() => {
      openTimer.current = null;
      const el = ref.current as unknown as HTMLElement | null;
      if (!el?.getBoundingClientRect) return;
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const left = Math.max(8, Math.min(r.left, vw - CARD_W - 8));
      // 下に入らなければ上に出す
      const next: Place = r.bottom + 230 > vh && r.top > 240 ? { left, bottom: vh - r.top + 6 } : { left, top: r.bottom + 6 };
      closeOpen?.();
      closeOpen = () => setPlace(null);
      setPlace(next);
    }, OPEN_MS);
  };
  return (
    <View ref={ref} style={style} onPointerEnter={enter} onPointerLeave={hideSoon}>
      {children}
      {place && typeof document !== "undefined"
        ? createPortal(
            <View
              // 開いたカードに乗せているあいだは消さない
              onPointerEnter={stay}
              onPointerLeave={hideSoon}
              style={{ position: "fixed", left: place.left, top: place.top, bottom: place.bottom, width: CARD_W, zIndex: 60 } as unknown as ViewStyle}
            >
              <ThemeScope style={{ flex: 0 }}>
                <ProfileCard pubkey={pubkey} onDone={() => setPlace(null)} />
              </ThemeScope>
            </View>,
            document.body,
          )
        : null}
    </View>
  );
}

function ProfileCard({ pubkey, onDone }: { pubkey: string; onDone: () => void }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const nip05 = typeof profile?.nip05 === "string" ? profile.nip05 : undefined;
  const about = typeof profile?.about === "string" ? profile.about.replace(/\s+/g, " ").trim() : "";
  const me = useAccount((s) => s.pubkey);
  const open = (path: string) => {
    onDone();
    router.push(path as never);
  };
  return (
    <View
      testID="hover-profile-card"
      accessibilityRole="summary"
      accessibilityLabel={t("{name} のプロフィールのカード", { name })}
      className="gap-[10px] rounded-[18px] border border-line bg-panel p-[14px]"
      style={{ boxShadow: "0 12px 32px rgba(30,15,60,0.22)" }}
    >
      <View className="flex-row items-center gap-[10px]">
        <Pressable accessibilityRole="link" accessibilityLabel={t("{name} のプロフィールを開く", { name })} onPress={() => open(`/user/${pubkey}`)}>
          <Avatar pubkey={pubkey} size={48} />
        </Pressable>
        <View className="flex-1 gap-[1px]" style={{ minWidth: 0 }}>
          <Txt className="text-[15.5px] font-bold" numberOfLines={1} onPress={() => open(`/user/${pubkey}`)} accessibilityRole="link">
            {name}
          </Txt>
          <Handle pubkey={pubkey} nip05={nip05} className="shrink text-[12px]" />
        </View>
      </View>
      {about ? (
        <Txt tone="sub" className="text-[13px] leading-[19px]" numberOfLines={2}>
          {about}
        </Txt>
      ) : null}
      {pubkey !== me ? (
        <View className="flex-row gap-[8px]">
          <CardFollow pubkey={pubkey} name={name} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("{name} にメッセージ", { name })}
            onPress={() => open(`/dm/${pubkey}`)}
            className="h-[34px] flex-1 flex-row items-center justify-center gap-[6px] rounded-full border border-line"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Icon name="mail" size={15} tone="fg" />
            <Txt className="text-[13px] font-bold">{t("メッセージ")}</Txt>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** カードのフォローのボタン（外すのはプロフィールの画面で。カードの上で押しまちがえて外さないように） */
function CardFollow({ pubkey, name }: { pubkey: string; name: string }) {
  const canSign = useCanSign();
  const follows = useFollows();
  const contacts = useNDKSessionEvent(NDKKind.Contacts);
  const [busy, setBusy] = useState(false);
  const following = follows.has(pubkey);
  if (!canSign) return null;
  if (following) {
    return (
      <View className="h-[34px] flex-1 flex-row items-center justify-center gap-[6px] rounded-full bg-soft">
        <Icon name="check" size={15} tone="accent" weight={2.6} />
        <Txt tone="accent" className="text-[13px] font-bold">
          {t("フォロー中")}
        </Txt>
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{name} をフォロー", { name })}
      disabled={busy}
      onPress={async () => {
        setBusy(true);
        feedback.pop(true);
        try {
          if (await changeFollow(contacts, pubkey, true)) toast(t("フォローしました"));
        } catch (e) {
          feedback.error();
          toast(e instanceof Error ? e.message : String(e), "error");
        } finally {
          setBusy(false);
        }
      }}
      className="h-[34px] flex-1 flex-row items-center justify-center gap-[6px] rounded-full bg-accent"
      style={({ pressed }) => ({ opacity: pressed || busy ? 0.7 : 1 })}
    >
      <Icon name="user-plus" size={15} tone="panel" />
      <Txt tone="panel" className="text-[13px] font-bold">
        {t("フォロー")}
      </Txt>
    </Pressable>
  );
}
