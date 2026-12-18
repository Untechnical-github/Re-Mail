"use client";

// 画面の形（もともとのUI／新しいUI）をこの端末にだけ保存し、切り替えたら即時に全画面へ反映する。
// 設定画面（SettingsModal）と本体（HomePage・ChatList）が別々に読むので、購読で揃える
import { useSyncExternalStore } from "react";
import { parseUiVariant, UI_VARIANT_STORAGE_KEY, type UiVariant } from "../lib/uiVariant";

const EVENT = "remail-ui-variant-change";

function read(): UiVariant {
  try { return parseUiVariant(localStorage.getItem(UI_VARIANT_STORAGE_KEY)); } catch { return "new"; }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useUiVariant(): [UiVariant, (v: UiVariant) => void] {
  const variant = useSyncExternalStore(subscribe, read, () => "new" as UiVariant);
  const setVariant = (v: UiVariant) => {
    try { localStorage.setItem(UI_VARIANT_STORAGE_KEY, v); } catch { /* 保存できない環境では切り替えだけ行う */ }
    window.dispatchEvent(new Event(EVENT));
  };
  return [variant, setVariant];
}
