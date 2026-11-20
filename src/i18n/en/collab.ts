// 英語の辞書：共同投稿（いっしょに書いた人・共同投稿のお願い・承認）
import type { Dict } from "../index";
import { plural } from "../plural";

const collab: Dict = {
  // ── 投稿画面
  "いっしょに書いた人": "Co-authors",
  "共同投稿にする（相手が承認すると名前が並ぶ）": "Make it a collab post (their name shows once they approve)",
  "{name} と共同投稿": (v) => `Collab with ${v.name}`,
  "{name} ほか {n} 人と共同投稿": (v) => `Collab with ${v.name} +${v.n}`,
  "{n} 人との共同投稿": (v) => `Collab with ${plural(v.n, "person", "people")}`,
  "いっしょに書いた人を選び直す": "Choose co-authors again",
  "共同投稿をやめる": "Stop the collab",
  "いっしょに書いた人を選ぶ": "Choose co-authors",
  "いっしょに書いた人を名前でさがす": "Search co-authors by name",
  "共同投稿にしない": "No collab",
  "{n} 人と共同投稿にする": (v) => `Collab with ${plural(v.n, "person", "people")}`,
  "相手に通知が届き、承認すると相手のリポストとして出て、名前が並びます。承認するまで相手の名前は出ません":
    "They get a notification. When they approve, it goes out as their repost and their name shows next to yours. Until then, their name isn't shown.",
  // ── 通知
  "があなたを共同投稿に誘っています": "invited you to a collab post",
  "が共同投稿を承認しました": "approved your collab post",
  "共同投稿のお願いが届きました": "You were invited to a collab post",
  "承認しました。あなたのリポストとして出ています": "Approved. It's out as your repost",
  "投稿を読み込んでいます。少し待ってからもう一度押してください": "Loading the post. Wait a moment and tap again",
  "共同投稿を承認しました": "Collab post approved",
  "共同投稿を断りますか？": "Decline this collab post?",
  "この通知を消します。相手には何も送りません（あなたの名前は投稿に並びません）":
    "This removes the notification. Nothing is sent to them (your name won't show on the post).",
  "共同投稿を断りました": "Collab post declined",
  "承認しています…": "Approving…",
  "この投稿には、あなたがいっしょに書いた人として書かれていません": "You aren't listed as a co-author on this post",
  // ── 投稿の名前の行
  "{a} と {b} ほか {n} 人の共同投稿": (v) => `Collab post by ${v.a} and ${v.b} +${v.n}`,
  "{a} と {b} の共同投稿": (v) => `Collab post by ${v.a} and ${v.b}`,
  "と": "&",
  "{name} の承認待ち": (v) => `Waiting for ${v.name} to approve`,
  "{name} ほか {n} 人の承認待ち": (v) => `Waiting for ${v.name} +${v.n} to approve`,
  " と共同投稿": " · collab post",
};

export default collab;
