// 画面で使うイベントの署名を確かめてから渡す（確かめ終わるまで・偽物なら null）。
// NDK のセッションの一覧（リレー一覧など）は、署名を確かめる前に入ることがあるので、編集の土台にする前に通す
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { verified } from "./sigQueue";

export function useVerified<T extends NDKEvent>(event: T | null | undefined, author?: string | null): T | null {
  const [checked, setChecked] = useState<{ id: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!event) return;
    let live = true;
    void verified(event).then((ok) => {
      if (live) setChecked({ id: event.id, ok: ok && (!author || event.pubkey === author) });
    });
    return () => {
      live = false;
    };
  }, [event, author]);
  return event && checked?.id === event.id && checked.ok ? event : null;
}
