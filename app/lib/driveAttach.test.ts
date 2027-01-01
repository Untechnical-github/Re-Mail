import { describe, it, expect } from "vitest";
import {
  DRIVE_PICK_MAX, DRIVE_SHARE_CHECK_MAX, driveFileIdOf, driveFileIdsInCompose, driveFileUrl, driveLinksHtml, isDriveFileId, isGoogleNativeMime,
  pickerAppId, planDriveFiles, recipientsWithoutAccess, shareFailed, type PickedDriveFile,
  DRIVE_UPLOAD_CHUNK_BYTES, DRIVE_UPLOAD_MAX_BYTES, inlineImageToDrive, isDriveUploadUrl, splitByTotal, uploadChunk, uploadContentRange, uploadFailed, uploadedUpTo,
} from "./driveAttach";
import { COMPOSE_LIMITS, buildQuoteHtml, sanitizeHtml } from "./composeHtml";

const MB = 1024 * 1024;
const LIMIT = COMPOSE_LIMITS.maxTotalBytes;
const file = (id: string, sizeBytes?: number, mimeType = "application/pdf"): PickedDriveFile => ({ id: `file_${id}_0123456789`, name: `${id}.pdf`, mimeType, ...(sizeBytes === undefined ? {} : { sizeBytes }) });
const ids = (list: PickedDriveFile[]) => list.map(f => f.id);

describe("添付かリンクか", () => {
  it("合計が 25MB ちょうどまでは添付、1バイトでも超えればリンク（本文中の画像・今の添付も数える）", () => {
    expect(ids(planDriveFiles([file("a", LIMIT)], 0).attach)).toEqual([file("a").id]);
    expect(ids(planDriveFiles([file("a", LIMIT + 1)], 0).link)).toEqual([file("a").id]);
    expect(ids(planDriveFiles([file("a", 10 * MB)], LIMIT - 10 * MB).attach)).toEqual([file("a").id]);
    expect(ids(planDriveFiles([file("a", 10 * MB)], LIMIT - 10 * MB + 1).link)).toEqual([file("a").id]);
  });
  it("選んだ順に足し、収まらなくなったものだけリンク（後の小さいものは収まれば添付）", () => {
    const p = planDriveFiles([file("a", 20 * MB), file("b", 10 * MB), file("c", 5 * MB)], 0);
    expect(ids(p.attach)).toEqual([file("a").id, file("c").id]);
    expect(ids(p.link)).toEqual([file("b").id]);
  });
  it("Google 形式・フォルダ・ショートカット・大きさが分からないものはリンク", () => {
    const p = planDriveFiles([
      file("doc", 0, "application/vnd.google-apps.document"),
      file("sheet", undefined, "application/vnd.google-apps.spreadsheet"),
      file("shortcut", 10, "application/vnd.google-apps.shortcut"),
      file("nosize"),
      file("nan", Number.NaN),
      file("neg", -1),
    ], 0);
    expect(p.attach).toEqual([]);
    expect(p.link).toHaveLength(6);
    expect(isGoogleNativeMime("application/vnd.google-apps.folder")).toBe(true);
    expect(isGoogleNativeMime("application/pdf")).toBe(false);
  });
  it("0バイトのファイルは添付", () => {
    expect(planDriveFiles([file("empty", 0, "text/plain")], LIMIT).attach).toHaveLength(1);
  });
  it("選べる数の上限を超える分は扱わない", () => {
    const many = Array.from({ length: DRIVE_PICK_MAX + 1 }, (_, i) => file(`f${i}`, 1));
    const p = planDriveFiles(many, 0);
    expect(p.attach.length + p.link.length).toBe(DRIVE_PICK_MAX);
  });
});

describe("リンク", () => {
  it("Picker の URL がドライブ・ドキュメントの https ならそのまま、ほかはファイルを開く URL", () => {
    expect(driveFileUrl({ id: "abcdefghijk", url: "https://docs.google.com/document/d/abcdefghijk/edit?usp=drive_web" })).toBe("https://docs.google.com/document/d/abcdefghijk/edit?usp=drive_web");
    expect(driveFileUrl({ id: "abcdefghijk", url: "https://evil.example.com/d/abcdefghijk" })).toBe("https://drive.google.com/open?id=abcdefghijk");
    expect(driveFileUrl({ id: "abcdefghijk", url: "javascript:alert(1)" })).toBe("https://drive.google.com/open?id=abcdefghijk");
    expect(driveFileUrl({ id: "abcdefghijk", url: "http://drive.google.com/file/d/abcdefghijk/view" })).toBe("https://drive.google.com/open?id=abcdefghijk");
    expect(driveFileUrl({ id: "abcdefghijk" })).toBe("https://drive.google.com/open?id=abcdefghijk");
  });
  it("ファイル名の文字のリンクを1つ1行で入れる。名前の記号は文字のまま（HTML として読まない）", () => {
    const html = driveLinksHtml([
      { id: "abcdefghijk", name: "見積 <b>&\"", url: "https://drive.google.com/file/d/abcdefghijk/view" },
      { id: "lmnopqrstuv", name: "表" },
    ]);
    expect(html).toBe('<a href="https://drive.google.com/file/d/abcdefghijk/view">見積 &lt;b&gt;&amp;"</a><br><a href="https://drive.google.com/open?id=lmnopqrstuv">表</a><br>');
    // 入力欄に入れるときの安全化（貼り付け）を通ってもリンクのまま残る
    expect(sanitizeHtml(html, "paste")).toContain('href="https://drive.google.com/file/d/abcdefghijk/view"');
  });
  it("URL からファイルの ID を読む（/d/ID と ?id=ID）。ドライブ・ドキュメント以外・http は読まない", () => {
    expect(driveFileIdOf("https://drive.google.com/file/d/abcdefghijk/view?usp=drive_web")).toBe("abcdefghijk");
    expect(driveFileIdOf("https://docs.google.com/spreadsheets/d/abc_DEF-123/edit")).toBe("abc_DEF-123");
    expect(driveFileIdOf("https://drive.google.com/open?id=abcdefghijk")).toBe("abcdefghijk");
    expect(driveFileIdOf("http://drive.google.com/open?id=abcdefghijk")).toBeNull();
    expect(driveFileIdOf("https://drive.google.com.example.com/open?id=abcdefghijk")).toBeNull();
    expect(driveFileIdOf("https://drive.google.com/drive/my-drive")).toBeNull();
    expect(driveFileIdOf("not a url")).toBeNull();
  });
  it("ID の形（長さ・文字）", () => {
    expect(isDriveFileId("a".repeat(10))).toBe(true);
    expect(isDriveFileId("a".repeat(9))).toBe(false);
    expect(isDriveFileId("a".repeat(200))).toBe(true);
    expect(isDriveFileId("a".repeat(201))).toBe(false);
    expect(isDriveFileId("abcdefghij/..")).toBe(false);
    expect(isDriveFileId(123)).toBe(false);
  });
});

describe("送る前に共有を確かめるリンク", () => {
  it("本文のリンクだけ（引用・署名の中は相手・自分の定型のものなので確かめない）。重なりは1つ", () => {
    const html = '<div dir="ltr"><a href="https://drive.google.com/open?id=bodyfile0001">a</a><br><a href="https://drive.google.com/file/d/bodyfile0001/view">a</a></div>'
      + '<div><br clear="all"><div><br></div><span class="gmail_signature_prefix">-- </span><br><div dir="ltr" class="gmail_signature"><a href="https://drive.google.com/open?id=signature001">s</a></div></div>'
      + "<br>" + buildQuoteHtml("見出し", '<a href="https://drive.google.com/open?id=quotedfile01">q</a>', "q");
    expect(driveFileIdsInCompose(html)).toEqual(["bodyfile0001"]);
  });
  it("上限の数まで", () => {
    const html = Array.from({ length: DRIVE_SHARE_CHECK_MAX + 5 }, (_, i) => `<div><a href="https://drive.google.com/open?id=file${String(i).padStart(8, "0")}">f</a></div>`).join("");
    expect(driveFileIdsInCompose(html)).toHaveLength(DRIVE_SHARE_CHECK_MAX);
  });
  it("ドライブのリンクが無ければ空", () => {
    expect(driveFileIdsInCompose('<div dir="ltr">本文 <a href="https://example.com/">x</a></div>')).toEqual([]);
  });
});

describe("宛先が開けるか", () => {
  const to = ["a@example.com", "B@Example.com", "c@example.org"];
  it("リンクを知っている全員に公開なら、全員開ける", () => {
    expect(recipientsWithoutAccess([{ type: "anyone", role: "reader" }], to)).toEqual([]);
  });
  it("本人・ドメイン・グループのアドレス（大文字小文字は区別しない）が付いていれば開ける", () => {
    expect(recipientsWithoutAccess([{ type: "user", emailAddress: "A@example.com" }], to)).toEqual(["b@example.com", "c@example.org"]);
    expect(recipientsWithoutAccess([{ type: "domain", domain: "EXAMPLE.com" }], to)).toEqual(["c@example.org"]);
    expect(recipientsWithoutAccess([{ type: "group", emailAddress: "c@example.org" }], to)).toEqual(["a@example.com", "b@example.com"]);
  });
  it("権限が無ければ全員。重なり・空は除く", () => {
    expect(recipientsWithoutAccess([], ["a@example.com", "A@example.com", " "])).toEqual(["a@example.com"]);
  });
});

describe("そのほか", () => {
  it("Picker のアプリの番号はクライアント ID の先頭の数字", () => {
    expect(pickerAppId("123456789012-abcdef.apps.googleusercontent.com")).toBe("123456789012");
    expect(pickerAppId("abc-def.apps.googleusercontent.com")).toBeNull();
    expect(pickerAppId(undefined)).toBeNull();
  });
  it("共有の失敗の文", () => {
    expect(shareFailed("a.pdf")).toBe("a.pdfの共有に失敗しました");
  });
});

describe("端末のファイル・本文中の画像：添付かドライブのリンクか（2027-01-01 本人決定）", () => {
  const f = (name: string, size: number) => ({ name, size });
  const names = (list: { name: string }[]) => list.map(x => x.name);
  it("合計が 25MB ちょうどまでは添付、1バイトでも超える分はドライブ（今の添付・本文中の画像も数える）", () => {
    expect(splitByTotal([f("a", LIMIT)], 0)).toEqual({ fit: [f("a", LIMIT)], over: [] });
    expect(splitByTotal([f("a", LIMIT + 1)], 0)).toEqual({ fit: [], over: [f("a", LIMIT + 1)] });
    expect(names(splitByTotal([f("a", 10 * MB)], LIMIT - 10 * MB).fit)).toEqual(["a"]);
    expect(names(splitByTotal([f("a", 10 * MB)], LIMIT - 10 * MB + 1).over)).toEqual(["a"]);
    expect(names(splitByTotal([f("a", 0)], LIMIT).fit)).toEqual(["a"]);
  });
  it("選んだ順に足し、収まらなくなったものだけドライブ（後の小さいものは収まれば添付）", () => {
    const p = splitByTotal([f("a", 20 * MB), f("b", 10 * MB), f("c", 5 * MB), f("d", 1)], 0);
    expect(names(p.fit)).toEqual(["a", "c"]);
    expect(names(p.over)).toEqual(["b", "d"]);
  });
  it("本文中の画像は1枚10MB を超えるか、合計が 25MB を超えればドライブ", () => {
    expect(inlineImageToDrive(COMPOSE_LIMITS.maxImageBytes, 0)).toBe(false);
    expect(inlineImageToDrive(COMPOSE_LIMITS.maxImageBytes + 1, 0)).toBe(true);
    expect(inlineImageToDrive(MB, LIMIT - MB)).toBe(false);
    expect(inlineImageToDrive(MB, LIMIT - MB + 1)).toBe(true);
  });
});

describe("ドライブへ上げる", () => {
  it("上げる先の URL はドライブの resumable upload のものだけ", () => {
    expect(isDriveUploadUrl("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=ABC")).toBe(true);
    expect(isDriveUploadUrl("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable")).toBe(false);
    expect(isDriveUploadUrl("http://www.googleapis.com/upload/drive/v3/files?upload_id=ABC")).toBe(false);
    expect(isDriveUploadUrl("https://evil.example.com/upload/drive/v3/files?upload_id=ABC")).toBe(false);
    expect(isDriveUploadUrl("https://www.googleapis.com/drive/v3/files?upload_id=ABC")).toBe(false);
    expect(isDriveUploadUrl(`https://www.googleapis.com/upload/drive/v3/files?upload_id=${"A".repeat(2000)}`)).toBe(false);
    expect(isDriveUploadUrl(null)).toBe(false);
  });
  it("1回に送る大きさは 256KiB の倍数で、最後は残りだけ", () => {
    expect(DRIVE_UPLOAD_CHUNK_BYTES % (256 * 1024)).toBe(0);
    expect(uploadChunk(0, 3)).toEqual({ start: 0, end: 3 });
    expect(uploadChunk(0, DRIVE_UPLOAD_CHUNK_BYTES + 1)).toEqual({ start: 0, end: DRIVE_UPLOAD_CHUNK_BYTES });
    expect(uploadChunk(DRIVE_UPLOAD_CHUNK_BYTES, DRIVE_UPLOAD_CHUNK_BYTES + 1)).toEqual({ start: DRIVE_UPLOAD_CHUNK_BYTES, end: DRIVE_UPLOAD_CHUNK_BYTES + 1 });
    expect(uploadChunk(0, 0)).toEqual({ start: 0, end: 0 });
    expect(DRIVE_UPLOAD_MAX_BYTES).toBe(10 * 1024 * MB);
  });
  it("Content-Range と、途中の Range から次に送る位置", () => {
    expect(uploadContentRange(0, 10, 20)).toBe("bytes 0-9/20");
    expect(uploadContentRange(10, 20, 20)).toBe("bytes 10-19/20");
    expect(uploadContentRange(0, 0, 0)).toBe("bytes */0");
    expect(uploadedUpTo("bytes=0-8388607")).toBe(8388608);
    expect(uploadedUpTo(null)).toBe(0);
    expect(uploadedUpTo("bytes=5-9")).toBe(0);
    expect(uploadedUpTo("bytes=0-99999999999999999")).toBe(0);
  });
  it("上げるのに失敗したときの文", () => {
    expect(uploadFailed("a.pdf")).toBe("a.pdfのアップロードに失敗しました");
  });
});
