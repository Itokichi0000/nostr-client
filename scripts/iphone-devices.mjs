// scripts/iphone.sh から使う：`xcrun devicectl list devices --json-output <ファイル>` の結果から、
// いま入れられる iPhone を「UDID<TAB>名前<TAB>つなぎ方」で 1 行に 1 台ずつ出す（つながっていない・ペアリングしていないものは出さない）
import fs from "node:fs";

const file = process.argv[2];
let devices = [];
try {
  devices = JSON.parse(fs.readFileSync(file, "utf8"))?.result?.devices ?? [];
} catch {
  devices = [];
}
const clean = (s) => String(s ?? "").replace(/[\t\n\r]/g, " ").trim();
for (const d of devices) {
  const hw = d.hardwareProperties ?? {};
  const conn = d.connectionProperties ?? {};
  if (hw.platform !== "iOS" || (hw.deviceType && hw.deviceType !== "iPhone")) continue;
  // Xcode 27 の devicectl はシミュレーターも並べる（reality が "virtual"）。選ぶと Mac のシミュレーターに入ってしまう
  if (hw.reality && hw.reality !== "physical") continue;
  // reality がない版でも、シミュレーターは「この Mac の中」（sameMachine）として並ぶ
  if (conn.transportType === "sameMachine") continue;
  if (conn.pairingState && conn.pairingState !== "paired") continue;
  // unavailable：前につないだことはあるが、いまはケーブルにも同じ Wi-Fi にもいない
  if (conn.tunnelState === "unavailable") continue;
  const udid = clean(hw.udid || d.identifier);
  if (!udid) continue;
  const how = conn.transportType === "wired" ? "ケーブル" : conn.transportType === "localNetwork" ? "Wi-Fi" : clean(conn.transportType) || "?";
  console.log(`${udid}\t${clean(d.deviceProperties?.name) || "iPhone"}\t${how}`);
}
