// 設定 → 投稿の見た目 の見本。本物の部品（NoteRow・RepostLayout・PostFrame）で、見本の投稿を描く。
// 見本の人の名前と反応の数は、この画面を開いているあいだだけ置き場に入れ、閉じたら消す
import { NDKEvent } from "@nostr-dev-kit/ndk";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { useEffect, useMemo } from "react";
import { View } from "react-native";

import { NoteBody, NoteRow, RepostLayout } from "@/components/note/NoteRow";
import { PostFrame } from "@/components/note/PostFrame";
import { t } from "@/i18n";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";
import { useStatsStore, type NoteStats } from "@/nostr/stats";
import { useTheme } from "@/theme/ThemeProvider";

/** 見本の人（ほかの人と重ならない、決まった公開鍵） */
const P = {
  mika: "3dfd183b06c7c625f25c50c44bf4687f000e80b564611ef04ce237551ae0ce3d",
  tom: "8996416f80774258a1cd925eb5f7b7a44a2b05079bb343413edb94d89ce381e9",
  sato: "39356cc6788244f519c16c58756f3f2909fad733cc8f4a3f7863caa086184d8f",
  taro: "f0e9c3f3f1f0eb450f55e89aeda545eeed73d93edcc835f6af3fbc221f5a9359",
};
// 見本の人の名前（置き場に入れるときに t() を通す）
const NAMES: Record<string, string> = { [P.mika]: "みか", [P.tom]: "とむ", [P.sato]: "サトコ", [P.taro]: "ノード太郎" }; // i18n-ignore
const ID = { post: "e1".repeat(32), inner: "e2".repeat(32), repost: "e3".repeat(32) };

const base: NoteStats = {
  replies: 0,
  reposts: 0,
  likes: 0,
  zapSats: 0,
  likedByMe: false,
  repostedByMe: false,
  zappedByMe: false,
  mine: {},
  emojis: {},
  emojiUrls: {},
  emojiBy: {},
};

function sampleEvent(id: string, pubkey: string, content: string, ago: number): NDKEvent {
  return new NDKEvent(ndk, { id, pubkey, kind: 1, content, tags: [], created_at: Math.floor(Date.now() / 1000) - ago, sig: "" });
}

/** 見本の名前・反応の数を置き場に入れ、閉じたら消す */
function useSampleData() {
  const me = useAccount((s) => s.pubkey);
  useEffect(() => {
    const added = Object.keys(NAMES).filter((p) => !useUserProfilesStore.getState().profiles.has(p));
    useUserProfilesStore.setState((st) => {
      const profiles = new Map(st.profiles);
      for (const p of added) profiles.set(p, { name: t(NAMES[p]) });
      return { profiles };
    });
    const post: NoteStats = {
          ...base,
          replies: 4,
          reposts: 2,
          likes: 19,
          zapSats: 2100,
          likedByMe: true,
          mine: { ":noroshi_moji_iine:": { content: ":noroshi_moji_iine:" } },
          emojis: { "♥": 8, ":noroshi_moji_iine:": 5, "🔥": 3, ":noroshi_moji_wakaru:": 2, ":noroshi_kanpai:": 1 },
          emojiBy: {
            "♥": [P.tom, P.sato, P.taro],
            ":noroshi_moji_iine:": [P.tom, P.taro],
            "🔥": [P.taro],
            ":noroshi_moji_wakaru:": [P.sato],
            ":noroshi_kanpai:": [P.tom],
          },
        };
    const inner: NoteStats = { ...base, reposts: 2, likes: 6, emojis: { "♥": 4, "🔥": 2 }, emojiBy: { "♥": [P.mika, P.tom], "🔥": [P.taro] } };
    useStatsStore.setState((st) => ({ byId: { ...st.byId, [ID.post]: post, [ID.inner]: inner } }));
    return () => {
      useUserProfilesStore.setState((st) => {
        const profiles = new Map(st.profiles);
        for (const p of added) profiles.delete(p);
        return { profiles };
      });
      useStatsStore.setState((st) => {
        const byId = { ...st.byId };
        delete byId[ID.post];
        delete byId[ID.inner];
        return { byId };
      });
    };
  }, [me]);
}

export function LookPreview() {
  // 名前・反応の数は置き場から読むので、入れたあとに描き直される
  useSampleData();
  const frame = usePrefs((p) => p.postFrame);
  const { colors } = useTheme();
  const post = useMemo(() => sampleEvent(ID.post, P.mika, t("今夜は駅前でハードウェアウォレットの勉強会。セルフカストディを始めたい人はぜひ #bitcoin"), 4 * 3600), []);
  const inner = useMemo(() => sampleEvent(ID.inner, P.sato, t("丘の上から夕焼け。今日はのろしがよく見える"), 5 * 3600), []);
  const repostAt = (post.created_at ?? 0) + 4 * 3600 - 600;
  return (
    // 見本なので押せないようにする
    <View pointerEvents="none" accessibilityLabel={t("投稿の見た目の見本")} className="py-[4px]" style={{ backgroundColor: frame === "line" ? colors.panel : colors.page }}>
      <PostFrame frame={frame} pubkey={post.pubkey}>
        <NoteRow event={post} />
      </PostFrame>
      {frame === "line" ? <View style={{ height: 1, backgroundColor: colors.line }} /> : null}
      <PostFrame frame={frame} pubkey={inner.pubkey}>
        <View className="px-[16px] pb-[8px] pt-[13px]">
          <RepostLayout reposters={[P.taro, P.tom]} author={inner.pubkey} createdAt={repostAt}>
            <NoteBody event={inner} />
          </RepostLayout>
        </View>
      </PostFrame>
    </View>
  );
}
