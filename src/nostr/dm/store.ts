// DM（フェーズ3）。NIP-17（kind 1059 ギフトラップ）を送受信し、古い NIP-04（kind 4）は受信・表示だけ。
// 復号は署名者（リモート署名なら Clave）に 1 件ずつ順番に依頼し、結果は端末内に保存して二度と依頼しない。
// ほかのファイルはここから import する。中身は state.ts（置き場・未読）・relayAuth.ts（認証の決まり）・inboxRelays.ts（DM 用リレーの調べ方）・
// receive.ts（受信）・send.ts（送信）に分けてある。分けたファイルどうしはここを import しない（直に import する）
export {
  createGroup,
  markRead,
  MAX_GROUP,
  membersOf,
  noteGroupIcon,
  peerUnread,
  readMark,
  renameGroup,
  unreadCount,
  useDmStore,
  useUnreadTotal,
  type DmGroup,
  type InboxInfo,
} from "./state";
export { allowRelayAuth } from "./relayAuth";
export { InboxLookupError, inboxRelayUrls, writeRelayUrls } from "./inboxRelays";
export {
  catchUpDms,
  dmCounters,
  dmQueueLength,
  forgetDms,
  loadOlderDms,
  rememberOwnInbox,
  rereadAllDms,
  resumeDms,
  retryDms,
  signerReadyForDms,
  startDmSync,
  stopDmSync,
} from "./receive";
export {
  discardDm,
  prepareDm,
  prepareScheduledDm,
  publishWrapToInbox,
  reactDm,
  resendDm,
  sendDm,
  sendDmMedia,
  sendFootprint,
  sendPreparedDm,
  sendPrivateStory,
  type DmExtra,
  type PreparedDm,
} from "./send";
