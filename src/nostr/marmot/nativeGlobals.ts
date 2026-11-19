// iPhone・Android（React Native＋Hermes）に足りないものを、Marmot（marmot-ts）を読み込む前に足す。
//   ・URL … React Native の URL は wss:// のホスト名を読めず、canParse もない。marmot-ts はグループのリレーの URL を
//     WHATWG の形にそろえてグループの状態に書く（White Noise と同じバイト列にならないと、グループが分かれてしまう）ので、
//     WHATWG どおりの URL（react-native-url-polyfill）に替える
//   ・structuredClone … グループの状態の写しに使う（@ungap/structured-clone）
//   ・Symbol.dispose / asyncDispose・FinalizationRegistry … ないときだけ、形だけ足す
// 足すのは Marmot を使いはじめたときだけ（使わない人のアプリの動きは変えない）。
// このファイルは Node のスクリプトからも読むので、"@/…" と react-native の import を使わない

type UrlLike = { new (url: string, base?: string): { hostname: string }; canParse?: (url: string, base?: string) => boolean };

type Deps = {
  /** WHATWG どおりの URL */
  URL: unknown;
  URLSearchParams: unknown;
  structuredClone: (value: unknown) => unknown;
};

/** いまの URL が、wss:// のホスト名を読めて canParse を持っているか */
function urlWorks(U: UrlLike | undefined): boolean {
  try {
    return (
      typeof U === "function" &&
      typeof U.canParse === "function" &&
      U.canParse("wss://relay.example.com/x") &&
      !U.canParse("あいう") && // i18n-ignore
      new U("wss://Relay.Example.com").hostname === "relay.example.com"
    );
  } catch {
    return false;
  }
}

type AbortCtl = { signal: AbortSig; abort(reason?: unknown): void };
type AbortSig = { aborted: boolean; reason?: unknown; addEventListener(type: "abort", fn: () => void, opts?: { once?: boolean }): void };

const abortError = (name: string, message: string) => Object.assign(new Error(message), { name });

/**
 * React Native の AbortController（abort-controller の写し）には、AbortSignal.timeout・any・throwIfAborted・reason がない。
 * marmot-ts は写真の受け渡し・招待の配達・グループの仕事の打ち切りにこれらを使うので、ないときだけ足す
 */
function installAbortExtras(g: Record<string, unknown>): string[] {
  if (typeof g.AbortController !== "function" || typeof g.AbortSignal !== "function") return [];
  const AC = g.AbortController as new () => AbortCtl;
  const AS = g.AbortSignal as unknown as Record<string, unknown> & { prototype: Record<string, unknown> };
  const added: string[] = [];
  const proto = AS.prototype;
  const acProto = (AC as unknown as { prototype: { abort(this: AbortCtl, reason?: unknown): void; __noroshiReason?: true } }).prototype;
  if (!("reason" in proto) && !acProto.__noroshiReason) {
    acProto.__noroshiReason = true;
    const original = acProto.abort;
    acProto.abort = function (this: AbortCtl, reason?: unknown) {
      if (!this.signal.aborted) {
        try {
          Object.defineProperty(this.signal, "reason", { value: reason ?? abortError("AbortError", "This operation was aborted"), configurable: true });
        } catch {}
      }
      return original.call(this);
    };
    added.push("AbortSignal.reason");
  }
  if (typeof proto.throwIfAborted !== "function") {
    proto.throwIfAborted = function (this: AbortSig) {
      if (this.aborted) throw this.reason ?? abortError("AbortError", "This operation was aborted");
    };
    added.push("AbortSignal.throwIfAborted");
  }
  if (typeof AS.abort !== "function") {
    AS.abort = (reason?: unknown) => {
      const c = new AC();
      c.abort(reason);
      return c.signal;
    };
    added.push("AbortSignal.abort");
  }
  if (typeof AS.timeout !== "function") {
    AS.timeout = (ms: number) => {
      const c = new AC();
      setTimeout(() => c.abort(abortError("TimeoutError", "The operation timed out")), ms);
      return c.signal;
    };
    added.push("AbortSignal.timeout");
  }
  if (typeof AS.any !== "function") {
    AS.any = (signals: Iterable<AbortSig>) => {
      const c = new AC();
      for (const s of signals) {
        if (s.aborted) {
          c.abort(s.reason);
          break;
        }
        s.addEventListener("abort", () => c.abort(s.reason), { once: true });
      }
      return c.signal;
    };
    added.push("AbortSignal.any");
  }
  return added;
}

/** 足りないものだけを足す。何を足したかを返す（確かめ用） */
export function installMarmotGlobals(g: Record<string, unknown>, deps: Deps): string[] {
  const added: string[] = [];
  if (!urlWorks(g.URL as UrlLike | undefined)) {
    g.URL = deps.URL;
    g.URLSearchParams = deps.URLSearchParams;
    added.push("URL");
  }
  if (typeof g.structuredClone !== "function") {
    g.structuredClone = deps.structuredClone;
    added.push("structuredClone");
  }
  const S = Symbol as unknown as Record<string, symbol>;
  for (const name of ["dispose", "asyncDispose"]) {
    if (typeof S[name] !== "symbol") {
      Object.defineProperty(Symbol, name, { value: Symbol.for(`Symbol.${name}`), configurable: true });
      added.push(`Symbol.${name}`);
    }
  }
  added.push(...installAbortExtras(g));
  if (typeof g.FinalizationRegistry !== "function") {
    // 片づけの知らせが来ないだけで、動きは変わらない
    g.FinalizationRegistry = class {
      register() {}
      unregister() {
        return false;
      }
    };
    added.push("FinalizationRegistry");
  }
  return added;
}
