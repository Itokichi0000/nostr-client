// iPhone・Android の expo-image を Tor の関所に通す（metro.config.js が「expo-image」をここに向ける。ここからの import だけは本物へ）。
// expo-image はネイティブで画像を読むので、JavaScript の fetch の関所（guardCore.ts）を通らない。
// Tor をオンにしているのに Tor の道で読めないあいだ（つながる前・開き直す前）は、ネットワークの画像を渡さない（閉じたほうに倒す）。
// Tor を使っていないときは、何も変えずにそのまま渡す
import { forwardRef, type ComponentProps, type ComponentRef } from "react";
import * as Real from "expo-image";

import { torAllows, useTorGate } from "@/nostr/tor/useTorRoute";

// 自分で書いた Image が、export * の Image より先に使われる（ES の決まり）
// eslint-disable-next-line import/export
export * from "expo-image";

type Props = ComponentProps<typeof Real.Image>;

const uriOf = (v: unknown): string | null => {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && typeof (v as { uri?: unknown }).uri === "string") return (v as { uri: string }).uri;
  return null;
};

/** 関所を通らない画像を外す（数字＝同梱の画像・blurhash などはそのまま） */
function cleanSource<T>(src: T): T | null {
  if (Array.isArray(src)) {
    const kept = src.filter((s) => {
      const u = uriOf(s);
      return u === null || torAllows(u, "images");
    });
    return (kept.length ? kept : null) as T | null;
  }
  const u = uriOf(src);
  if (u !== null && !torAllows(u, "images")) return null;
  return src;
}

const placeholderBlocked = (p: unknown) => {
  const u = uriOf(p);
  // blurhash・thumbhash はネットワークを使わない
  return u !== null && !/^(blurhash|thumbhash):/.test(u) && !torAllows(u, "images");
};

const Guarded = forwardRef<ComponentRef<typeof Real.Image>, Props>(function TorImage(props, ref) {
  const gate = useTorGate();
  if (!gate.enabled) return <Real.Image ref={ref} {...props} />;
  const source = cleanSource(props.source);
  const placeholder = placeholderBlocked(props.placeholder) ? undefined : props.placeholder;
  return <Real.Image ref={ref} {...props} source={source} placeholder={placeholder} />;
});

const blockedError = () => new Error("Tor");

const urls = (x: unknown): string[] => (Array.isArray(x) ? x : [x]).map(uriOf).filter((u): u is string => u !== null);

// 本物の static（clearMemoryCache・configureCache など。class の static は列挙されないので名前で写す）
const statics: Record<string, unknown> = {};
for (const key of Object.getOwnPropertyNames(Real.Image)) {
  if (["length", "name", "prototype", "caller", "arguments", "displayName"].includes(key)) continue;
  const value = (Real.Image as unknown as Record<string, unknown>)[key];
  statics[key] = typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(Real.Image) : value;
}

// ネイティブで画像を読む static も、関所を通らないものは読まない
// eslint-disable-next-line import/export
export const Image = Object.assign(Guarded, statics, {
  prefetch: ((src: unknown, ...rest: unknown[]) => {
    if (urls(src).some((u) => !torAllows(u, "images"))) return Promise.resolve(false);
    return (Real.Image.prefetch as (...a: unknown[]) => Promise<boolean>).call(Real.Image, src, ...rest);
  }) as typeof Real.Image.prefetch,
  loadAsync: ((src: unknown, ...rest: unknown[]) => {
    if (urls(src).some((u) => !torAllows(u, "images"))) return Promise.reject(blockedError());
    return (Real.Image.loadAsync as (...a: unknown[]) => Promise<unknown>).call(Real.Image, src, ...rest);
  }) as typeof Real.Image.loadAsync,
}) as unknown as typeof Real.Image;
