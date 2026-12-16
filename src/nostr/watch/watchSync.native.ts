// Apple Watch とのやり取り（iPhone だけ。Android では何もしない）。全体は docs/watch-app.md
// - 通知の一覧（alerts.ts）が変わったら、少し待ってからウォッチに渡す（modules/noroshi-watch の setContext）
// - ウォッチからの返信・リアクションの頼みは、ネイティブの部品が預かる。アプリが前に出ているときだけ取り出して済ませる
//   （Face ID の鍵は裏で 10 分たつと閉じ、NIP-46 は裏で答えを待てないので、裏では署名しない）
// - 秘密鍵はウォッチに渡さない。渡すのは表示用の一覧だけ。署名はいつもの署名者（publishNote・reactTo）がする
// - Tor を使っているときは、アイコンの URL を渡さない（ウォッチは Tor を通らずに画像を取りに行くため）
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { requireOptionalNativeModule } from "expo";
import { AppState, Platform } from "react-native";

import { t } from "@/i18n";
import { displayName } from "@/lib/format";
import { kv } from "@/lib/kv";
import { publishNote, reactTo } from "../actions";
import { alertSilenced, currentAlertSilencer, useAlertsStore } from "../alerts";
import { peekNote } from "../eventCache";
import { loadEvent, peekLoaded } from "../eventLoader";
import { ndk } from "../ndk";
import { useTorStore } from "../tor";
import {
  answerableIds,
  buildPayload,
  DEFAULT_QUICK_REPLIES,
  parseRequest,
  payloadKey,
  rememberDone,
  resultOf,
  type AlertLike,
  type WatchPayload,
} from "./watchSpec";

type Sub = { remove: () => void };
type NativeWatch = {
  isAvailable: () => boolean;
  state: () => Record<string, unknown>;
  setContext: (json: string) => void;
  pendingRequests: () => string[];
  ackRequest: (id: string) => void;
  sendResult: (json: string) => void;
  addListener: (event: "onRequest" | "onStateChange", fn: () => void) => Sub;
};

let nativeCache: NativeWatch | null | undefined;

function nativeWatch(): NativeWatch | null {
  if (nativeCache !== undefined) return nativeCache;
  try {
    const mod = Platform.OS === "ios" ? requireOptionalNativeModule<NativeWatch>("NoroshiWatch") : null;
    nativeCache = mod && mod.isAvailable() ? mod : null;
  } catch {
    nativeCache = null;
  }
  return nativeCache;
}

/** 一覧を渡すまで待つ時間（通知がまとめて届いたときに何度も渡さない） */
const PUSH_DELAY_MS = 1500;
const doneKey = (owner: string) => `watch.done.${owner}`;
/** 署名できないまま預かっておく長さ */
const EXPIRE_SEC = 24 * 3600;

function loadDone(owner: string): string[] {
  try {
    const raw = kv.getItem(doneKey(owner));
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** ログイン中に Services が呼ぶ。止める関数を返す */
export function startWatchSync(owner: string): () => void {
  const mod = nativeWatch();
  if (!mod) return () => {};

  let last: WatchPayload | null = null;
  let lastKey = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let busy = false;
  let done = loadDone(owner);

  const canSign = () => !!ndk.signer && ndk.signer.pubkey === owner;

  const build = (): WatchPayload => {
    const { owner: alertsOwner, items, lastSeen } = useAlertsStore.getState();
    const profiles = useUserProfilesStore.getState().profiles;
    const silence = currentAlertSilencer();
    return buildPayload({
      items: alertsOwner === owner ? (Object.values(items) as AlertLike[]) : [],
      lastSeen,
      signedIn: alertsOwner === owner,
      canSign: canSign(),
      profile: (pk) => {
        const p = profiles.get(pk) as Record<string, unknown> | undefined;
        return { name: displayName(p, pk), picture: typeof p?.picture === "string" ? p.picture : undefined };
      },
      silenced: (a) => alertSilenced(a as Parameters<typeof alertSilenced>[0], silence),
      snippetOf: (id) => (peekNote(id) ?? peekLoaded(id))?.content,
      pictures: !useTorStore.getState().status.enabled,
      quick: DEFAULT_QUICK_REPLIES.map((q) => t(q)),
    });
  };

  const push = () => {
    timer = null;
    if (stopped) return;
    try {
      const payload = build();
      last = payload;
      const key = payloadKey(payload);
      if (key === lastKey) return;
      lastKey = key;
      mod.setContext(JSON.stringify(payload));
      // 署名者が戻ったあと（canSign が変わったとき）に、残っている頼みを済ませる
      if (payload.canSign) void drain();
    } catch (e) {
      console.warn("[watch] push failed", e);
    }
  };

  const schedule = () => {
    if (stopped || timer) return;
    timer = setTimeout(push, PUSH_DELAY_MS);
  };

  const reply = (id: string, status: "sent" | "failed", error?: string) => {
    try {
      mod.sendResult(JSON.stringify(resultOf(id, status, error)));
    } catch (e) {
      console.warn("[watch] sendResult failed", e);
    }
  };

  /** 結果を返して預かりから消す。覚えるのは送れたものだけ（失敗したものはウォッチが同じ id で送り直せる） */
  const finish = (id: string, status: "sent" | "failed", error?: string) => {
    reply(id, status, error);
    if (status === "sent") {
      done = rememberDone(done, id);
      kv.setItem(doneKey(owner), JSON.stringify(done));
    }
    mod.ackRequest(id);
  };

  /** 預かっている頼みを済ませる。アプリが前に出ているときだけ */
  const drain = async () => {
    if (stopped || busy || AppState.currentState !== "active") return;
    busy = true;
    try {
      const allowed = answerableIds(last ?? build());
      for (const raw of mod.pendingRequests()) {
        if (stopped) break;
        const id = idOf(raw);
        if (!id) continue;
        if (done.includes(id)) {
          // 前に済ませた頼み（結果が届かずにウォッチが送り直した）。もう一度は送らない
          reply(id, "sent");
          mod.ackRequest(id);
          continue;
        }
        const req = parseRequest(raw, allowed);
        if (!req) {
          finish(id, "failed", "invalid");
          continue;
        }
        if (!canSign()) {
          // 開いた直後は署名者がまだ戻っていないことがあるので、すぐには断らない。
          // 1 日たっても署名できないとき（読むだけのログインなど）だけ断る。それまでは一覧が変わるたびに試し直す
          if (Date.now() / 1000 - req.at > EXPIRE_SEC) finish(id, "failed", "read-only");
          continue;
        }
        try {
          const target = await loadEvent(req.target);
          if (!target) {
            finish(id, "failed", "not-found");
            continue;
          }
          if (req.action === "reply") await publishNote(req.text, target);
          else await reactTo(target, req.text);
          finish(id, "sent");
        } catch (e) {
          finish(id, "failed", e instanceof Error ? e.message : String(e));
        }
      }
    } finally {
      busy = false;
    }
  };

  const subs: (() => void)[] = [
    useAlertsStore.subscribe(schedule),
    useUserProfilesStore.subscribe(schedule),
    useTorStore.subscribe(schedule),
  ];
  const nativeSubs: Sub[] = [
    mod.addListener("onRequest", () => void drain()),
    mod.addListener("onStateChange", () => {
      lastKey = "";
      schedule();
    }),
  ];
  const appState = AppState.addEventListener("change", (state) => {
    if (state !== "active") return;
    // 署名者が変わったかもしれないので、一覧（canSign）も渡し直す
    schedule();
    void drain();
  });

  schedule();
  void drain();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    for (const off of subs) off();
    for (const s of nativeSubs) s.remove();
    appState.remove();
  };
}

function idOf(raw: string): string | null {
  try {
    const obj: unknown = JSON.parse(raw);
    const id = obj && typeof obj === "object" ? (obj as { id?: unknown }).id : undefined;
    return typeof id === "string" && /^[0-9A-Za-z-]{8,64}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}
