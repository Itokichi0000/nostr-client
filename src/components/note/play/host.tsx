// 投稿の本文（NoteMain）と、表示の遊び（registry.ts）のつなぎ
import { useMemo, type ReactNode } from "react";
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { usePlayCheck } from "@/lib/play/flags";
import "./index";
import { notePlays, type NotePlay } from "./registry";

const NONE: NotePlay[] = [];

/** この投稿に当たる遊び（オンのものだけ。ほとんどの投稿は空） */
export function useNotePlays(event: NDKEvent): NotePlay[] {
  const playOn = usePlayCheck();
  return useMemo(() => {
    const all = notePlays();
    if (all.length === 0 || event.tags.length === 0) return NONE;
    const hit = all.filter((p) => playOn(p.flag) && p.match(event));
    return hit.length > 0 ? hit : NONE;
  }, [event, playOn]);
}

/** 本文を、当たった遊びで包む（外側から順に） */
export function NotePlayWrap({ plays, event, focus, children }: { plays: NotePlay[]; event: NDKEvent; focus?: boolean; children: ReactNode }) {
  let body = children;
  for (let i = plays.length - 1; i >= 0; i--) {
    const Wrap = plays[i].Wrap;
    if (Wrap)
      body = (
        <Wrap event={event} focus={focus}>
          {body}
        </Wrap>
      );
  }
  return <>{body}</>;
}

/** 本文の下の札 */
export function NotePlayBadges({ plays, event, focus }: { plays: NotePlay[]; event: NDKEvent; focus?: boolean }) {
  const withBadge = plays.filter((p) => p.Badge);
  if (withBadge.length === 0) return null;
  return (
    <>
      {withBadge.map((p) => {
        const Badge = p.Badge!;
        return <Badge key={p.id} event={event} focus={focus} />;
      })}
    </>
  );
}
