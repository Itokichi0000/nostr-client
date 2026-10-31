// いまのアカウントのフォロー（Amethyst・細かい動き（書く））。画面の外（投稿のメニューなど、フックを使えないところ）から読むために、
// Services が NDK のセッションのフォローとフォロー一覧（kind 3）をここに入れる
import type { NDKEvent } from "@nostr-dev-kit/ndk";

let follows: ReadonlySet<string> = new Set();
let contacts: NDKEvent | undefined;

/** Services が呼ぶ：フォローしている人と、いまのフォロー一覧（フォローを変えるときの土台） */
export function setMyFollows(next: ReadonlySet<string>, event: NDKEvent | undefined) {
  follows = next;
  contacts = event;
}

/** その人をフォローしているか */
export const isFollowing = (pubkey: string) => follows.has(pubkey);

/** いまのフォロー一覧（kind 3。まだ読めていなければ undefined。changeFollow がリレーから取り直す） */
export const myContacts = () => contacts;
