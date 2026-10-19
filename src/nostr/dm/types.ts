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
};
