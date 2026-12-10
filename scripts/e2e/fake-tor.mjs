#!/usr/bin/env node
// 自動の確認（npm run e2e:desktop）だけで使う、tor のまね。本物の tor と同じように -f torrc を読み、
// SocksPort で SOCKS5 を受け、「Bootstrapped N%」を出す。頼まれた行き先（名前のまま届いたか）を FAKE_TOR_LOG に書く。
// 本物の Tor のネットワークにはつながない（行き先へそのままつなぐ）。Mac アプリが使うのは desktop/fetch-tor.mjs が置いた本物の tor
//
//   FAKE_TOR_LOG=ファイル       頼まれた行き先を 1 行ずつ JSON で書く
//   FAKE_TOR_DELAY_MS=3000      つながる（Bootstrapped 100%）までの時間
//   FAKE_TOR_ONION=名前=番地:番号  この .onion を、このパソコンの番地へつなぐ
import fs from "node:fs";
import net from "node:net";

const args = process.argv.slice(2);
const torrc = args[args.indexOf("-f") + 1];
const conf = fs.readFileSync(torrc, "utf8");
const port = Number(/^SocksPort 127\.0\.0\.1:(\d+)/m.exec(conf)?.[1]);
const owner = Number(/^__OwningControllerProcess (\d+)/m.exec(conf)?.[1]);
const logFile = process.env.FAKE_TOR_LOG;
const delay = Number(process.env.FAKE_TOR_DELAY_MS ?? 1500);
const onion = (process.env.FAKE_TOR_ONION ?? "").split("=");

const note = (entry) => logFile && fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
const say = (line) => process.stdout.write(`Dec 10 00:00:00.000 [notice] ${line}\n`);

// 持ち主（Mac アプリ）がいなくなったら止まる（本物の __OwningControllerProcess と同じ）
if (owner) {
  setInterval(() => {
    try {
      process.kill(owner, 0);
    } catch {
      process.exit(0);
    }
  }, 1000);
}

const server = net.createServer((sock) => {
  let stage = 0;
  let buf = Buffer.alloc(0);
  sock.on("error", () => {});
  sock.on("data", (chunk) => {
    if (stage === 2) return;
    buf = Buffer.concat([buf, chunk]);
    if (stage === 0) {
      if (buf.length < 2 || buf.length < 2 + buf[1]) return;
      buf = buf.subarray(2 + buf[1]);
      stage = 1;
      sock.write(Buffer.from([5, 0]));
    }
    if (stage === 1) {
      if (buf.length < 5) return;
      const atyp = buf[3];
      let host;
      let off;
      if (atyp === 3) {
        if (buf.length < 5 + buf[4] + 2) return;
        host = buf.subarray(5, 5 + buf[4]).toString();
        off = 5 + buf[4];
      } else if (atyp === 1) {
        if (buf.length < 10) return;
        host = [...buf.subarray(4, 8)].join(".");
        off = 8;
      } else {
        sock.destroy();
        return;
      }
      const dport = buf.readUInt16BE(off);
      const rest = buf.subarray(off + 2);
      stage = 2;
      note({ atyp, host, port: dport });
      let [toHost, toPort] = [host, dport];
      if (onion[0] && host === onion[0]) [toHost, toPort] = [onion[1].split(":")[0], Number(onion[1].split(":")[1])];
      const up = net.connect(toPort, toHost === "localhost" ? "127.0.0.1" : toHost, () => {
        sock.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
        if (rest.length) up.write(rest);
        sock.pipe(up).pipe(sock);
      });
      up.on("error", () => {
        sock.end(Buffer.from([5, 4, 0, 1, 0, 0, 0, 0, 0, 0]));
      });
    }
  });
});

server.listen(port, "127.0.0.1", () => {
  say(`Opened Socks listener connection (ready) on 127.0.0.1:${port}`);
  say("Bootstrapped 5% (conn): Connecting to a relay");
  setTimeout(() => say("Bootstrapped 50% (loading_descriptors): Loading relay descriptors"), delay / 2);
  setTimeout(() => say("Bootstrapped 100% (done): Done"), delay);
});
process.on("SIGTERM", () => process.exit(0));
