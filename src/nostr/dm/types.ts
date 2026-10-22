export type DmProto = "nip17" | "nip04";

export type DmMessage = {
  /** NIP-17 は rumor の id、NIP-04 はイベントの id */
  id: string;
  /** 会話の相手 */
  peer: string;
  sender: string;
  createdAt: number;
  content: string;
  proto: DmProto;
  /**
   * 自分が送っている途中（sending）・届かなかった（failed）メッセージ。届いたものと受け取ったものは undefined。
   * 途中・失敗のものは端末に保存しない（アプリを閉じたら消える）
   */
  status?: "sending" | "failed";
  /** 届かなかったわけ（吹き出しの下に出す） */
  error?: string;
  /** 送り直すときに使う、中に入れるタグ（スタンプの emoji タグなど） */
  tags?: string[][];
  /** 届いた相手の DM 用リレー（相手に「どのリレーを見ればいいか」を伝えるため。端末には保存しない） */
  relays?: string[];
};
