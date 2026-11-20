// 共同投稿の名前の行：「A と B」（いっしょに書いた人のアイコンを重ねて並べる）。承認した人だけを出す（nostr/collab.ts の useCollab）。
// 承認していない人の名前は出さない（勝手に名前を使えないように）。自分の投稿だけ、まだ承認していない人を「承認待ち」で小さく出す
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { displayName } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

/** 重ねたアイコン（左から書かれた順。ふちは地の色で、重なりを見分ける） */
export function AvatarStack({ people, size = 18 }: { people: readonly string[]; size?: number }) {
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  const ring = pop ? Math.max(1.5, chipLine - 1) : 1.5;
  return (
    <View className="flex-row" accessible={false}>
      {people.slice(0, 3).map((pk, i) => (
        <View
          key={pk}
          style={{ marginLeft: i === 0 ? 0 : -Math.round(size * 0.35), borderRadius: 999, borderWidth: ring, borderColor: pop ? skin.ink : colors.panel, zIndex: 3 - i }}
        >
          <Avatar pubkey={pk} size={size} />
        </View>
      ))}
    </View>
  );
}

/** 一覧の行の名前の代わり：A と [重ねたアイコン] B（ほか N 人）。長い名前はそれぞれ切る（375 の幅でもはみ出さない） */
export function CollabNames({ author, accepted }: { author: string; accepted: readonly string[] }) {
  const authorProfile = useProfileValue(author);
  const firstProfile = useProfileValue(accepted[0]);
  const a = displayName(authorProfile, author);
  const b = displayName(firstProfile, accepted[0]);
  const more = accepted.length - 1;
  const label = more > 0 ? t("{a} と {b} ほか {n} 人の共同投稿", { a, b, n: more }) : t("{a} と {b} の共同投稿", { a, b });
  return (
    <View className="shrink flex-row items-center gap-[4px]" style={{ minWidth: 0 }} testID="collab-names" accessibilityLabel={label}>
      <Txt round className="shrink text-[15.5px]" style={{ minWidth: 0 }} numberOfLines={1} onPress={() => router.push(`/user/${author}`)} accessibilityRole="link">
        {a}
      </Txt>
      <Txt tone="sub" className="shrink-0 text-[13px]">
        {t("と")}
      </Txt>
      <AvatarStack people={accepted} />
      <Txt round className="shrink text-[15.5px]" style={{ minWidth: 0 }} numberOfLines={1} onPress={() => router.push(`/user/${accepted[0]}`)} accessibilityRole="link">
        {b}
      </Txt>
      {more > 0 ? (
        <Txt tone="sub" className="shrink-0 text-[12px]" numberOfLines={1}>
          {t("ほか {n} 人", { n: more })}
        </Txt>
      ) : null}
    </View>
  );
}

/** 自分の共同投稿だけ：まだ承認していない人（ほかの人には出さない） */
export function CollabPending({ author, pending }: { author: string; pending: readonly string[] }) {
  const me = useAccount((s) => s.pubkey);
  const first = useProfileValue(pending[0]);
  if (pending.length === 0 || author !== me) return null;
  const name = displayName(first, pending[0]);
  return (
    <View className="flex-row items-center gap-[4px]" testID="collab-pending">
      <Icon name="clock" size={11} tone="sub" />
      <Txt tone="sub" className="shrink text-[11.5px]" numberOfLines={1}>
        {pending.length === 1 ? t("{name} の承認待ち", { name }) : t("{name} ほか {n} 人の承認待ち", { name, n: pending.length - 1 })}
      </Txt>
    </View>
  );
}

function FocusPerson({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <Txt round className="text-[13px]" onPress={() => router.push(`/user/${pubkey}`)} accessibilityRole="link">
      {displayName(profile, pubkey)}
    </Txt>
  );
}

/** スレッドの主役：見出しの下に「[重ねたアイコン] B・C と共同投稿」（承認した人だけ） */
export function CollabFocusLine({ accepted }: { accepted: readonly string[] }) {
  if (accepted.length === 0) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-[6px]" testID="collab-focus">
      <Icon name="users" size={14} tone="accent" />
      <AvatarStack people={accepted} size={20} />
      <Txt tone="sub" className="shrink text-[13px]">
        {accepted.map((pk, i) => (
          <Txt key={pk} className="text-[13px]">
            {i > 0 ? t("・") : ""}
            <FocusPerson pubkey={pk} />
          </Txt>
        ))}
        {t(" と共同投稿")}
      </Txt>
    </View>
  );
}
