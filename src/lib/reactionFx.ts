// いま自分がリアクションした投稿（Misskey のように、押したリアクションをぽんと弾ませるため）。
// リアクションのボタンが新しく現れたときも、押した直後なら弾ませる
const recent = new Map<string, number>();

export function markReacted(id: string) {
  recent.set(id, Date.now());
  if (recent.size > 50) recent.delete(recent.keys().next().value as string);
}

/** 3 秒以内に自分がリアクションした投稿か */
export function justReacted(id: string): boolean {
  const at = recent.get(id);
  return at !== undefined && Date.now() - at < 3000;
}
