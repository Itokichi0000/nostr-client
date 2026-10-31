import type { DmExtras } from "./extras";

export type DmProto = "nip17" | "nip04";

/** 暗号化した画像・ファイル（NIP-17 の kind 15）。中身は url の先に AES-GCM で暗号化して置いてある */
export type DmFile = {
  url: string;
  mime: string;
  /** 復号の鍵と nonce（16 進） */
  key: string;
  nonce: string;
  /** 暗号化したファイルの SHA-256（16 進） */
  hash?: string;
  size?: number;
  /** 幅x高さ */
  dim?: string;
};

/** 送っている途中の、この端末の中の写真・動画（送り直しと、送っているあいだの表示に使う。保存しない） */
export type DmLocalMedia = { uri: string; mime: string; width?: number; height?: number; size?: number; file?: Blob; base64?: string };

export type DmMessage = {
  /** NIP-17 は rumor の id、NIP-04 はイベントの id */
  id: string;
  /** 会話の鍵。1 対 1 は相手の公開鍵、グループは groupKey（"g-…"） */
  peer: string;
  sender: string;
  createdAt: number;
  content: string;
  proto: DmProto;
  /** グループの参加者（自分を除く、並べたもの）。1 対 1 では undefined */
  members?: string[];
  /** グループの名前（NIP-17 の subject タグ） */
  subject?: string;
  /** 返信先のメッセージ（rumor の id） */
  replyTo?: string;
  /** リアクション（kind 7）。吹き出しには出さず、対象の吹き出しの下にまとめて出す */
  react?: { target: string; emoji: string; url?: string };
  /** 暗号化した画像・ファイル（kind 15） */
  file?: DmFile;
  /** 本文のカスタム絵文字（NIP-30 の emoji タグ：shortcode → 画像の URL） */
  emojis?: Record<string, string>;
  /** 投票・アナウンス・送信取消・編集・アイコン・呼び名・退出（Noroshi だけのタグ。extras.ts） */
  x?: DmExtras;
  /** 送っている途中・送れなかった写真・動画の、この端末の中の元のファイル（保存しない） */
  local?: DmLocalMedia;
  /** 写真・動画を送っている途中の段階（暗号化・アップロード） */
  stage?: "encrypt" | "upload";
  /**
   * 自分が送っている途中（sending）・届かなかった（failed）メッセージ。届いたものと受け取ったものは undefined。
   * 途中・失敗のものは端末に保存しない（アプリを閉じたら消える）
   */
  status?: "sending" | "failed";
  /** 届かなかったわけ（吹き出しの下に出す） */
  error?: string;
  /** グループで、届かなかった人（送り直すときはこの人たちにだけ送る） */
  failedTo?: string[];
  /** 送り直すときに使う、中に入れるタグ（スタンプの emoji タグなど） */
  tags?: string[][];
  /** 届いた相手の DM 用リレー（相手に「どのリレーを見ればいいか」を伝えるため。端末には保存しない） */
  relays?: string[];
};

/** 端末に保存するときに、決まった列のほかにまとめて持つもの */
export type DmMeta = Pick<DmMessage, "members" | "subject" | "replyTo" | "react" | "file" | "emojis" | "x">;

export function metaOf(m: DmMessage): DmMeta | null {
  const meta: DmMeta = {};
  if (m.members) meta.members = m.members;
  if (m.subject) meta.subject = m.subject;
  if (m.replyTo) meta.replyTo = m.replyTo;
  if (m.react) meta.react = m.react;
  if (m.file) meta.file = m.file;
  if (m.emojis && Object.keys(m.emojis).length > 0) meta.emojis = m.emojis;
  if (m.x) meta.x = m.x;
  return Object.keys(meta).length > 0 ? meta : null;
}
