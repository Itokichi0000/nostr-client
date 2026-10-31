// Web 版のルビ：ブラウザの <ruby> と <rt> で描く（まわりの文の書体・色・大きさをそのまま受け継ぐ）
import { createContext, createElement, useMemo } from "react";

import { parseRuby } from "@/lib/ruby";
import type { Tone } from "../Txt";

/** iPhone 版と同じ形にそろえるためのもの（Web 版はまわりの文から大きさを受け継ぐので使わない） */
export const RubySize = createContext(15.5);

export function RubyText({ text }: { text: string; tone?: Tone }) {
  const parts = useMemo(() => parseRuby(text), [text]);
  return (
    <>
      {parts.map((p, i) =>
        typeof p === "string"
          ? p
          : createElement("ruby", { key: i }, p.base, createElement("rt", { style: { fontSize: "0.5em", lineHeight: 1 } }, p.ruby)),
      )}
    </>
  );
}
