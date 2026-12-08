# aegis-lib-dmdss

DMDSS (Project DM-D.S.S / dmdata.jp) 経路の取り込みライブラリ。
Aegis ハブ (aegis-alert-system) の `src/sources/dmdss-ws.ts` /
`src/convert/dmdss.ts` から分離した経路ライブラリ (地震・EEW・
津波のプッシュ受信。EEW の3経路のうち DMDSS 分で、地震情報と
津波情報もこの経路が担う)。

- 変換 (`convert`): DMDATA API v2 の WebSocket `data` メッセージ
  (gzip + base64 が基本形) をデコードし、気象庁防災情報XML電文を
  EEW (VXSE43 / VXSE45)・地震 (VXSE51 / 52 / 53 / 62)・津波
  (VTSE41)・津波観測 (VTSE51 / 52) の下書きへ変換する。地震電文は
  `DmdssQuakeAccumulator` が同一 EventID で蓄積し、震度速報→
  震源→震源・震度の順に届く電文を1件へ統合する (VXSE62 の長周期
  地震動観測情報も統合先の `lg` へ入る)。同一視キーは P2P 経路と
  一致させ、同じ地震・EEW が経路によらず同一視されるようにして
  いる。訓練・試験電文は取り込まず、無ドラフトの理由は
  `dmdssTelegramStatus` で切り分けられる (判断記録 37)
- WebSocket (`ws`): `DmdssWsClient` が Socket Start (API キーは
  オプションで受け取る。本パッケージには保存しない) でチケットを
  発行して `dmdata.v2` へ常時接続し、電文をプッシュ受信する。
  ping への pong 応答、再接続 (5秒→10秒→30秒→60秒) と死活監視
  (無音180秒で強制再接続) つき。無ドラフトは理由を切り分けて
  ログへ残す (訓練・試験は INFO、形式異常は WARN)
- 電文共通部 (`telegram`): Control / Head / Body への分解
  (`parseTelegramParts`)。正は aegis-lib-jma-xml へ置く計画の
  ため、本パッケージ内の複製として保持している (SPLIT-PLAN §6)
- 型 (`types`): 津波の形 (`TsunamiEvent` / `TsunamiDraft` /
  `TsunamiObservation`) は本パッケージが正。地震の形は
  aegis-lib-foreign、EEW の形は aegis-lib-wolfx が正のため参照
  する (封筒 `A2sEventBase` は aegis-lib-core)

依存: `aegis-lib-core` (数値解釈・同一視キー規則・汎用 XML
パーサ)、`aegis-lib-wolfx` (震度階級表・P2P 時刻表記・EEW の型)、
`aegis-lib-foreign` (地震の型)

Python 版: 兄弟リポジトリ `aegis-lib-dmdss-py` (同じフィクスチャを
契約として、出力の一致を契約テストで固定している。二言語方針は
`https://github.com/aegis-app/aegis-lib-core/blob/main/SPLIT-PLAN.md` 参照)

## 使い方

```ts
import { DmdssWsClient } from "aegis-lib-dmdss";

const client = new DmdssWsClient({
  apiKey: process.env.DMDATA_API_KEY ?? "",
  onDraft: (draft) => console.log(draft.kind, draft.key),
});
client.start();
```

```python
# Python 版 (aegis-lib-dmdss-py)。変換だけを使う場合
from aegis_lib_dmdss import parse_dmdss_eew

draft = parse_dmdss_eew(open("vxse45.xml", encoding="utf-8").read(), "VXSE45")
if draft is not None:
    print(draft.hypocenter, draft.est_scale, draft.is_warn)
```

## テスト

```sh
npm test   # tsc ビルド + node --test (20件、実フィクスチャ使用)
```
