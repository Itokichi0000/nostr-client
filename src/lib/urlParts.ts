// URL の部分（プロトコル・ホスト名・ポート・パス）を、Web 版と iPhone・Android 版で同じように読む。
//
// iPhone・Android の URL は React Native の作り（Libraries/Blob/URL.js）で、ブラウザの URL と違う：
// ・host / hostname は http(s) しか読めない（wss://relay.damus.io は空になる）
// ・正しくない URL でも例外を出さない（new URL("あいう") が通る）
// ・base を付けた相対 URL の解決が違う（new URL("/a.png", "https://x.com/b/c") が https://x.com/b/c/a.png になる）
// 公開のリレーかどうかの判断（relayUrl.ts）が iPhone でだけ全部「家の中」になり、ほかの人のリレー・DM 用リレーに
// つながっていなかった（2026-10-29 に見つけた）。だから src では new URL を使わず、ここで読む（npm run check:native が確かめる）

export type UrlParts = {
  /** 小文字。「https:」「wss:」のようにコロンまで */
  protocol: string;
  username: string;
  password: string;
  /** 小文字。IPv6 は [::1] のように角かっこごと */
  hostname: string;
  /** 書いてあるときだけ（既定のポートでも消さない） */
  port: string;
  /** いつも「/」から始まる */
  pathname: string;
  /** 「?」から（なければ空） */
  search: string;
  /** 「#」から（なければ空） */
  hash: string;
};

// scheme://[userinfo@]host[:port][/path][?query][#hash]。空白・バックスラッシュのある URL は読まない
// （ブラウザはバックスラッシュを「/」として読むので、ホスト名の読み違いを狙われないように）
const URL_RE = /^([a-z][a-z0-9+.-]*):\/\/(?:([^@/?#]*)@)?(\[[0-9a-f:.]+\]|[^:/?#@[\]]+)(?::(\d{1,5}))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i;

/** URL を部分に分ける。scheme:// の形でないもの・空白やバックスラッシュのあるものは null */
export function parseUrl(input: unknown): UrlParts | null {
  if (typeof input !== "string") return null;
  const s = input.trim();
  if (!s || s.length > 4096 || /[\s\\]/.test(s)) return null;
  const m = s.match(URL_RE);
  if (!m) return null;
  const [, scheme, userinfo, host, port = "", path = "", search = "", hash = ""] = m;
  if (port && Number(port) > 65535) return null;
  const colon = userinfo ? userinfo.indexOf(":") : -1;
  return {
    protocol: `${scheme.toLowerCase()}:`,
    username: userinfo ? (colon >= 0 ? userinfo.slice(0, colon) : userinfo) : "",
    password: userinfo && colon >= 0 ? userinfo.slice(colon + 1) : "",
    hostname: host.toLowerCase(),
    port,
    pathname: path || "/",
    search: search === "?" ? "" : search,
    hash: hash === "#" ? "" : hash,
  };
}

/** ホスト名（www. を取る。読めなければ空）。リンクの札などに出す */
export function hostLabel(url: string): string {
  return parseUrl(url)?.hostname.replace(/^www\./, "") ?? "";
}

/** パスの「.」「..」をたたむ（RFC 3986 の remove_dot_segments） */
function removeDots(path: string): string {
  const out: string[] = [];
  const parts = path.split("/");
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    const last = i === parts.length - 1;
    if (seg === ".") {
      if (last) out.push("");
    } else if (seg === "..") {
      if (out.length > 1) out.pop();
      if (last) out.push("");
    } else {
      out.push(seg);
    }
  }
  const joined = out.join("/");
  return joined.startsWith("/") ? joined : `/${joined}`;
}

/**
 * base を土台にした相対 URL を、絶対の URL にする（ブラウザの new URL(ref, base) と同じ考え方）。
 * 読めないときは null。OGP の画像・nsite のファイルなど、他人が書いた相対の URL に使う
 */
export function resolveUrl(ref: string, base: string): string | null {
  const r = ref.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(r)) return parseUrl(r) ? r : null;
  const b = parseUrl(base);
  if (!b || /[\s\\]/.test(r)) return null;
  const origin = `${b.protocol}//${b.hostname}${b.port ? `:${b.port}` : ""}`;
  if (r.startsWith("//")) return parseUrl(`${b.protocol}${r}`) ? `${b.protocol}${r}` : null;
  if (r === "") return `${origin}${b.pathname}${b.search}`;
  if (r.startsWith("#")) return `${origin}${b.pathname}${b.search}${r}`;
  if (r.startsWith("?")) return `${origin}${b.pathname}${r}`;
  const cut = r.search(/[?#]/);
  const path = cut >= 0 ? r.slice(0, cut) : r;
  const rest = cut >= 0 ? r.slice(cut) : "";
  const merged = path.startsWith("/") ? path : `${b.pathname.replace(/[^/]*$/, "")}${path}`;
  return `${origin}${removeDots(merged)}${rest}`;
}

/**
 * 末尾の「/」を取る。正規表現の /\/+$/ は、途中に「/」の長く続く文字列で時間が 2 乗で増える
 * （ほかの人のリレー一覧に「/」を 2 万個並べた URL を書かれると、読むたびに 0.6 秒止まった）ので、後ろから数える
 */
export function stripTrailingSlashes(s: string): string {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 47) end--;
  return end === s.length ? s : s.slice(0, end);
}

/**
 * 他人が書いた文字列を URL に入れるときの encodeURIComponent。壊れた文字（相手のいないサロゲート）が入っていると
 * encodeURIComponent は投げるので、そのときは null を返す（描いている途中で投げると、その画面ごと落ちる）
 */
export function safeEncode(text: string): string | null {
  try {
    return encodeURIComponent(text);
  } catch {
    return null;
  }
}
