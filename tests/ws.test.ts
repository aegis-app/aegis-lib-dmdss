// ==========================================
// 🧪 テスト: DMDSS WebSocket クライアント (疑似ソケット + Socket Start 差し替え)
// 📌 ハブの tests/dmdss-ws.test.ts からそのまま分離したもの
// ==========================================
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DmdssWsClient, DMDSS_CLASSIFICATIONS } from "../src/ws.js";
import { FakeSocket, sleep } from "./fake-socket.js";
import type { DmdssDraft } from "../src/types.js";

function fixtureText(name: string): string {
  return readFileSync(new URL(`../../tests/fixtures/${name}`, import.meta.url), "utf-8");
}

// 📦 EEW 電文 (gzip + base64) の data メッセージを作る
function eewDataMessage(): string {
  const xml = fixtureText("dmdss-vxse45-eew.xml");
  return JSON.stringify({
    type: "data",
    classification: "eew.forecast",
    head: { type: "VXSE45", test: false },
    format: "xml",
    compression: "gzip",
    encoding: "base64",
    body: gzipSync(Buffer.from(xml, "utf-8")).toString("base64"),
  });
}

test("DMDSS WS: ping へ同じ pingId で pong を返し、data の EEW が変換されて渡される", async (t) => {
  const sockets: FakeSocket[] = [];
  const received: DmdssDraft[] = [];
  const client = new DmdssWsClient({
    apiKey: "test-api-key",
    classifications: ["eew.forecast"],
    startSocket: async () => ({ url: "wss://example.invalid/socket" }),
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    onDraft: (draft) => {
      received.push(draft);
    },
  });
  t.after(() => client.stop());
  client.start();
  await sleep(10); // Socket Start は非同期
  assert.equal(sockets.length, 1);
  sockets[0].open();
  assert.equal(client.connected, true);

  sockets[0].message(JSON.stringify({ type: "ping", pingId: "abc-123" }));
  assert.deepEqual(sockets[0].sent, [JSON.stringify({ type: "pong", pingId: "abc-123" })]);

  sockets[0].message(eewDataMessage());
  await sleep(10);
  assert.equal(received.length, 1);
  assert.equal(received[0].kind, "eew");
  client.stop();
});

// 📦 EEW（警報）電文 (gzip + base64) の data メッセージを作る
function eewWarningDataMessage(): string {
  const xml = fixtureText("dmdss-vxse43-eew.xml");
  return JSON.stringify({
    type: "data",
    classification: "eew.warning",
    head: { type: "VXSE43", test: false },
    format: "xml",
    compression: "gzip",
    encoding: "base64",
    body: gzipSync(Buffer.from(xml, "utf-8")).toString("base64"),
  });
}

test("DMDSS WS: 区分未指定では組み込み既定 (予報・警報・地震津波) が Socket Start へ渡される", async (t) => {
  let requested: string[] | null = null;
  const client = new DmdssWsClient({
    apiKey: "test-api-key",
    startSocket: async (_key, classifications) => {
      requested = classifications;
      return { url: "wss://example.invalid/socket" };
    },
    createSocket: () => new FakeSocket(),
    onDraft: () => {},
  });
  t.after(() => client.stop());
  client.start();
  await sleep(10);
  client.stop();
  // 📌 2026-11-30 の契約拡張で3区分すべてが既定に入る (判断記録 13)
  assert.deepEqual(requested, ["eew.forecast", "eew.warning", "telegram.earthquake"]);
  assert.deepEqual(DMDSS_CLASSIFICATIONS, ["eew.forecast", "eew.warning", "telegram.earthquake"]);
});

test("DMDSS WS: EEW（警報）区分の VXSE43 が isWarn の下書きとして渡される", async (t) => {
  const sockets: FakeSocket[] = [];
  const received: DmdssDraft[] = [];
  const client = new DmdssWsClient({
    apiKey: "test-api-key",
    startSocket: async () => ({ url: "wss://example.invalid/socket" }),
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    onDraft: (draft) => {
      received.push(draft);
    },
  });
  t.after(() => client.stop());
  client.start();
  await sleep(10);
  sockets[0].open();
  sockets[0].message(eewWarningDataMessage());
  await sleep(10);
  assert.equal(received.length, 1);
  const draft = received[0];
  assert.equal(draft.kind, "eew");
  // 📌 P2P 556 経路と同じく、警報は isWarn で表す (Bot 側の変更なしで警報として描画される)
  if (draft.kind === "eew") assert.equal(draft.isWarn, true);
  client.stop();
});

test("DMDSS WS: 試験電文 (test) は取り込まない", async (t) => {
  const sockets: FakeSocket[] = [];
  const received: DmdssDraft[] = [];
  const client = new DmdssWsClient({
    apiKey: "test-api-key",
    startSocket: async () => ({ url: "wss://example.invalid/socket" }),
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    onDraft: (draft) => {
      received.push(draft);
    },
  });
  t.after(() => client.stop());
  client.start();
  await sleep(10);
  sockets[0].open();
  const msg = JSON.parse(eewDataMessage()) as { head: { test: boolean } };
  msg.head.test = true;
  sockets[0].message(JSON.stringify(msg));
  await sleep(10);
  client.stop();
  assert.equal(received.length, 0);
});

test("DMDSS WS: Socket Start の失敗では例外にせず、再接続を予約する", async (t) => {
  let starts = 0;
  const warnings: string[] = [];
  const client = new DmdssWsClient({
    apiKey: "test-api-key",
    startSocket: async () => {
      starts += 1;
      throw new Error("maximum connections");
    },
    createSocket: () => new FakeSocket(),
    onDraft: () => {},
    warn: (msg) => warnings.push(msg),
    reconnectDelaysMs: [10],
  });
  t.after(() => client.stop());
  client.start();
  await sleep(60);
  client.stop();
  assert.ok(starts >= 2, "失敗しても再試行する (単一接続の空き待ちを含む)");
  assert.ok(warnings.some((w) => w.includes("Socket Start")));
});


test("DMDSS WS: 無ドラフトの理由を切り分けてログに残す (判断記録 37)", async (t) => {
  const sockets: FakeSocket[] = [];
  const received: DmdssDraft[] = [];
  const logs: string[] = [];
  const warnings: string[] = [];
  const client = new DmdssWsClient({
    apiKey: ["dmdata", "test", "key"].join("-"),
    classifications: ["eew.forecast"],
    startSocket: async () => ({ url: "wss://example.invalid/socket" }),
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    onDraft: (draft) => {
      received.push(draft);
    },
    log: (msg) => logs.push(msg),
    warn: (msg) => warnings.push(msg),
  });
  t.after(() => client.stop());
  client.start();
  await sleep(10);
  sockets[0].open();

  const dataMessage = (xml: string): string =>
    JSON.stringify({
      type: "data",
      classification: "eew.forecast",
      head: { type: "VXSE45", test: false },
      format: "xml",
      compression: "gzip",
      encoding: "base64",
      body: gzipSync(Buffer.from(xml, "utf-8")).toString("base64"),
    });

  // 📌 Status が訓練の電文は正当な無ドラフトとして INFO ログに残す
  const trainingXml = fixtureText("dmdss-vxse45-eew.xml").replaceAll(
    "<Status>通常</Status>",
    "<Status>訓練</Status>",
  );
  sockets[0].message(dataMessage(trainingXml));
  await sleep(10);
  assert.equal(received.length, 0);
  assert.equal(logs.filter((m) => m.includes("訓練")).length, 1);
  assert.equal(warnings.length, 0);

  // 📌 XML として解釈できない電文は形式異常として WARN に残す
  sockets[0].message(dataMessage("this is not a telegram"));
  await sleep(10);
  assert.equal(received.length, 0);
  assert.equal(warnings.filter((m) => m.includes("変換できませんでした")).length, 1);
  client.stop();
});
