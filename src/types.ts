// ==========================================
// 📦 aegis-lib-dmdss の型: DMDSS 経路が出す下書きの形
// ==========================================
// 📌 地震・EEW のイベント形は経路共通 (foreign / p2p / dmdss の
// 地震、P2P 556 / dmdss / wolfx の EEW) のため、最初に分離した
// 経路パッケージの型を正として参照する (SPLIT-PLAN §2:
// aegis-lib-foreign が地震の形、aegis-lib-wolfx が EEW の形)。
// 津波の形は本パッケージが最初の分離になるため、ここで正を持つ
// (後続の aegis-lib-p2p はこれを参照する)。封筒 (A2sEventBase)
// は aegis-lib-core が正
import type { A2sEventBase } from "aegis-lib-core";
import type { QuakeDraft } from "aegis-lib-foreign";
import type { EewDraft } from "aegis-lib-wolfx";

export type { QuakeDraft, QuakeEvent, QuakeLgInfo } from "aegis-lib-foreign";
export type { EewDraft, EewEvent } from "aegis-lib-wolfx";

// 🌊 津波の観測値1件 (VTSE51 沿岸 / VTSE52 沖合の観測情報由来)
export interface TsunamiObservation {
  // 📍 観測地点名 (沿岸の験潮所・港、沖合の GPS 波浪計 等)
  station: string;
  // 🕐 観測時刻 (P2P 表記。第1波の到達・観測時刻)
  observedAt: string;
  // 📏 観測された津波の高さ (m)。数値が読めなければ null
  height: number | null;
  // 📏 高さの原文ラベル (例 "0.5m"、数値化できない場合は "微弱" 等)
  heightLabel: string;
  // 🌊 沖合観測 (VTSE52) かどうか。沿岸観測 (VTSE51) は false
  offshore: boolean;
}

// ------------------------------------------
// 🌊 津波予報 (P2P 552)
// ------------------------------------------
// 📌 同一視キーは "552:<P2P 電文 ID>"
export interface TsunamiEvent extends A2sEventBase {
  kind: "tsunami";
  // 🕐 発表時刻 (P2P 表記)
  time: string;
  cancelled: boolean;
  // 🆔 気象庁イベント ID (DMDSS 経路のみが持つ)。観測情報
  // (VTSE51 / VTSE52) は発表時刻も区域も予報電文 (VTSE41) と
  // 一致しないため、同一イベントへの統合はこの ID の一致で行う
  // (ハブの store の津波吸収)。他経路では欠落 (undefined) する
  eventId?: string | null;
  // 🌊 津波の観測値 (VTSE51 / VTSE52 由来)。予報だけのイベントでは
  // 欠落または空配列。ストア統合では粘着保持し、地点+観測時刻で
  // 重複排除する
  observations?: TsunamiObservation[];
  // 📌 最も高いグレード。値 (区域の grade も同じ) は TSUNAMI_GRADES
  // の閉じた語彙のいずれか (normalizeTsunamiGrade で正規化済み)
  grade: string;
  areas: {
    name: string;
    grade: string;
    // 🌊 予想される津波の高さの説明 (例 "1m")。無ければ null
    maxHeightLabel: string | null;
    // 🌊 予想される津波の高さの数値 (m、P2P の maxHeight.value)。
    // ラベルが無い・数値化できない場合は null
    maxHeightValue: number | null;
    // 🕐 第1波到達予想時刻の "HH:MM" 表記。無ければ null
    arrivalLabel: string | null;
    // 📌 第1波の condition (例「第1波の到達を確認」)。無ければ null
    firstHeightCondition: string | null;
  }[];
}

export type TsunamiDraft = Omit<TsunamiEvent, "id" | "source" | "sources" | "receivedAt" | "updatedAt">;

// 📦 DMDSS 経路が出す下書きの判別共用体 (WebSocket クライアントの
// onDraft の型)。ハブ側の EventDraft から DMDSS 分だけを切り出したもの
export type DmdssDraft = EewDraft | QuakeDraft | TsunamiDraft;
