// バッジ（NIP-58）のまとめ：もらった（飾る・外す・並べ替え・一覧から隠す）／作った（作る・直す・贈る）／
// 贈った（贈った相手・取り消す）／さがす（フォローの人が作った・もらったバッジ）。?tab=received|made|given|discover で開ける。
// 1 つのバッジの中身は /badge/[naddr]
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { BadgeArt, BADGE_GOLD } from "@/components/badges/BadgeArt";
import { BadgeForm } from "@/components/badges/BadgeForm";
import { agoText, BadgeTile, IssuerName, whenText } from "@/components/badges/BadgeTile";
import { GivePanel } from "@/components/badges/GivePanel";
import { Button } from "@/components/Button";
import { FeedSwipe, tabNeighbors } from "@/components/home/FeedSwipe";
import { FeedTabs, type FeedTab } from "@/components/home/FeedTabs";
import { Icon, type IconName } from "@/components/icons/Icon";
import { RowPress } from "@/components/motion";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { forgetBadgeAwards, useAwardedTo, useBadgeDiscovery, useGivenAwards, type GivenAward } from "@/nostr/badgeAwards";
import {
  badgeRoute,
  badgesSeenAt,
  markBadgesSeen,
  MAX_SHOWN_BADGES,
  moveShownBadge,
  revokeAward,
  setBadgeHidden,
  setBadgeShown,
  useHiddenBadges,
  useMyBadgeDefs,
  useReceivedBadges,
  type Badge,
  type Received,
} from "@/nostr/badges";
import { isEnglish, t, tc } from "@/i18n";

type Tab = "received" | "made" | "given" | "discover";
const TABS: (FeedTab & { id: Tab; en: string })[] = [
  // 英語の名前は並べて持つ（「さがす」などの短い言葉は、ほかの画面では別の訳になるため）
  { id: "received", label: "もらった", en: "Received", icon: "award" }, // i18n-ignore
  { id: "made", label: "作った", en: "Created", icon: "edit" }, // i18n-ignore
  { id: "given", label: "贈った", en: "Given", icon: "send" }, // i18n-ignore
  { id: "discover", label: "さがす", en: "Discover", icon: "compass" }, // i18n-ignore
];
const isTab = (v: unknown): v is Tab => TABS.some((t) => t.id === v);
const TAB_IDS = TABS.map((x) => x.id);

/** 一覧に一度に出す数 */
const PAGE = 40;

const errorToast = (e: unknown) => {
  feedback.error();
  toast(e instanceof Error ? e.message : String(e), "error");
};

function SmallButton({ icon, label, onPress, disabled, flip }: { icon: IconName; label: string; onPress: () => void; disabled?: boolean; flip?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={4}
      onPress={() => {
        feedback.tap();
        onPress();
      }}
      className="h-[32px] w-[32px] items-center justify-center rounded-full bg-chip"
      style={{ opacity: disabled ? 0.35 : 1, transform: flip ? [{ rotate: "180deg" }] : undefined }}
    >
      <Icon name={icon} size={14} tone="sub" weight={2.6} />
    </Pressable>
  );
}

/** 見出しと補足 */
function Section({ title, note }: { title: string; note?: string }) {
  return (
    <View className="gap-[1px] px-[2px] pt-[4px]">
      <Txt round className="text-[15px]">
        {title}
      </Txt>
      {note ? (
        <Txt tone="sub" className="text-[11.5px] leading-[17px]">
          {note}
        </Txt>
      ) : null}
    </View>
  );
}

/** 人の名前を「A、B ほか N 人」で */
function PeopleLine({ people, template }: { people: string[]; template?: (who: string) => string }) {
  const a = useProfileValue(people[0]);
  const b = useProfileValue(people[1]);
  const names = [people[0] ? displayName(a, people[0]) : "", people[1] ? displayName(b, people[1]) : ""].filter(Boolean).join(t("、"));
  const more = people.length - Math.min(2, people.length);
  const who = names + (more > 0 ? t(" ほか {n} 人", { n: more }) : "");
  return (
    <Txt tone="sub" className="text-[11.5px]" numberOfLines={2}>
      {template ? template(who) : who}
    </Txt>
  );
}

// ─── もらった ───

function ReceivedRow({
  r,
  index,
  count,
  shown,
  isNew,
  hidden,
  busy,
  canSign,
  onToggle,
  onMove,
  onHide,
}: {
  r: Received;
  /** 飾っているものの並びの何番目か（飾っていなければ -1） */
  index: number;
  count: number;
  shown: boolean;
  isNew: boolean;
  hidden: boolean;
  busy: boolean;
  canSign: boolean;
  onToggle: () => void;
  onMove: (d: -1 | 1) => void;
  onHide: () => void;
}) {
  const b = r.badge;
  return (
    <View className="flex-row items-center gap-[8px] px-[10px] py-[9px]" style={{ opacity: hidden ? 0.55 : 1 }}>
      <RowPress
        accessibilityRole="button"
        accessibilityLabel={t("バッジ：{name}", { name: b.name }) + (isNew ? t("（新しい）") : "")}
        onPress={() => router.push(badgeRoute(b.coord))}
        radius={14}
        className="flex-1 flex-row items-center gap-[10px] py-[2px]"
      >
        <View>
          <BadgeArt badge={b} size={48} />
          {isNew ? (
            <View className="absolute right-[-6px] top-[-6px] rounded-full bg-hot px-[5px] py-[1px]">
              <Txt tone="panel" className="text-[9.5px] font-bold">
                NEW
              </Txt>
            </View>
          ) : null}
        </View>
        <View className="flex-1 gap-[1px]">
          <Txt className="text-[14px] font-bold" numberOfLines={1}>
            {b.name}
          </Txt>
          <IssuerName pubkey={b.issuer} prefix="" className="text-[11.5px]" />
          <Txt tone="sub" className="text-[11px]">
            {whenText(r.award.created_at, t("もらいました"))}
          </Txt>
        </View>
      </RowPress>
      {canSign ? (
        <>
          {shown ? (
            <>
              <SmallButton icon="arrow-up" label={t("{name} を上へ", { name: b.name })} disabled={busy || index <= 0} onPress={() => onMove(-1)} />
              <SmallButton icon="arrow-up" flip label={t("{name} を下へ", { name: b.name })} disabled={busy || index >= count - 1} onPress={() => onMove(1)} />
            </>
          ) : (
            <SmallButton icon={hidden ? "eye" : "eye-off"} label={hidden ? t("{name} を一覧に戻す", { name: b.name }) : t("{name} を一覧から隠す", { name: b.name })} disabled={busy} onPress={onHide} />
          )}
          <Button size="sm" variant={shown ? "selected" : "accent"} label={shown ? t("外す") : t("飾る")} accessibilityLabel={shown ? t("{name} を外す", { name: b.name }) : t("{name} を飾る", { name: b.name })} disabled={busy} onPress={onToggle} />
        </>
      ) : null}
    </View>
  );
}

function ReceivedTab({ me, canSign }: { me: string; canSign: boolean }) {
  const received = useReceivedBadges(me);
  const hidden = useHiddenBadges(me);
  const [showHidden, setShowHidden] = useState(false);
  const [shownNow, setShownNow] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [seenAt] = useState(() => badgesSeenAt(me));
  // 開いたら、もらったバッジは「見た」にする（次に開いたときは NEW を外す）
  useEffect(() => {
    if (received.loading || received.list.length === 0) return;
    markBadgesSeen(me, Math.max(...received.list.map((r) => r.award.created_at ?? 0)));
  }, [me, received.loading, received.list]);

  const shown = shownNow ?? received.shown;
  const byCoord = useMemo(() => new Map(received.list.map((r) => [r.badge.coord, r])), [received.list]);
  const showing = shown.map((c) => byCoord.get(c)).filter((r): r is Received => !!r);
  const rest = received.list.filter((r) => !shown.includes(r.badge.coord));
  const visibleRest = rest.filter((r) => showHidden || !hidden.includes(r.badge.coord));
  const hiddenCount = rest.length - rest.filter((r) => !hidden.includes(r.badge.coord)).length;

  const run = async (fn: () => Promise<string[]>, done?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      setShownNow(await fn());
      if (done) toast(done);
    } catch (e) {
      errorToast(e);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (r: Received, on: boolean) => {
    if (on && shown.length >= MAX_SHOWN_BADGES) return toast(t("プロフィールに飾れるのは {n} 個までです", { n: MAX_SHOWN_BADGES }), "error");
    feedback.pop(on);
    void run(() => setBadgeShown(r.badge.coord, r.award.id, on), on ? t("「{name}」をプロフィールに飾りました", { name: r.badge.name }) : t("「{name}」を外しました", { name: r.badge.name }));
  };

  if (received.loading) return <SkeletonRows count={3} />;
  if (received.list.length === 0)
    return <EmptyState title={t("まだバッジをもらっていません")} body={t("イベントやお店、友だちからバッジ（NIP-58）を贈られると、ここに届きます。プロフィールに飾るかは自分で決められます")} />;

  const row = (r: Received, index: number, isShown: boolean) => (
    <ReceivedRow
      r={r}
      index={index}
      count={showing.length}
      shown={isShown}
      isNew={(r.award.created_at ?? 0) > seenAt}
      hidden={hidden.includes(r.badge.coord)}
      busy={busy}
      canSign={canSign}
      onToggle={() => toggle(r, !isShown)}
      onMove={(d) => void run(() => moveShownBadge(r.badge.coord, d))}
      onHide={() => {
        const h = !hidden.includes(r.badge.coord);
        setBadgeHidden(me, r.badge.coord, h);
        toast(h ? t("「{name}」を一覧から隠しました（この端末だけ）", { name: r.badge.name }) : t("「{name}」を一覧に戻しました", { name: r.badge.name }));
      }}
    />
  );

  return (
    <>
      <Section title={t("飾っている（{n}）", { n: showing.length })} note={t("プロフィールにこの順で並びます。飾るかどうかは、もらった人が決めます（NIP-58）")} />
      {showing.length === 0 ? (
        <View className="items-center rounded-[16px] border-line py-[14px]" style={{ borderWidth: 1.5, borderStyle: "dashed" }}>
          <Txt tone="sub" className="text-[12.5px]">
            {t("下の「飾る」で選べます")}
          </Txt>
        </View>
      ) : (
        <View className="overflow-hidden rounded-[18px] border border-line bg-panel">
          {showing.map((r, i) => (
            <View key={r.badge.coord} className={i > 0 ? "border-t border-line" : ""}>
              {row(r, i, true)}
            </View>
          ))}
        </View>
      )}
      <Section title={t("もらったバッジ（{n}）", { n: rest.length - hiddenCount })} note={t("新しい順。押すとバッジの中身")} />
      {visibleRest.length > 0 ? (
        <View className="overflow-hidden rounded-[18px] border border-line bg-panel">
          {visibleRest.slice(0, limit).map((r, i) => (
            <View key={r.badge.coord} className={i > 0 ? "border-t border-line" : ""}>
              {row(r, -1, false)}
            </View>
          ))}
        </View>
      ) : (
        <Txt tone="sub" className="py-[6px] text-center text-[12.5px]">
          {t("ほかのバッジはありません")}
        </Txt>
      )}
      {visibleRest.length > limit ? <Button label={t("もっと見る（あと {n} 個）", { n: visibleRest.length - limit })} onPress={() => setLimit((n) => n + PAGE)} /> : null}
      {hiddenCount > 0 ? (
        <Pressable accessibilityRole="button" onPress={() => setShowHidden(!showHidden)} className="self-center py-[6px]">
          <Txt tone="accent" className="text-[12.5px] font-bold">
            {showHidden ? t("隠したバッジをしまう") : t("隠したバッジ（{n}）を見る", { n: hiddenCount })}
          </Txt>
        </Pressable>
      ) : null}
    </>
  );
}

// ─── 作った ───

function MyBadge({ badge, given, onChanged }: { badge: Badge; given: number; onChanged: () => void }) {
  const [mode, setMode] = useState<"give" | "edit" | null>(null);
  return (
    <View className="gap-[10px] rounded-[18px] border border-line bg-panel p-[12px]">
      <View className="flex-row items-center gap-[12px]">
        <RowPress
          accessibilityRole="button"
          accessibilityLabel={t("バッジ：{name}", { name: badge.name })}
          onPress={() => router.push(badgeRoute(badge.coord))}
          radius={14}
          className="flex-1 flex-row items-center gap-[12px]"
        >
          <BadgeArt badge={badge} size={52} />
          <View className="flex-1 gap-[2px]">
            <Txt className="text-[14.5px] font-bold" numberOfLines={1}>
              {badge.name}
            </Txt>
            {badge.description ? (
              <Txt tone="sub" className="text-[12px]" numberOfLines={2}>
                {badge.description}
              </Txt>
            ) : null}
            <Txt tone="sub" className="text-[11.5px]">
              {given > 0 ? t("{n} 人に贈りました", { n: given }) : t("まだだれにも贈っていません")}
            </Txt>
          </View>
        </RowPress>
      </View>
      <View className="flex-row gap-[8px]">
        <Button
          style={{ flex: 1 }}
          size="sm"
          icon="award"
          variant={mode === "give" ? "selected" : "accent"}
          label={t("贈る")}
          accessibilityLabel={t("「{name}」を贈る", { name: badge.name })}
          onPress={() => setMode(mode === "give" ? null : "give")}
        />
        <Button
          style={{ flex: 1 }}
          size="sm"
          icon="edit"
          variant={mode === "edit" ? "selected" : "outline"}
          label={t("直す")}
          accessibilityLabel={t("「{name}」を直す", { name: badge.name })}
          onPress={() => setMode(mode === "edit" ? null : "edit")}
        />
      </View>
      {mode === "give" ? (
        <GivePanel
          badge={badge}
          onGiven={() => {
            setMode(null);
            onChanged();
          }}
        />
      ) : null}
      {mode === "edit" ? (
        <BadgeForm
          initial={badge}
          onCancel={() => setMode(null)}
          onDone={() => {
            setMode(null);
            onChanged();
          }}
        />
      ) : null}
    </View>
  );
}

function MadeTab({ me, canSign }: { me: string; canSign: boolean }) {
  const [nonce, setNonce] = useState(0);
  const mine = useMyBadgeDefs(me, nonce);
  const awarded = useAwardedTo(me, nonce);
  const [making, setMaking] = useState(false);
  if (!canSign) return <EmptyState title={t("署名方式でログインすると使えます")} body={t("バッジを作る・贈るには署名が要ります")} />;
  return (
    <>
      <View className="flex-row items-start gap-[10px] rounded-[18px] bg-soft px-[14px] py-[12px]">
        <Icon name="award" size={18} color={BADGE_GOLD} />
        <Txt className="flex-1 text-[12.5px] leading-[19px]">
          {t("自分のバッジ（NIP-58）を作って、イベントに来てくれた人・お世話になった人に贈れます。もらった人はプロフィールに飾れます（ほかの Nostr のアプリでも見えます）")}
        </Txt>
      </View>
      {mine.loading && mine.list.length === 0 ? (
        <SkeletonRows count={2} />
      ) : mine.list.length === 0 && !making ? (
        <EmptyState title={t("まだバッジを作っていません")} body={t("下の「バッジを作る」から作れます")} />
      ) : (
        mine.list.map((b) => <MyBadge key={b.coord} badge={b} given={awarded.get(b.coord)?.size ?? 0} onChanged={() => setNonce((n) => n + 1)} />)
      )}
      {making ? (
        <BadgeForm
          onCancel={() => setMaking(false)}
          onDone={() => {
            setMaking(false);
            setNonce((n) => n + 1);
          }}
        />
      ) : (
        <Button variant="accent" icon="plus" label={t("バッジを作る")} onPress={() => setMaking(true)} />
      )}
    </>
  );
}

// ─── 贈った ───

function GivenRow({ g, badge, onRevoke }: { g: GivenAward; badge: Badge | undefined; onRevoke: () => void }) {
  const name = badge?.name ?? t("（読み込めないバッジ）");
  return (
    <View className="flex-row items-center gap-[8px] px-[10px] py-[10px]">
      <RowPress
        accessibilityRole="button"
        accessibilityLabel={t("バッジ：{name}（{n} 人に贈った）", { name, n: g.recipients.length })}
        onPress={() => router.push(badgeRoute(g.coord))}
        radius={14}
        className="flex-1 flex-row items-center gap-[10px]"
      >
        <BadgeArt badge={badge ?? {}} size={44} />
        <View className="flex-1 gap-[3px]">
          <Txt className="text-[14px] font-bold" numberOfLines={1}>
            {name}
          </Txt>
          <View className="flex-row items-center">
            {g.recipients.slice(0, 5).map((p, i) => (
              <View key={p} style={{ marginLeft: i === 0 ? 0 : -6 }}>
                <Avatar pubkey={p} size={20} border="panel" />
              </View>
            ))}
          </View>
          <PeopleLine people={g.recipients} template={(who) => t("{who}に贈りました · {ago}", { who, ago: agoText(g.at) })} />
        </View>
      </RowPress>
      <Button size="sm" label={tc("badge", "取り消す")} accessibilityLabel={t("「{name}」の贈りもの（{n} 人）を取り消す", { name, n: g.recipients.length })} onPress={onRevoke} />
    </View>
  );
}

function GivenTab({ me, canSign }: { me: string; canSign: boolean }) {
  const [nonce, setNonce] = useState(0);
  const given = useGivenAwards(me, nonce);
  const defs = useMyBadgeDefs(me);
  const byCoord = useMemo(() => new Map(defs.list.map((b) => [b.coord, b])), [defs.list]);
  const [limit, setLimit] = useState(PAGE);
  const revoke = (g: GivenAward) => {
    const name = byCoord.get(g.coord)?.name ?? t("バッジ");
    Alert.alert(
      t("「{name}」の贈りものを取り消しますか？", { name }),
      (g.recipients.length > 1 ? t("一緒に贈った {n} 人の分が、まとめて取り消されます。", { n: g.recipients.length }) : "") +
        t("取り消しの依頼（NIP-09）を送ります。リレーやほかのアプリによっては残ることがあります"),
      [
        { text: t("やめる"), style: "cancel" },
        {
          text: tc("badge", "取り消す"),
          style: "destructive",
          onPress: () =>
            void revokeAward(g.award)
              .then(() => {
                feedback.sent();
                toast(t("贈りものを取り消しました"));
                forgetBadgeAwards(g.coord, me);
                setNonce((n) => n + 1);
              })
              .catch(errorToast),
        },
      ],
    );
  };
  if (!canSign) return <EmptyState title={t("署名方式でログインすると使えます")} body={t("バッジを贈るには署名が要ります")} />;
  if (given.loading && given.list.length === 0) return <SkeletonRows count={3} />;
  if (given.list.length === 0) return <EmptyState title={t("まだバッジを贈っていません")} body={t("「作った」から、自分のバッジを贈れます")} />;
  return (
    <>
      <Section title={t("贈ったもの（{n}）", { n: given.list.length })} note={t("新しい順。取り消すと、その贈りもので贈った人全員のバッジが消えます")} />
      <View className="overflow-hidden rounded-[18px] border border-line bg-panel">
        {given.list.slice(0, limit).map((g, i) => (
          <View key={g.award.id} className={i > 0 ? "border-t border-line" : ""}>
            <GivenRow g={g} badge={byCoord.get(g.coord)} onRevoke={() => revoke(g)} />
          </View>
        ))}
      </View>
      {given.list.length > limit ? <Button label={t("もっと見る（あと {n} 件）", { n: given.list.length - limit })} onPress={() => setLimit((n) => n + PAGE)} /> : null}
    </>
  );
}

// ─── さがす ───

function DiscoverTab({ me }: { me: string }) {
  const follows = useFollows();
  const list = useMemo(() => [...follows], [follows]);
  const d = useBadgeDiscovery(me, list, list.length > 0);
  if (list.length === 0) return <EmptyState title={t("まだだれもフォローしていません")} body={t("フォローしている人が作ったバッジ・もらったバッジがここに並びます")} />;
  if (d.loading) return <SkeletonRows count={3} />;
  if (d.made.length === 0 && d.received.length === 0)
    return <EmptyState title={t("バッジが見つかりません")} body={t("フォローしている人が作ったバッジ・もらったバッジは、まだありません")} />;
  return (
    <>
      {d.received.length > 0 ? (
        <>
          <Section title={t("フォローの人がもらったバッジ")} note={t("新しい順。作った人が贈ったものだけ")} />
          <View className="flex-row flex-wrap" style={{ gap: 12 }}>
            {d.received.map((x) => (
              <BadgeTile
                key={x.badge.coord}
                badge={x.badge}
                size={64}
                width={96}
                extra={<PeopleLine people={x.people} />}
                label={t("バッジ：{name}（フォローの人 {n} 人がもらった）", { name: x.badge.name, n: x.people.length })}
              />
            ))}
          </View>
        </>
      ) : null}
      {d.made.length > 0 ? (
        <>
          <Section title={t("フォローの人が作ったバッジ")} note={t("新しい順")} />
          <View className="flex-row flex-wrap" style={{ gap: 12 }}>
            {d.made.map((b) => (
              <BadgeTile key={b.coord} badge={b} size={64} width={96} showIssuer />
            ))}
          </View>
        </>
      ) : null}
    </>
  );
}

export default function BadgesScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const [tab, setTab] = useState<Tab>(() => (isTab(params.tab) ? params.tab : "received"));
  return (
    <ScreenFrame>
      <Window title={t("バッジ")} onClose={goBack}>
        <FeedTabs<Tab> tabs={TABS.map((x) => ({ ...x, label: isEnglish() ? x.en : x.label }))} current={tab} onSelect={setTab} homeFeeds={false} />
        {/* 横にはらうと、となりのタブへ */}
        <FeedSwipe enabled motionKey={tab} {...tabNeighbors(TAB_IDS, tab, setTab)}>
        <ScrollView
          contentContainerStyle={{ padding: 14, gap: 12, width: "100%", maxWidth: 640, alignSelf: "center" }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
          {!me ? null : tab === "received" ? (
            <ReceivedTab me={me} canSign={canSign} />
          ) : tab === "made" ? (
            <MadeTab me={me} canSign={canSign} />
          ) : tab === "given" ? (
            <GivenTab me={me} canSign={canSign} />
          ) : (
            <DiscoverTab me={me} />
          )}
        </ScrollView>
        </FeedSwipe>
      </Window>
    </ScreenFrame>
  );
}
