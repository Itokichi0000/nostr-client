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
