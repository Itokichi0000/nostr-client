// 投稿に使ったアプリの名前（NIP-89 の client タグ）。NDK は ndk.clientName があると、署名するイベント
// （プロフィール・フォロー一覧・DM の封筒・Zap のリクエスト・削除などは除く）に ["client", 名前] を付ける。
// 設定 → 投稿「投稿にアプリの名前（Noroshi）を付ける」に合わせて、ndk.clientName を付けたり外したりする（初めはオン）。
// actions.ts から読み込む（どのイベントを署名するより先に効かせる）
import { usePostOptions } from "@/lib/postOptions";
import { ndk } from "./ndk";

export const CLIENT_NAME = "Noroshi";

function apply() {
  // どのアプリを使っているかがほかの人にわかるので、設定でオフにしたら付けない
  ndk.clientName = usePostOptions.getState().clientTag ? CLIENT_NAME : undefined;
}

apply();
usePostOptions.subscribe((s, prev) => {
  if (s.clientTag !== prev.clientTag) apply();
});
