// ==========================================
// 🧪 テスト: DMDSS (dmdata.jp) の電文変換
// ==========================================
// 📌 ハブの tests/convert-dmdss.test.ts から変換器の単体テストを
// 分離したもの。ストア統合と経路間の同一視の検証はハブ側に残る
// (SPLIT-PLAN §5)。
// 📌 フィクスチャは気象庁防災情報XMLの公式フォーマット仕様に基づく
// 合成電文で、P2P / Wolfx の実フィクスチャと同一イベントにそろえてある。
// VTSE41 については 2026-11-30 の実電文もフィクスチャ化してある
// (dmdss-vtse41-20261130-real.xml、判断記録 17)。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { gzipSync } from "node:zlib";
import {
  decodeDmdssBody,
  parseDmdssEew,
  parseDmdssTsunami,
  parseDmdssTsunamiObservation,
  tsunamiKindFromComment,
  DMDSS_TELEGRAM_TYPES,
  DmdssQuakeAccumulator,
  type DmdssDataMessage,
} from "../src/convert.js";

function fixtureText(name: string): string {
  return readFileSync(new URL(`../../tests/fixtures/${name}`, import.meta.url), "utf-8");
}
function fixtureJson(name: string): unknown {
  return JSON.parse(fixtureText(name));
}

describe("envelope decoding", () => {
  test("restores gzip + base64 bodies to XML", () => {
    const xml = fixtureText("dmdss-vxse45-eew.xml");
    const msg: DmdssDataMessage = {
      type: "data",
      classification: "eew.forecast",
      head: { type: "VXSE45" },
      format: "xml",
      compression: "gzip",
      encoding: "base64",
      body: gzipSync(Buffer.from(xml, "utf-8")).toString("base64"),
    };
    assert.equal(decodeDmdssBody(msg), xml);
  });

  test("restores uncompressed utf-8 bodies", () => {
    const xml = fixtureText("dmdss-vtse41-tsunami.xml");
    const msg: DmdssDataMessage = {
      type: "data",
      format: "xml",
      compression: null,
      encoding: "utf-8",
      body: xml,
    };
    assert.equal(decodeDmdssBody(msg), xml);
  });

  test("zip compression and non-XML formats are skipped as null", () => {
    assert.equal(
      decodeDmdssBody({ type: "data", format: "xml", compression: "zip", encoding: "base64", body: "AAAA" }),
      null,
    );
    assert.equal(
      decodeDmdssBody({ type: "data", format: "a/n", compression: null, encoding: "utf-8", body: "text" }),
      null,
    );
    assert.equal(decodeDmdssBody({ type: "data", format: "xml", body: undefined }), null);
  });
});

describe("EEW conversion", () => {
  test("VXSE45 (forecast) converts with a baseKey matching Wolfx", () => {
    const draft = parseDmdssEew(fixtureText("dmdss-vxse45-eew.xml"), "VXSE45");
    assert.ok(draft);
    assert.equal(draft.kind, "eew");
    // 📌 同一視キーは JMA イベント ID ベースで、Wolfx / P2P 556 と一致する
    assert.equal(draft.baseKey, "eew-id:20261126085642");
    assert.equal(draft.key, "eew-id:20261126085642");
    assert.equal(draft.eventId, "20261126085642");
    assert.equal(draft.serial, 4);
    assert.equal(draft.time, "2026/11/26 08:57:19");
    assert.equal(draft.originTime, "2026/11/26 08:56:40");
    assert.equal(draft.hypocenter, "熊本県天草・芦北地方");
    assert.equal(draft.lat, 32.3);
    assert.equal(draft.lon, 130.5);
    assert.equal(draft.depthKm, 10);
    assert.equal(draft.estMagnitude, 2.9);
    assert.equal(draft.estScale, 30);
    assert.equal(draft.isWarn, false);
    assert.equal(draft.cancel, false);
    assert.deepEqual(draft.prefs, ["熊本県", "鹿児島県"]);
    assert.deepEqual(draft.areaArrivals, [
      { pref: "熊本県", arrivalTime: "2026/11/26 08:57:10" },
      { pref: "鹿児島県", arrivalTime: "2026/11/26 08:58:10" },
    ]);
    assert.deepEqual(draft.areaScales, [
      { pref: "熊本県", name: "熊本県熊本地方", scale: 30, scaleTo: 30, lgFrom: null, lgTo: null },
      { pref: "熊本県", name: "熊本県天草・芦北地方", scale: 30, scaleTo: 40, lgFrom: 2, lgTo: 3 },
      { pref: "鹿児島県", name: "鹿児島県薩摩地方", scale: 20, scaleTo: 30, lgFrom: null, lgTo: null },
    ]);
    // 📳 予想長周期地震動階級: Forecast 直下の ForecastLgInt がイベント
    // 最大で、From / To は震度階級表ではなく素の整数 (1〜4) として読む
    assert.deepEqual(draft.lgForecast, { from: 2, to: 3 });
  });

  test("VXSE43 (warning) sets isWarn and converts intensity labels", () => {
    const draft = parseDmdssEew(fixtureText("dmdss-vxse43-eew.xml"), "VXSE43");
    assert.ok(draft);
    assert.equal(draft.isWarn, true);
    assert.equal(draft.estScale, 70);
    assert.equal(draft.depthKm, 15);
    assert.deepEqual(draft.areaScales, [
      { pref: "石川県", name: "石川県能登", scale: 70, scaleTo: 70, lgFrom: 3, lgTo: 4 },
      { pref: "新潟県", name: "新潟県上越", scale: 50, scaleTo: 55, lgFrom: null, lgTo: null },
    ]);
    // 📳 Forecast 直下の ForecastLgInt が無い電文ではイベント最大は null
    assert.equal(draft.lgForecast, null);
  });

  test("cancellations convert as cancel; training telegrams are rejected", () => {
    const cancelXml = fixtureText("dmdss-vxse45-eew.xml").replace("<InfoType>発表</InfoType>", "<InfoType>取消</InfoType>");
    const cancel = parseDmdssEew(cancelXml, "VXSE45");
    assert.ok(cancel);
    assert.equal(cancel.cancel, true);
    assert.equal(cancel.key, "eew-id:20261126085642-cancel");
    assert.equal(cancel.baseKey, "eew-id:20261126085642");
    const trainingXml = fixtureText("dmdss-vxse45-eew.xml").replace("<Status>通常</Status>", "<Status>訓練</Status>");
    assert.equal(parseDmdssEew(trainingXml, "VXSE45"), null);
  });
});

describe("quake conversion and accumulation", () => {
  test("VXSE51 → VXSE52 → VXSE53 accumulate into one quake by EventID", () => {
    const acc = new DmdssQuakeAccumulator();
    const d1 = acc.ingest(fixtureText("dmdss-vxse51-quake.xml"), "VXSE51");
    assert.ok(d1);
    // 📌 震度速報だけの段階: 発生時刻は EventID から復元し、キーは震源名側
    assert.equal(d1.issueType, "ScalePrompt");
    assert.equal(d1.key, "551:2026/11/19 06:41:00|不明");
    assert.equal(d1.maxScale, 20);
    assert.equal(d1.points.length, 1);
    assert.equal(d1.points[0]!.isArea, true);

    const d2 = acc.ingest(fixtureText("dmdss-vxse52-quake.xml"), "VXSE52");
    assert.ok(d2);
    assert.equal(d2.key, "551:2026/11/19 06:41:00|@32.3,130.4");
    assert.equal(d2.hypocenter, "熊本県天草・芦北地方");
    assert.equal(d2.magnitude, 2.8);
    assert.equal(d2.tsunamiKind, "None");

    const d3 = acc.ingest(fixtureText("dmdss-vxse53-quake.xml"), "VXSE53");
    assert.ok(d3);
    assert.equal(d3.issueType, "DetailScale");
    assert.equal(d3.key, "551:2026/11/19 06:41:00|@32.3,130.4");
    assert.equal(d3.time, "2026/11/19 06:41:00");
    assert.equal(d3.announcedTime, "2026/11/19 06:44:00");
    // 🕐 発生時刻の明示フィールドは国内でも常に持つ (判断記録 25)。
    // 国内では time と同値
    assert.equal(d3.originTime, "2026/11/19 06:41:00");
    assert.equal(d3.telegramId, "20261119064100");
    assert.equal(d3.depthKm, 10);
    assert.equal(d3.maxScale, 20);
    assert.equal(d3.topPoint, "球磨村渡");
    assert.equal(d3.topPointIsArea, false);
    assert.deepEqual(d3.prefScales, [{ pref: "熊本県", scale: 20 }]);
    const names = d3.points.map((p) => `${p.name}:${p.scale}:${p.isArea ? "a" : "s"}`).sort();
    assert.deepEqual(names, [
      "水俣市牧ノ内:10:s",
      "水俣市陣内:10:s",
      "熊本県天草・芦北:20:a",
      "球磨村渡:20:s",
    ]);
  });

  // 🧪 VXSE62 フィクスチャは合成電文 (実電文ではない): VXSE53
  // フィクスチャの構成を土台に技術情報第573号の構造で作成した
  test("VXSE62 (observed LPGM) merges into the same quake event as lg", () => {
    assert.ok((DMDSS_TELEGRAM_TYPES.quake as readonly string[]).includes("VXSE62"));
    const acc = new DmdssQuakeAccumulator();
    const base = acc.ingest(fixtureText("dmdss-vxse53-quake.xml"), "VXSE53");
    assert.ok(base);
    assert.equal(base.lg, null);
    const pointNamesBefore = base.points.map((p) => p.name).sort();
    const merged = acc.ingest(fixtureText("dmdss-vxse62-quake.xml"), "VXSE62");
    assert.ok(merged);
    assert.equal(merged.key, base.key);
    assert.deepEqual(merged.lg, {
      maxLgInt: 3,
      category: 2,
      areas: [{ pref: "熊本県", name: "熊本県天草・芦北", maxLgInt: 3 }],
      stations: [
        { name: "球磨村渡", lgInt: 3 },
        { name: "水俣市牧ノ内", lgInt: 2 },
        { name: "水俣市陣内", lgInt: 1 },
        { name: "芦北町役場", lgInt: 2 },
      ],
    });
    // 📌 VXSE62 の観測点は震度観測点の部分集合のため points へ混ぜない
    // (芦北町役場は lg.stations にだけ現れる)
    assert.deepEqual(merged.points.map((p) => p.name).sort(), pointNamesBefore);
    assert.ok(!merged.points.some((p) => p.name === "芦北町役場"));
  });

  test("VXSE62 alone still builds a quake draft carrying lg", () => {
    const acc = new DmdssQuakeAccumulator();
    const draft = acc.ingest(fixtureText("dmdss-vxse62-quake.xml"), "VXSE62");
    assert.ok(draft);
    assert.equal(draft.lg?.maxLgInt, 3);
    assert.deepEqual(draft.points, []);
  });

  test("the tsunami outlook is judged from the ForecastComment stock phrases", () => {
    assert.equal(tsunamiKindFromComment("この地震による津波の心配はありません。"), "None");
    assert.equal(
      tsunamiKindFromComment("この地震により、日本の沿岸では若干の海面変動があるかもしれませんが、被害の心配はありません。"),
      "Forecast",
    );
    assert.equal(tsunamiKindFromComment("津波警報等を発表しています。"), "Warning");
    assert.equal(tsunamiKindFromComment("津波注意報を発表しました。"), "Advisory");
    assert.equal(tsunamiKindFromComment("現在、津波の到達状況を調査中です。"), "Checking");
    assert.equal(tsunamiKindFromComment(""), "Unknown");
  });
});

describe("tsunami conversion", () => {
  test("VTSE41 converts into the common tsunami format", () => {
    const draft = parseDmdssTsunami(fixtureText("dmdss-vtse41-tsunami.xml"));
    assert.ok(draft);
    assert.equal(draft.key, "552:2026/11/19 06:44:00");
    assert.equal(draft.time, "2026/11/19 06:44:00");
    assert.equal(draft.grade, "Watch");
    assert.equal(draft.cancelled, false);
    assert.deepEqual(draft.areas, [
      {
        name: "宮崎県沿岸",
        grade: "Watch",
        arrivalLabel: "07:10",
        firstHeightCondition: null,
        maxHeightLabel: "1m",
        maxHeightValue: 1,
      },
      {
        name: "鹿児島県東部",
        grade: "Watch",
        arrivalLabel: "07:20",
        firstHeightCondition: "第1波の到達を確認",
        maxHeightLabel: "1m",
        maxHeightValue: 1,
      },
    ]);
  });

  // 📌 2026-11-30 13:00 の実電文 (津波予報（若干の海面変動）、全31区域)。
  // 実構造は Forecast/Item の繰り返しで、高さは TsunamiHeight 要素。
  // 旧変換は区域を1件も読めず grade Unknown / areas [] で配信した
  // (判断記録 17)。全区域が津波予報のため、イベントの grade は
  // 従来どおり段階外の Unknown のまま (区域ごとの grade が Forecast)
  test("the real VTSE41 (2026-11-30 tsunami forecast) converts with all areas", () => {
    const draft = parseDmdssTsunami(fixtureText("dmdss-vtse41-20261130-real.xml"));
    assert.ok(draft);
    assert.equal(draft.key, "552:2026/11/30 13:00:00");
    assert.equal(draft.time, "2026/11/30 13:00:00");
    assert.equal(draft.grade, "Unknown");
    assert.equal(draft.cancelled, false);
    assert.equal(draft.areas.length, 31);
    assert.deepEqual(draft.areas[0], {
      name: "北海道太平洋沿岸東部",
      grade: "Forecast",
      arrivalLabel: null,
      firstHeightCondition: null,
      maxHeightLabel: "０．２ｍ未満",
      maxHeightValue: 0.2,
    });
    assert.equal(draft.areas[30]?.name, "宮古島・八重山地方");
    assert.ok(draft.areas.every((a) => a.grade === "Forecast"));
    assert.ok(draft.areas.every((a) => a.maxHeightValue === 0.2));
  });
});

// 🧪 VTSE51 / VTSE52 フィクスチャは合成電文 (実電文ではない):
// VTSE41 フィクスチャの構成を土台に気象庁の津波観測情報の構造で作成した
describe("tsunami observation conversion (VTSE51 / VTSE52)", () => {
  test("VTSE51 (coastal) converts stations into observations", () => {
    assert.ok((DMDSS_TELEGRAM_TYPES.tsunami as readonly string[]).includes("VTSE51"));
    assert.ok((DMDSS_TELEGRAM_TYPES.tsunami as readonly string[]).includes("VTSE52"));
    const draft = parseDmdssTsunamiObservation(
      fixtureText("dmdss-vtse51-tsunami-observation.xml"),
      "VTSE51",
    );
    assert.ok(draft);
    assert.equal(draft.eventId, "20261119064100");
    // 📌 観測の下書きは区域・級を持たず、統合先の予報を消さない形にする
    assert.deepEqual(draft.areas, []);
    assert.equal(draft.grade, "Unknown");
    assert.deepEqual(draft.observations, [
      { station: "宮崎港", observedAt: "2026/11/19 07:12:00", height: 0.5, heightLabel: "0.5m", offshore: false },
      { station: "油津港", observedAt: "2026/11/19 07:18:00", height: null, heightLabel: "微弱", offshore: false },
      { station: "志布志港", observedAt: "2026/11/19 07:25:00", height: 0.3, heightLabel: "0.3m", offshore: false },
    ]);
  });

  test("VTSE52 (offshore) marks observations as offshore", () => {
    const draft = parseDmdssTsunamiObservation(
      fixtureText("dmdss-vtse52-tsunami-observation.xml"),
      "VTSE52",
    );
    assert.ok(draft);
    assert.deepEqual(draft.observations, [
      { station: "日向灘沖GPS波浪計", observedAt: "2026/11/19 07:05:00", height: 0.4, heightLabel: "0.4m", offshore: true },
    ]);
  });

  // 観測点が0件の観測電文は下書きを作らない (fail-closed)。空の
  // observations のまま返すと、ハブの eventId 吸収で既存の予報
  // イベントの区域・級を空で上書きし得るため、変換失敗 (null) とし、
  // ws 側の WARN 経路 (判断記録 37) に乗せる。
  test("VTSE51 with no readable stations returns null", () => {
    const xml = fixtureText("dmdss-vtse51-tsunami-observation-no-stations.xml");
    assert.equal(parseDmdssTsunamiObservation(xml, "VTSE51"), null);
    assert.equal(parseDmdssTsunamiObservation(xml, "VTSE52"), null);
  });

  // 有効な観測電文の下書き全体が従来どおりであることを固定する
  // (fail-closed 化で通常経路の出力が変わらないことの担保)。
  test("VTSE51 valid telegram draft is unchanged in full", () => {
    const draft = parseDmdssTsunamiObservation(
      fixtureText("dmdss-vtse51-tsunami-observation.xml"),
      "VTSE51",
    );
    assert.deepEqual(draft, {
      kind: "tsunami",
      key: "552:2026/11/19 07:30:00",
      time: "2026/11/19 07:30:00",
      grade: "Unknown",
      cancelled: false,
      areas: [],
      eventId: "20261119064100",
      observations: [
        { station: "宮崎港", observedAt: "2026/11/19 07:12:00", height: 0.5, heightLabel: "0.5m", offshore: false },
        { station: "油津港", observedAt: "2026/11/19 07:18:00", height: null, heightLabel: "微弱", offshore: false },
        { station: "志布志港", observedAt: "2026/11/19 07:25:00", height: 0.3, heightLabel: "0.3m", offshore: false },
      ],
    });
  });

});

