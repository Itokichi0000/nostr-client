// 英語の辞書：ホームの「おすすめ」（components/home/ForYouFeed.tsx・feedChips.ts）。
// フィードの名前（tc("foryou", …)）と説明（BASE_FEEDS の about。t(変数) で引く）は、確かめるスクリプトに見えないので手で足している
import type { Dict } from "../index";

const forYou: Dict = {
  "foryou|おすすめ": "For you",
  "フォローのフォローと世界のリレーの投稿を、あなたのいいね・タグ・言葉から、この端末の中だけで選んで並べる":
    "Posts from people your follows follow and from global relays, picked on this device from your likes, tags and language",
  // なぜ出たかの札
  よくいいねする人: "You often like them",
  よくやりとりする人: "You often talk with them",
  よく反応されています: "Getting lots of reactions",
  "「{word}」の話題": (v) => `About “${v.word}”`,
  "おすすめの理由：{text}": (v) => `Why you see this: ${v.text}`,
  "フォローのフォローと世界のリレーから、この端末の中だけで選んでいます（どこにも送りません）":
    "Picked on this device from people your follows follow and from global relays (nothing is sent anywhere)",
  "おすすめできる投稿がまだ見つかりません。人をフォローしたり、いいねしたりすると選びやすくなります":
    "No posts to suggest yet. Following people and liking posts helps us pick better ones",
};

export default forYou;
