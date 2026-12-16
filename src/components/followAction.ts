// フォロー・フォロー解除の操作（プロフィールの「フォロー」と、一覧のフォローボタンで共通）。
// フォロー一覧（kind 3）がまだないアカウント（作ったばかりなど）は、本人に確かめてから空の一覧から作る
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { Alert } from "@/lib/alert";
import { NoContactsError, setFollow } from "@/nostr/actions";
import { t } from "@/i18n";

/** フォローを変える。確かめて「やめる」を選んだら false */
export async function changeFollow(contacts: NDKEvent | undefined, pubkey: string | string[], follow: boolean): Promise<boolean> {
  try {
    await setFollow(contacts, pubkey, follow);
    return true;
  } catch (e) {
    if (!(e instanceof NoContactsError)) throw e;
    const ok = await new Promise<boolean>((resolve) =>
      Alert.alert(
        t("フォロー一覧を新しく作りますか？"),
        t("このアカウントのフォロー一覧が、リレーに見つかりませんでした（まだ誰もフォローしていないアカウント）。新しく作ってフォローします。\nほかのアプリでフォローしている人がいるなら、「やめる」を押して通信を確かめてください。"),
        [
          { text: t("やめる"), style: "cancel", onPress: () => resolve(false) },
          { text: t("作ってフォロー"), onPress: () => resolve(true) },
        ],
      ),
    );
    if (!ok) return false;
    await setFollow(contacts, pubkey, follow, { startEmpty: true });
    return true;
  }
}
