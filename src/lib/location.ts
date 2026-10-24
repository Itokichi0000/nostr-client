// いまの場所（ブラウザ・Mac アプリの位置情報）。iPhone 版は位置のネイティブの部品を入れていないので使えない。
// 押したときにだけ聞き、覚えておかない
type Geo = { getCurrentPosition: (ok: (p: { coords: { latitude: number; longitude: number } }) => void, ng: (e: { message?: string }) => void, o?: object) => void };

function geo(): Geo | undefined {
  return (globalThis.navigator as { geolocation?: Geo } | undefined)?.geolocation;
}

export const canLocate = () => !!geo();

export function currentPosition(): Promise<{ lat: number; lon: number }> {
  const g = geo();
  if (!g) return Promise.reject(new Error("この端末では、いまの場所を使えません。街を選んでください"));
  return new Promise((resolve, reject) =>
    g.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
      (e) => reject(new Error(e?.message ? `場所がわかりませんでした（${e.message}）` : "場所がわかりませんでした")),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60_000 },
    ),
  );
}
