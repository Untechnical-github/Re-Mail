import { afterEach, describe, expect, it, vi } from "vitest";
import { pickDriveFiles } from "./drivePicker";

type Cb = (d: { action?: string; docs?: unknown[] }) => void;

// Picker の偽物。build() した Picker の呼び出しを記録し、コールバックを取り出せる
function installPicker(withErrorConst: boolean) {
  const picker = { setVisible: vi.fn(), dispose: vi.fn() };
  let cb: Cb = () => {};
  class Builder {
    setAppId() { return this; }
    setOAuthToken() { return this; }
    setDeveloperKey() { return this; }
    addView() { return this; }
    enableFeature() { return this; }
    setMaxItems() { return this; }
    setLocale() { return this; }
    setCallback(c: Cb) { cb = c; return this; }
    build() { return picker; }
  }
  class View { setIncludeFolders() {} setSelectFolderEnabled() {} }
  vi.stubGlobal("window", {
    google: {
      picker: {
        PickerBuilder: Builder, DocsView: View, ViewId: { DOCS: 1 }, Feature: { MULTISELECT_ENABLED: 1 },
        Action: { PICKED: "picked", CANCEL: "cancel", ...(withErrorConst ? { ERROR: "error" } : {}) },
      },
    },
  });
  return { picker, fire: (d: Parameters<Cb>[0]) => cb(d) };
}

const opts = { apiKey: "k", appId: "1", token: "t" };

afterEach(() => { vi.unstubAllGlobals(); });

describe("pickDriveFiles", () => {
  it.each([true, false])("エラーなら画面を閉じて片付け、例外にする（ERROR 定数 %s）", async (withConst) => {
    const { picker, fire } = installPicker(withConst);
    const p = pickDriveFiles(opts);
    await Promise.resolve();
    await Promise.resolve();
    fire({ action: "error" });
    await expect(p).rejects.toThrow();
    expect(picker.setVisible).toHaveBeenLastCalledWith(false);
    expect(picker.dispose).toHaveBeenCalledTimes(1);
  });

  it("キャンセルは空で返り、閉じる操作は足さない", async () => {
    const { picker, fire } = installPicker(true);
    const p = pickDriveFiles(opts);
    await Promise.resolve();
    await Promise.resolve();
    fire({ action: "cancel" });
    await expect(p).resolves.toEqual([]);
    expect(picker.dispose).not.toHaveBeenCalled();
  });

  it("読み込み中の通知（loaded）では何もしない", async () => {
    const { picker, fire } = installPicker(true);
    const p = pickDriveFiles(opts);
    await Promise.resolve();
    await Promise.resolve();
    fire({ action: "loaded" });
    fire({ action: "cancel" });
    await expect(p).resolves.toEqual([]);
    expect(picker.dispose).not.toHaveBeenCalled();
  });
});
