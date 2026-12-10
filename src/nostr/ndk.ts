// NDK より先に読み込む（NDK が作るキャッシュの重さを直す・id を差し替えた偽物を通さない）
import "./lruFix";
import "./eventIdFix";

import NDK, {
  NDKSubscription,
  NDKSubscriptionCacheUsage,
  normalizeRelayUrl,
  type NDKEvent,
  type NDKFilter,
  type NDKRelay,
  type NDKSubscriptionOptions,
} from "@nostr-dev-kit/ndk";

import { DEV_RELAY_URL, METADATA_RELAYS } from "@/config/relays";
import { usePrefs } from "@/lib/prefs";
import { isSafeRelayUrl } from "@/lib/relayUrl";
import { parseUrl } from "@/lib/urlParts";
import { createCacheAdapter, noteVerdict, type ForgetForged } from "./cache";
import { hideForged, unhideForged } from "./hidden";
import { isDeadRelay, isHeld, onRelayDeadChange, quarantineRelay } from "./relayUse";
import { hasGenuine, markForged, setOnGenuine, verified, verifyInSlices } from "./sigQueue";
import { onionAllowed } from "./tor/gate";
// 保存したログインを起動時に作り直せるよう、署名者の種類を先に登録する
import "./signers";

/** 偽の署名のイベントをこれだけ送ってきたリレーは、このセッションのあいだ切る */
const FORGED_LIMIT = 3;

const hostOf = (url: string) => parseUrl(url)?.hostname ?? "";

/**
 * 開発モードでつないでよいリレー：開発リレーと同じパソコンで動いているもの（ポートは問わない）。
 * 公開リレーには一切つながない。DM 用リレー（認証が要るもの）のまねなど、テスト用のリレーを横に立てられるように
 */
function isDevMachineRelay(url: string): boolean {
  const host = hostOf(url);
  return host !== "" && (host === hostOf(DEV_RELAY_URL) || host === "localhost" || host === "127.0.0.1");
}

/** 長く動かす確認（scripts/soak-outbox.mjs）だけ：公開の設定のまま、このパソコンのテスト用リレーにつなぐ */
const ALLOW_LOCAL_FOR_TEST = process.env.EXPO_PUBLIC_ALLOW_LOCAL_RELAYS === "1";

/**
 * 公開モードでつないでよいリレー：wss:// で、家の中・このパソコンを指さないもの（src/lib/relayUrl.ts）。
 * 人のリレー一覧やタグに ws://192.168.… を書かれても、そこにはつながない。自分で設定したリレーはそのままつなぐ
 */
function isAllowedPublicRelay(url: string): boolean {
  if (ALLOW_LOCAL_FOR_TEST && /^wss?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(url)) return notDeadOutbox(url);
  // .onion のリレーは Tor をオンにしているときだけ（つなぐのは Tor につながってから。tor/guard.ts）
  return isSafeRelayUrl(url, usePrefs.getState().relays, { onion: onionAllowed() }) && notDeadOutbox(url);
}

/**
 * 何度もつながらないリレー（relayUse.ts の isDeadRelay）は、しばらく一時的にはつながない（人の書き込みリレーとして選ばない）。
 * 自分で設定したリレー・用途があってつないでいるリレー（DM 用・送り先など）は、そのままつなぐ
 */
function notDeadOutbox(url: string): boolean {
  if (!isDeadRelay(url)) return true;
  const u = (() => {
    try {
      return normalizeRelayUrl(url);
    } catch {
      return url;
    }
  })();
  return isHeld(u) || usePrefs.getState().relays.some((r) => r === url || r === u);
}

/**
 * アプリ全体で 1 つだけの NDK。起動時の設定（リレーモード・リレー一覧）で作る。
 * リレーモードの切り替えは再起動後に反映する。
 */
function createNdk(): NDK {
  const { relayMode, relays } = usePrefs.getState();
  const dev = relayMode === "dev";

  const ndk = new NDK({
    // 開発モードではローカルのテストリレーだけに接続し、公開リレーには一切つながない。
    // NDK はこの配列をそのまま持ち、addExplicitRelay のたびに追記するので、設定の配列ではなく写しを渡す
    explicitRelayUrls: dev ? [DEV_RELAY_URL] : [...relays],
    // NIP-65（アウトボックス）: フォローしている人の書き込みリレーから読む
    enableOutboxModel: !dev,
    // 人のリレー一覧（kind 10002）を探すリレー（nostter の metadataRelays と同じ）
    outboxRelayUrls: dev ? [] : METADATA_RELAYS,
    autoConnectUserRelays: !dev,
    relayConnectionFilter: dev ? isDevMachineRelay : isAllowedPublicRelay,
    clientName: "noroshi",
    // 15 分より先の時刻のイベントは受け取らない（2100 年の時刻の通知 1 つで、既読の位置がずっと先に進み、
    // 新着の数がもう増えなくなるのを防ぐ。DM の封筒の時刻はいつも過去にずらすので影響しない）
    futureTimestampGrace: 900,
    // 署名の確かめを少しずつに分ける（たくさん届いても画面が固まらないように）。
    // 答えは端末のキャッシュにも渡す（NDK は確かめ終わる前に書きに来るので、書くのはこの答えが本物のときだけ。cache.ts）
    signatureVerificationFunction: (event: NDKEvent) => {
      const verdict = verifyInSlices(event);
      noteVerdict(event, verdict);
      return verdict;
    },
    // NDK は既定で、リレーを信用するほど確かめる割合を 1 割まで減らす。全部確かめる（後回しなので重くない）
    initialValidationRatio: 1,
    lowestValidationRatio: 1,
    // あとから足したリレー（DM 用・NIP-65 など）は、NDK の既定の計算だと割合が NaN になって一切確かめなくなる。いつも 1
    validationRatioFn: () => 1,
  });
  ndk.cacheAdapter = createCacheAdapter(ndk);
  // 偽の署名のイベント：覚えておいて使わず、一覧から隠し、端末のキャッシュからも消す。
  // 同じリレーから何度も来るなら、そのリレーはこのセッションのあいだ切る（1 回で切ると、たった 1 つのリレーしかないときに何も読めなくなる）。
  // 数えるのは違う偽物の数。NDK は届いた 1 つを、条件の合う購読ごと（ホーム・のろし・プロフィール…）に確かめて知らせるので、
  // 知らせの回数で数えると、偽物 1 つでリレーを切っていた
  const forgedFrom = new Map<string, Set<string>>();
  // 同じ id の本物の署名を確かめたことがあれば、偽物（署名だけ壊した写し）のために本物を隠さない。
  // 隠したあとで本物が届いたら戻す
  setOnGenuine(unhideForged);
  ndk.on("event:invalid-sig", (event: NDKEvent, relay?: NDKRelay) => {
    markForged(event.id, event.sig);
    if (!hasGenuine(event.id)) hideForged(event.id);
    // 端末のキャッシュからは、保存してある行がこの偽物（同じ id と署名）のときだけ消す。置き換え型は「kind:pubkey:d」の行、
    // kind 0 は profiles 表の行も（cache.ts）。前は id の行だけを消していて、置き換え型の偽物の行は残っていた
    (ndk.cacheAdapter as ForgetForged | undefined)?.forgetForged?.(event);
    if (!relay) return;
    const seen = forgedFrom.get(relay.url) ?? new Set<string>();
    seen.add(`${event.id}:${event.sig ?? ""}`);
    forgedFrom.set(relay.url, seen);
    if (seen.size >= FORGED_LIMIT) quarantineRelay(relay.url);
  });
  keepLiveTemporaryRelays(ndk);
  guardFilters(ndk);
  lightRelayListFetch(ndk);
  batchOutboxRefresh(ndk);
  skipDeadOutboxRelays(ndk);
  pruneFirstSeen(ndk);
  return ndk;
}

/**
 * NDK は購読を始めるときに「新しくつながったリレーで、この購読を足すべきか」の見張りを付け、relaySet を渡した購読でも、
 * 書き手のない条件なら「使うと決めたリレー」全部（DM 用リレー・NIP-29・nsite など）へ広げていた。
 * relaySet を渡した購読には付けない（用途のリレーが増えたときは relayUse.ts の subscribeRole が足す）。
 */
type PoolMonitorProto = { startPoolMonitor?: (this: NDKSubscription) => void };
{
  const proto = NDKSubscription.prototype as unknown as PoolMonitorProto;
  const original = proto.startPoolMonitor;
  if (typeof original === "function") {
    proto.startPoolMonitor = function (this: NDKSubscription) {
      if (this.relaySet && this.relaySet.relays.size > 0) return;
      original.call(this);
    };
  }
}

/** 続く購読が「見たイベント」を覚えておく時間・数（それより古いものは忘れる） */
const FIRST_SEEN_KEEP_MS = 15 * 60_000;
const FIRST_SEEN_MAX = 3000;
const FIRST_SEEN_SWEEP_MS = 2 * 60_000;

/**
 * NDK は購読ごとに、見たイベントの id を消さずに覚え続ける（eventFirstSeen）。ホーム・通知・DM・キーワード通知のように
 * ずっと続く購読では、開いているあいだ増え続けていた（使うほど重くなる原因の 1 つ）。
 * 2 分ごとに、続く購読の古いものを忘れる。同じイベントがまた届いても、一覧・通知・DM はそれぞれ id で 1 回だけにしている。
 * ids で聞く購読は、NDK が覚えた数で「全部そろったか」を見るので触らない
 */
function pruneFirstSeen(ndk: NDK) {
  setInterval(() => {
    // タイマーの中で投げると、iPhone ではアプリごと落ちる（NDK の中の形が変わっていても止めない）
    try {
      const cutoff = Date.now() - FIRST_SEEN_KEEP_MS;
      for (const sub of ndk.subManager.subscriptions.values()) {
        if (sub.opts?.closeOnEose || sub.filters.some((f) => f.ids)) continue;
        const seen = sub.eventFirstSeen;
        if (!(seen instanceof Map) || seen.size <= FIRST_SEEN_MAX) continue;
        for (const [id, at] of seen) if (at < cutoff) seen.delete(id);
      }
    } catch {
      // 忘れられなくても、次の回にまた試す
    }
  }, FIRST_SEEN_SWEEP_MS);
}

type OutboxEntry = { writeRelays?: Set<string> };
/**
 * NDK の outboxTracker.data（typescript-lru-cache の LRUCache）。entries() が返すのは { key, value }（[key, value] ではない）。
 * [pk, item] で分けると「is not iterable」で投げ、リレーが切れた知らせ（onDisconnect）の中なので、
 * iPhone ではアプリごと落ちていた（10-75 で足したときの誤り。2026-11-01 に見つけた）
 */
type OutboxEntryPair = { key: string; value: OutboxEntry } | [string, OutboxEntry];
type OutboxData = { entries?: () => Iterable<OutboxEntryPair>; get?: (k: string) => OutboxEntry | undefined };
const pairOf = (e: OutboxEntryPair): [string, OutboxEntry] => (Array.isArray(e) ? e : [e.key, e.value]);

/**
 * つながらないリレー（relayUse.ts）を、人の書き込みリレーの候補からしばらく外し、その人の投稿をほかの書き込みリレーから読む。
 * NDK は人ごとに 2 つ選ぶとき、つながるかを見ないので、1 つ目がなくなったリレーの人はもう 1 つにしか聞かず、
 * 両方なくなっていると投稿がまったく届かなかった。戻ったら（つながった・時間がたった）候補に戻す
 */
function skipDeadOutboxRelays(ndk: NDK) {
  const tracker = (ndk as unknown as { outboxTracker?: OutboxTracker & { data?: OutboxData; emit?: (e: string, k: string) => void } }).outboxTracker;
  const data = tracker?.data;
  if (!tracker || typeof data?.entries !== "function" || typeof data.get !== "function" || typeof tracker.emit !== "function") return;
  /** 外したリレー → その人たち（戻すため） */
  const removed = new Map<string, Set<string>>();
  onRelayDeadChange((url, dead) => {
    // リレーの接続の知らせの中から呼ばれる。ここで投げると iPhone ではアプリごと落ちるので、外に出さない
    try {
      onDeadChange(url, dead);
    } catch (e) {
      console.warn("[noroshi] つながらないリレーの付け替えに失敗", e);
    }
  });
  function onDeadChange(url: string, dead: boolean) {
    if (!dead) {
      const people = removed.get(url);
      removed.delete(url);
      for (const pk of people ?? []) data!.get!(pk)?.writeRelays?.add(url);
      return;
    }
    const people = new Set<string>();
    for (const entry of data!.entries!()) {
      const [pk, item] = pairOf(entry);
      if (item?.writeRelays?.delete(url)) people.add(pk);
    }
    if (people.size === 0) return;
    removed.set(url, people);
    // 送り先を計算し直してもらう（batchOutboxRefresh がまとめる）。すでに使っているほかのリレーにその人が入っていなければ、そこにも足す
    for (const pk of people) tracker!.emit!("user:relay-list-updated", pk);
    setTimeout(() => {
      try {
        coverAuthors(ndk, people, data!);
      } catch (e) {
        console.warn("[noroshi] 書き込みリレーの付け足しに失敗", e);
      }
    }, OUTBOX_REFRESH_MS + 500);
  }
}

/**
 * people の投稿を、つながるほかの書き込みリレーからも聞く。NDK の計算し直し（refreshRelayConnections）は、
 * まだ使っていないリレーしか足さないので、ほかの人のためにもう使っているリレーには、この人が入らないままだった
 */
function coverAuthors(ndk: NDK, people: Set<string>, data: OutboxData) {
  for (const sub of ndk.subManager.subscriptions.values()) {
    if (sub.opts?.closeOnEose || (sub.relaySet && sub.relaySet.relays.size > 0)) continue;
    const relayFilters = sub.relayFilters;
    if (!relayFilters) continue;
    const authors = new Set(sub.filters.flatMap((f) => f.authors ?? []).filter((a) => people.has(a)));
    if (authors.size === 0) continue;
    const covered = new Set<string>();
    for (const [url, filters] of relayFilters) {
      if (isDeadRelay(url)) continue;
      for (const f of filters) for (const a of f.authors ?? []) if (authors.has(a)) covered.add(a);
    }
    const byRelay = new Map<string, string[]>();
    for (const a of authors) {
      if (covered.has(a)) continue;
      const pick = [...(data.get!(a)?.writeRelays ?? [])].find((u) => !isDeadRelay(u) && ndk.pool.relays.get(u)?.connected);
      if (pick) byRelay.set(pick, [...(byRelay.get(pick) ?? []), a]);
    }
    for (const [url, list] of byRelay) {
      const relay = ndk.pool.relays.get(url);
      if (!relay) continue;
      const filters: NDKFilter[] = sub.filters.filter((f) => f.authors).map((f) => ({ ...f, authors: f.authors!.filter((a) => list.includes(a)) }));
      const prev = relayFilters.get(url) ?? [];
      relayFilters.set(url, [...prev, ...filters]);
      relay.subscribe(sub, filters);
    }
  }
}

const isHexId = (v: unknown) => typeof v === "string" && /^[0-9a-f]{64}$/i.test(v);
/** どのイベントにも当たらない条件（リレーはすぐ EOSE を返す） */
const NO_MATCH: NDKFilter = { ids: ["0".repeat(64)], limit: 1 };

/**
 * 購読の条件から、NDK が受け付けない値を落とす（ids・authors・#e・#p の 64 桁の 16 進数でないもの、0〜65535 でない kind、文字でないタグの値）。
 * 値があったのに全部落ちた条件は、何にも当たらない条件にする（NDK の "fix" のように条件ごと消すと、何でも読む条件になる）
 */
export function cleanFilters(filters: NDKFilter[]): NDKFilter[] {
  const out: NDKFilter[] = [];
  for (const f of filters) {
    const next: Record<string, unknown> = { ...f };
    let empty = false;
    for (const [key, value] of Object.entries(f)) {
      if (!Array.isArray(value)) continue;
      let kept: unknown[];
      const list = value as unknown[];
      if (key === "ids" || key === "authors" || key === "#e" || key === "#p") kept = list.filter(isHexId);
      else if (key === "kinds") kept = list.filter((k) => typeof k === "number" && Number.isInteger(k) && k >= 0 && k <= 65535);
      else if (key.startsWith("#") && key.length === 2) kept = list.filter((v) => typeof v === "string");
      else continue;
      if (value.length > 0 && kept.length === 0) empty = true;
      next[key] = kept;
    }
    if (!empty) out.push(next as NDKFilter);
  }
  return out.length > 0 ? out : [NO_MATCH];
}

/**
 * NDK は購読の条件に受け付けない値があると、購読を作るところで投げる（filterValidationMode "validate"）。
 * 他人が書いたタグ（返信の root の e タグ・リポストの e タグ・p タグなど）がそのまま条件に入ると、描いている途中・effect の中で
 * 投げてアプリ全体がエラーの画面になり、タイマーの中ではまとめて読んでいたプロフィールなどが、そのあいだずっと読めなくなっていた
 * （2026-11-03 の点検）。投げたときだけ、受け付けない値を落として作り直す（ふだんは何もしない）
 */
function guardFilters(ndk: NDK) {
  const original = ndk.subscribe.bind(ndk);
  ndk.subscribe = ((filters: NDKFilter | NDKFilter[], ...rest: unknown[]) => {
    try {
      return original(filters, ...(rest as [never]));
    } catch (e) {
      if (!String((e as Error)?.message ?? e).startsWith("Invalid filter")) throw e;
      return original(cleanFilters(Array.isArray(filters) ? filters : [filters]), ...(rest as [never]));
    }
  }) as typeof ndk.subscribe;
}

/** NDK がフォローの人のリレー一覧を探すときの購読の名前（getRelayListForUsers） */
const RELAY_LIST_SUB_ID = "ndk-relay-list-fetch";

/**
 * NDK がフォローの人・見かけた人のリレー一覧を探す購読（{ kinds: [3, 10002], authors }）を軽くする（2026-11-03、iPhone で固まる）。
 * - kind 3（フォロー一覧）は取らない。kind 10002 のない人のための古い形の代わりにしか使わないのに、1 つ 20〜50KB あり、
 *   フォロー 300 人で数 MB を受け取って、iPhone（Hermes）では id の計算と署名の確かめだけで 1 つ 30ms ほど、合わせて 10 秒近く
 *   JS のスレッドが埋まっていた（起動のたび・30 分ごと・知らない人のプロフィールを読むたび）
 * - NDK には署名を確かめさせない（NDK は確かめ終わる前に一覧を使う。asyncSigVerification）。代わりにここで、一覧（kind 10002）を
 *   署名の確かめの列（verified）で確かめてから NDK に渡す（2026-11-27）。前は確かめずに渡していて、悪いリレーが
 *   フォローの人の偽の一覧を返すと、その人の投稿を読みに行く先を、そのリレーの選んだリレーに変えられた（読ませない・
 *   こちらの IP と、だれを読んでいるかを知られる）。EOSE は、届いた一覧の確かめが終わるまで NDK に渡さない。
 *   遅れて確かめ終えたものは fillLateRelayLists で入れる。端末のキャッシュには入れない
 * - 端末のキャッシュの「いちばん新しい一覧の時刻より後だけ」をリレーに聞く（addSinceFromCache）のをやめる。
 *   1 人でも新しい一覧を持っていると、キャッシュにない人の一覧はリレーに聞かれず、その人の書き込みリレーがわからなかった。
 *   キャッシュとリレーの両方から読む（NDK はいちばん新しいものを使う）
 */
function lightRelayListFetch(ndk: NDK) {
  const original = ndk.subscribe.bind(ndk);
  ndk.subscribe = ((filters: NDKFilter | NDKFilter[], opts?: NDKSubscriptionOptions, ...rest: unknown[]) => {
    if (opts?.subId !== RELAY_LIST_SUB_ID) return original(filters, opts, ...(rest as [never]));
    const list = (Array.isArray(filters) ? filters : [filters]).map((f) =>
      f.kinds?.includes(10002) ? { ...f, kinds: f.kinds.filter((k) => k !== 3) } : f,
    );
    const light: NDKSubscriptionOptions = {
      ...opts,
      addSinceFromCache: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      skipVerification: true,
      dontSaveToCache: true,
    };
    const handlers = rest[0] as { onEvent?: (e: NDKEvent) => void; onEose?: (s: NDKSubscription) => void } | undefined;
    if (!handlers || typeof handlers !== "object" || typeof handlers.onEose !== "function") return original(list, light, ...(rest as [never]));
    // NDK は 1 秒（つないでいる途中なら 4 秒）で返事を待つのをやめ、それまでに届いた一覧も捨てる（EOSE のときにしか使わない）。
    // 公開リレー・携帯の回線では間に合わないことが多く、そのまま 30 分、その人たちの書き込みリレーがわからなかった。
    // 遅れて届いた一覧は、まだ書き込みリレーがわからない人にだけ、ここで入れる
    const newest = new Map<string, NDKEvent>();
    /** 確かめている途中の一覧 */
    const checking = new Set<Promise<void>>();
    /** NDK に EOSE を渡したあと（そこから後に確かめ終えた一覧は、fillLateRelayLists で入れる） */
    let ended = false;
    let lateTimer: ReturnType<typeof setTimeout> | null = null;
    const fillLate = () => {
      try {
        fillLateRelayLists(ndk, newest);
      } catch (err) {
        console.warn("[noroshi] 遅れて届いたリレー一覧を入れられませんでした", err);
      }
    };
    const wrapped = {
      ...handlers,
      onEvent: (e: NDKEvent) => {
        if (e.kind !== 10002) return handlers.onEvent?.(e);
        const job = verified(e)
          .catch(() => false)
          .then((ok) => {
            checking.delete(job);
            if (!ok) return;
            const prev = newest.get(e.pubkey);
            if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
            newest.set(e.pubkey, e);
            if (!ended) return handlers.onEvent?.(e);
            // EOSE のあとに確かめ終えたもの：まとめて入れる
            lateTimer ??= setTimeout(() => {
              lateTimer = null;
              fillLate();
            }, 300);
          });
        checking.add(job);
      },
      onEose: (sub: NDKSubscription) => {
        // 届いた一覧の確かめが終わってから、NDK に EOSE を渡す（NDK は EOSE までに受け取った一覧だけを使う）
        void Promise.all([...checking]).then(() => {
          ended = true;
          handlers.onEose?.(sub);
          fillLate();
        });
      },
    };
    return original(list, light, wrapped as never, ...(rest.slice(1) as [never]));
  }) as typeof ndk.subscribe;
}

type TrackedItem = { readRelays?: Set<string>; writeRelays?: Set<string> };
/** 書き込みリレーも読み込みリレーもわかっていない人に、届いた一覧を入れて、購読の送り先を計算し直してもらう */
function fillLateRelayLists(ndk: NDK, lists: Map<string, NDKEvent>) {
  const tracker = (ndk as unknown as { outboxTracker?: { data?: { get?: (k: string) => TrackedItem | undefined }; emit?: (e: string, k: string, item: unknown) => void } })
    .outboxTracker;
  const data = tracker?.data;
  if (!tracker || typeof data?.get !== "function" || typeof tracker.emit !== "function") return;
  const allowed = (u: string) => !ndk.relayConnectionFilter || ndk.relayConnectionFilter(u);
  const norm = (urls: string[]) => {
    const out = new Set<string>();
    for (const u of urls) {
      try {
        const n = normalizeRelayUrl(u);
        if (allowed(n)) out.add(n);
      } catch {
        // 読めない URL は使わない
      }
    }
    return out;
  };
  for (const [pk, event] of lists) {
    const item = data.get(pk);
    if (!item || (item.writeRelays?.size ?? 0) > 0 || (item.readRelays?.size ?? 0) > 0) continue;
    const read: string[] = [];
    const write: string[] = [];
    for (const t of event.tags) {
      if (t[0] !== "r" || typeof t[1] !== "string") continue;
      if (t[2] !== "write") read.push(t[1]);
      if (t[2] !== "read") write.push(t[1]);
    }
    item.readRelays = norm(read.slice(0, 20));
    item.writeRelays = norm(write.slice(0, 20));
    if (item.writeRelays.size > 0 || item.readRelays.size > 0) tracker.emit("user:relay-list-updated", pk, item);
  }
}

/** フォローの人のリレー一覧を覚えておく時間（NDK の既定は 2 分で、そのたびに全員分を取り直していた） */
const OUTBOX_TTL_MS = 30 * 60_000;
/** リレー一覧が届いてから、購読の送り先を計算し直すまでの間（続けて届く分を 1 回にまとめる） */
const OUTBOX_REFRESH_MS = 1500;

type OutboxTracker = {
  data?: { entryExpirationTimeInMS?: number };
  on: (event: "user:relay-list-updated", fn: (pubkey: string) => void) => void;
  removeAllListeners: (event: "user:relay-list-updated") => void;
};

/**
 * NDK は、フォローの人のリレー一覧（kind 10002）が 1 つ届くたびに、その人を含む購読すべての送り先を計算し直す。
 * フォロー 500 人なら一覧が 500 届き、ホームの購読（500 人分）の計算を 500 回くり返して、画面が 5〜9 秒止まっていた。
 * しかも一覧の記録は 2 分で消えるので、そのあとまた全員分を取り直して同じことが起きていた（開いてすぐ・ときどき重い原因）。
 * 届いた一覧をまとめて、購読ごとに 1 回だけ計算し直す。一覧は 30 分覚えておく
 */
function batchOutboxRefresh(ndk: NDK) {
  const tracker = (ndk as unknown as { outboxTracker?: OutboxTracker }).outboxTracker;
  if (!tracker || typeof tracker.removeAllListeners !== "function") return;
  if (tracker.data && typeof tracker.data.entryExpirationTimeInMS === "number") tracker.data.entryExpirationTimeInMS = OUTBOX_TTL_MS;
  tracker.removeAllListeners("user:relay-list-updated");
  const updated = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  tracker.on("user:relay-list-updated", (pubkey) => {
    updated.add(pubkey);
    timer ??= setTimeout(() => {
      timer = null;
      const keys = new Set(updated);
      updated.clear();
      for (const sub of ndk.subManager.subscriptions.values()) {
        if (sub.filters.some((f) => f.authors?.some((a) => keys.has(a)))) sub.refreshRelayConnections?.();
      }
    }, OUTBOX_REFRESH_MS);
  });
}

type TemporaryPool = {
  useTemporaryRelay: (relay: NDKRelay, removeIfUnusedAfter?: number, filters?: unknown) => void;
  temporaryRelayTimers?: Map<string, ReturnType<typeof setTimeout>>;
  removeRelay: (url: string) => boolean;
};

/**
 * NDK はアウトボックス（フォローの人の書き込みリレー）でつないだリレーを「一時的なもの」として、30 秒たつと
 * 使っている購読があっても外す。ホームのタイムラインのように開いたままの購読は、そのリレーからの新着が止まり、
 * ほかの読み込みのたびにまたつないでは 30 秒で外す、をくり返していた（公開リレーで、つなぎ直しと REQ が増え続ける）。
 * 開いたままの購読（closeOnEose でないもの）が使っているあいだは外さず、使わなくなってから外す。
 * あわせて、NDK が外したあとも残していた予約の記録を消す（残ると、つなぎ直しても「一時的なもの」扱いのままになる）
 */
function keepLiveTemporaryRelays(ndk: NDK) {
  const pool = ndk.pool as unknown as TemporaryPool;
  const timers = pool.temporaryRelayTimers;
  if (!timers || typeof pool.useTemporaryRelay !== "function") return;
  const usedByLiveSub = (url: string) => liveSubUses(url);
  const original = pool.useTemporaryRelay.bind(pool);
  pool.useTemporaryRelay = (relay, removeIfUnusedAfter = 30_000, filters) => {
    original(relay, removeIfUnusedAfter, filters);
    const url = relay.url;
    const first = timers.get(url);
    if (first === undefined) return;
    clearTimeout(first);
    const check = () => {
      // 予約を取り消された（relayUse がアプリの持ち物にした）・ほかの予約に変わった
      if (timers.get(url) !== timer) return;
      if (usedByLiveSub(url)) {
        timer = setTimeout(check, removeIfUnusedAfter);
        timers.set(url, timer);
        return;
      }
      timers.delete(url);
      if (ndk.explicitRelayUrls?.includes(url)) return;
      pool.removeRelay(url);
    };
    let timer = setTimeout(check, removeIfUnusedAfter);
    timers.set(url, timer);
  };
}

/** 開いたままの購読（closeOnEose でないもの）が、このリレーを使っているか（一時的なリレーでも、切れたらつなぎ直す対象） */
export function liveSubUses(url: string): boolean {
  for (const sub of ndk.subManager.subscriptions.values()) {
    if (!sub.opts?.closeOnEose && sub.relayFilters?.has(url)) return true;
  }
  return false;
}

export const ndk = createNdk();
