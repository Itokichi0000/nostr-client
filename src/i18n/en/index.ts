// 英語の辞書。画面のまとまりごとにファイルを分けている（作業をいくつかに分けても、ぶつからないように）。
// 鍵は t() に渡す日本語の文そのもの。同じ鍵を 2 つのファイルに書いたときは、あとのファイルが勝つ（npm run check:i18n が知らせる）
import type { Dict } from "../index";

import common from "./common";
import settings from "./settings";
import lib from "./lib";
import note from "./note";
import dm from "./dm";
import home from "./home";
import profile from "./profile";
import screens from "./screens";
import play from "./play";
import doodle from "./doodle";
import playPost2 from "./playPost2";
import playPost1 from "./playPost1";
import playScene1 from "./playScene1";
import playDraw2 from "./playDraw2";
import playModes1 from "./playModes1";
import playCollect7 from "./playCollect7";
import playScene2 from "./playScene2";
import playModes2 from "./playModes2";
import playReact4 from "./playReact4";
import group9 from "./group9";
import playLive8 from "./playLive8";
import dmReceipts from "./dmReceipts";
import presence from "./presence";
import nip55 from "./nip55";
import collab from "./collab";
import audioRooms from "./audioRooms";
import forYou from "./forYou";
import kemuriData from "./kemuriData";
import kemuriView from "./kemuriView";
import kemuriCreate from "./kemuriCreate";
import kemuriHighlights from "./kemuriHighlights";
import tor from "./tor";
import watch from "./watch";
import beginner from "./beginner";

export const EN_PARTS: Record<string, Dict> = {
  common,
  settings,
  lib,
  note,
  dm,
  home,
  profile,
  screens,
  play,
  doodle,
  playPost2,
  playPost1,
  playScene1,
  playDraw2,
  playModes1,
  playCollect7,
  playScene2,
  playModes2,
  playReact4,
  group9,
  playLive8,
  dmReceipts,
  presence,
  nip55,
  collab,
  audioRooms,
  forYou,
  kemuriData,
  kemuriView,
  kemuriCreate,
  kemuriHighlights,
  tor,
  watch,
  beginner,
};

export const EN: Dict = Object.assign({}, ...Object.values(EN_PARTS)) as Dict;
