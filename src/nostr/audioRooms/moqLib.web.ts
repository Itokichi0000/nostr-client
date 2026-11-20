// 音声ルームの声（MoQ）の部品。Web 版・Mac アプリだけ、使うとき（部屋に入るとき）に読み込む（moqTransport.web.ts の await import）。
// 版は Nostr Nests（nostrnests.com）と同じもの（@moq/lite 0.1.7・@moq/publish 0.2.3・@moq/watch 0.2.3）。
// 版を上げるときは、Nests が使っている版と、moq.nostrnests.com の声のサーバーとつながるかを確かめる（docs/notes/audio-rooms.md）
export * as Moq from "@moq/lite";
export * as Publish from "@moq/publish";
export * as Watch from "@moq/watch";
