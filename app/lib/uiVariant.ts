// 画面の形（もともとのUI／新しいUI。2026-12-18 本人指示）。
// 端末ごとに選ぶので共通設定には入れず、この端末の localStorage にだけ置く（同期しない）。
// 個人の情報を含まない見た目の設定なので、ログアウトしても残す（deviceData.ts）
export type UiVariant = "original" | "new";

export const UI_VARIANT_STORAGE_KEY = "remail_ui_variant";

export const UI_VARIANT_CHOICES: readonly { value: UiVariant; label: string }[] = [
  { value: "original", label: "もともとのUI" },
  { value: "new", label: "新しいUI" },
];

// 保存が無い・壊れた値のときは新しいUI（選べばもともとのUIに戻せる）
export function parseUiVariant(v: string | null | undefined): UiVariant {
  return v === "original" ? "original" : "new";
}
