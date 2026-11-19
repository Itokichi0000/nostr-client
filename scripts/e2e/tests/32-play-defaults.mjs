// 遊び機能（docs/roadmap.md のフェーズ 2〜10）の確認は、この下に足す
import { nip19 } from "nostr-tools";
import { RELAY, contacts, note, openFresh, profile, publish, query, test, until, user, visible } from "../harness.mjs";

// 足すとき：下の「ここより上に足す」の行のすぐ上に、まとまりごとに続けて書く（ほかの人の確認の途中に差し込まない）。
// 使える部品：open(me, { prefs, play: { 機能の id: true } })・turnOnPlay・goInApp・until・user・profile・publish など（上のほうにある）

test("足あと・「見ました」は、はじめはオフ：選んでいない人がプロフィールを見ても、相手に何も送らない", async () => {
  const visitor = user("e2e-foot-off-visitor");
  const owner = user("e2e-foot-off-owner");
  await Promise.all([profile(visitor), profile(owner)]);
  await contacts(visitor, [owner]);
  await publish(owner, { kind: 10050, content: "", tags: [["relay", RELAY]] });
  await note(owner, "足あとを残さない相手の投稿", 30);
  const page = await openFresh();
  await page.getByText("秘密鍵を入れる").first().click();
  await page.getByLabel("nsec", { exact: true }).fill(nip19.nsecEncode(visitor.sk));
  await page.getByText("保存せずにログイン").first().click();
  await until(() => visible(page, "足あとを残さない相手の投稿"), "フォローの人の投稿が出ない", 15_000);
  await page.getByText("e2e-foot-off-owner", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "フォロワー"), "プロフィールが開かない");
  // 足あとは 3 秒ほど見ると送る作り。十分に待っても、封筒が 1 つも出ていないこと
  await page.waitForTimeout(6000);
  const wraps = (await query({ kinds: [1059], "#p": [owner.pk] })).filter((e) => e.tags.some((t) => t[0] === "k" && (t[1] === "2771" || t[1] === "2772")));
  if (wraps.length > 0) throw new Error("足あとを選んでいないのに、相手に封筒を送った");
  return page;
});
