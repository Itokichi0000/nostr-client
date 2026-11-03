// 皆勤賞のバッジ（NIP-58 kind 30009）を、公式アカウントの名前で 1 回だけ作る（npm run taiso:setup）。
// 絵は TAISO_BADGE_IMAGE（https の URL）か、なければ ../assets/badges/radio-taiso.png を Blossom（BUD-02）に上げて使う。
// 署名は bunker://（TAISO_BUNKER）。公式アカウントの秘密鍵は使わない
import "./eventId.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import NDK, { NDKEvent } from "@nostr-dev-kit/ndk";

import { connectBunker, signChecked } from "./bunker.js";
import { toHexPubkey } from "./ntfy.js";
import { badgeCoord } from "./taiso.js";
import { VERIFY_ALL } from "./watcher.js";

const DATA_DIR = process.env.DATA_DIR ?? "./data";
const official = toHexPubkey(process.env.TAISO_OFFICIAL);
const BADGE_D = process.env.TAISO_BADGE_D || "noroshi-radio-taiso-10";
const NEED = Math.max(2, Number(process.env.TAISO_DAYS || 10));
const BLOSSOM = (process.env.TAISO_BLOSSOM || "https://blossom.primal.net").replace(/\/+$/, "");
const relays = (process.env.TAISO_RELAYS || process.env.DEFAULT_RELAYS || "wss://yabu.me,wss://r.kojira.io,wss://relay.damus.io,wss://nos.lol")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const IMAGE_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../assets/badges/radio-taiso.png");

function fail(m) {
  console.error(`[taiso:setup] ${m}`);
  process.exit(1);
}

if (!official) fail("TAISO_OFFICIAL に公式アカウントの npub1… を書いてください（server/.env）");
if (!process.env.TAISO_BUNKER) fail("TAISO_BUNKER に、公式アカウントの署名アプリの bunker://… を書いてください（nsec.app・Amber など）");
if (!/^https:\/\//.test(BLOSSOM)) fail("TAISO_BLOSSOM は https の URL にしてください");

/** Blossom に絵を上げる（kind 24242 の許可に署名して PUT /upload） */
async function upload(signer, ndk) {
  const body = fs.readFileSync(IMAGE_FILE);
  const hash = crypto.createHash("sha256").update(body).digest("hex");
  const auth = new NDKEvent(ndk, {
    kind: 24242,
    content: "皆勤賞のバッジの絵を上げる",
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ["t", "upload"],
      ["x", hash],
      ["expiration", String(Math.floor(Date.now() / 1000) + 600)],
    ],
  });
  await signChecked(auth, signer, official);
  const res = await fetch(`${BLOSSOM}/upload`, {
    method: "PUT",
    headers: { Authorization: `Nostr ${Buffer.from(JSON.stringify(auth.rawEvent())).toString("base64")}`, "Content-Type": "image/png" },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${BLOSSOM} が ${res.status} を返しました`);
  const json = await res.json();
  if (json.sha256 && json.sha256 !== hash) throw new Error("上げた絵のハッシュが合いません");
  if (typeof json.url !== "string" || !/^https:\/\//.test(json.url)) throw new Error("上げた絵の URL がもらえませんでした");
  return json.url;
}

async function main() {
  const ndk = new NDK({ explicitRelayUrls: relays, enableOutboxModel: false, ...VERIFY_ALL });
  await ndk.connect(5000).catch(() => {});
  const signer = await connectBunker(ndk, process.env.TAISO_BUNKER, DATA_DIR);
  const user = await signer.user();
  if (user.pubkey !== official) fail("bunker の鍵が TAISO_OFFICIAL と違います");
  const image = /^https:\/\//.test(process.env.TAISO_BADGE_IMAGE ?? "") ? process.env.TAISO_BADGE_IMAGE : await upload(signer, ndk);
  const def = new NDKEvent(ndk, {
    kind: 30009,
    content: "",
    tags: [
      ["d", BADGE_D],
      ["name", "ラジオたいそう皆勤賞"],
      ["description", `朝 5〜10 時（日本時間）に、${NEED} 日続けてのろしを上げた人に贈ります（Noroshi）`],
      ["image", image, "512x512"],
      ["thumb", image, "512x512"],
    ],
  });
  // 公式アカウントの鍵で署名されたかを確かめてから出す（bunker.js）
  await signChecked(def, signer, official);
  await def.publish();
  console.log(`[taiso:setup] 皆勤賞のバッジを作りました：${badgeCoord(official, BADGE_D)}`);
  console.log(`[taiso:setup] 絵：${image}`);
  console.log("[taiso:setup] つぎに npm run taiso で、毎朝の見張り番を動かします");
  process.exit(0);
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
