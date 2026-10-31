// 投稿の「⋯」→「そのほか…」の、その投稿の人への操作（Amethyst・細かい動き（書く））：フォローする・外す、リストに追加。
// プロフィールを開かなくても、タイムラインからそのままフォローできる（Amethyst の NoteQuickActionMenu と同じ）
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { isFollowing, myContacts } from "@/nostr/myFollows";
import { changeFollow } from "../followAction";
import type { SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { openAddToListMenu } from "./addToListMenu";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** フォローを変える（押した瞬間に手ごたえ。届かなかったら「ブブッ」と知らせ） */
function applyFollow(pubkey: string, name: string, follow: boolean) {
  feedback.pop(follow);
  changeFollow(myContacts(), pubkey, follow)
    .then((done) => {
      if (done) toast(follow ? `${name} をフォローしました` : `${name} のフォローを外しました`);
    })
    .catch((e: unknown) => {
      feedback.error();
      toast(errText(e), "error");
    });
}

/** その投稿の人をフォローする・外す、リストに追加（自分の投稿・読み取り専用では呼ばない） */
export function authorMenuItems(pubkey: string, name: string): SheetItem[] {
  const following = isFollowing(pubkey);
  return [
    following
      ? {
          label: `${name} のフォローを外す`,
          icon: "user-x",
          tone: "hot",
          // 押しまちがいで外さないように確かめる（プロフィールのフォローボタンと同じ）
          onPress: () =>
            Alert.alert(`${name} のフォローを外しますか？`, undefined, [
              { text: "やめる", style: "cancel" },
              { text: "外す", style: "destructive", onPress: () => applyFollow(pubkey, name, false) },
            ]),
        }
      : { label: `${name} をフォロー`, icon: "user-plus", tone: "accent", onPress: () => applyFollow(pubkey, name, true) },
    { label: "リストに追加…", icon: "users", hint: "自分の人のリスト（NIP-51）に入れる・外す", onPress: () => openAddToListMenu(pubkey, name) },
  ];
}
