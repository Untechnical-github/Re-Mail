import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 検索から転送・返信、アクションバーの共通化と大きさ（2026-12-15 の指示）。画面の構造を、ソースの形で確かめる
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const search = read("app/components/modals/SearchModal.tsx");
const ui = read("app/components/ui.tsx");

describe("検索から転送", () => {
  it("検索のシートの上に重なる画面で、← は検索へ戻り × は検索ごと閉じ、転送したら検索ごと閉じる（新しいUIの普通の画面では × は無い）", () => {
    expect(search).toContain("setForwardMsg(oneMail)");
    expect(search).toMatch(/nav=\{\{ onBack: \(\) => setForwardMsg\(null\), onCloseAll: navPage \? undefined : handleClose, onForwarded/);
    expect(search).not.toMatch(/forwardOne = \(\) => \{[^}]*setModal/);
  });
  it("転送の画面は見出し（←／×）とフッター（右下の転送だけ。左下のキャンセルは無い）を固定し、中身だけスクロールする", () => {
    const c = read("app/components/modals/ComposeNewChatModal.tsx");
    expect(c).toContain("<SheetHeader");
    expect(c).toContain("<SheetFooter>");
    expect(c).not.toContain("onCancel");
    expect(c).not.toContain("max-h-[80vh]");
    expect(c).toContain("headerNav = nav ? { onBack: nav.onBack, onClose: nav.onCloseAll } : { onClose: safeBack }");
    expect(read("app/components/Modals.tsx")).toContain('modal.type === "compose_new_chat"');
  });
});

describe("検索から返信", () => {
  it("チャットが開き、下書きの読み戻し（返信先を上書きする）が終わってから返信先を選ぶ", () => {
    const app = read("app/hooks/useMailApp.ts");
    expect(app).toContain("selectedSender !== pendingReply.room || draftReadyRoom !== pendingReply.room");
    expect(app).toContain("[pendingReply, selectedSender, draftReadyRoom]");
    expect(search).toContain("app.actions.setPendingReply({ room, msg: oneMail })");
  });
});

describe("アクションバーの共通化と大きさ", () => {
  it("検索は一覧・トークと同じ部品（ボタン・枠・件数ラベル）で、並び順の行に重ねる", () => {
    expect(search).toContain("<ActionBarShell className={ACTION_BAR_COVER} count={n}>");
    expect(search).toContain("renderBulkBar()");
    // 文書スクロールでは高さ0の固定枠をヘッダー（高さ14）の下に固定し、通常表示では結果のスクロール領域の外に置く。
    // どちらも結果をスクロールしてもアクションバーが上下に動かない（2026-12-16、文書スクロール化に追随）
    expect(search).toContain('${floatBars ? "absolute inset-x-0 top-[var(--rm-inset-top,0px)] rm-follow-header" : "relative"} z-10 flex-shrink-0 h-0');
    const results = search.slice(search.indexOf("const resultsContent"));
    expect(results.indexOf("renderBulkBar()")).toBeLessThan(results.indexOf("data-search-results"));
    expect(ui).toContain('ACTION_BAR_COVER = "absolute inset-0 z-20');
    expect(search).not.toContain("ACTION_BAR_MSG");
    expect(ui).toContain("const btnBase = ACTION_BAR_BTN_BASE;");
    expect(ui).toContain("? ACTION_BAR_COVER");
    expect(ui).toContain("? ACTION_BAR_FLOAT");
  });
  it("ボタンはアイコン24px・文字12px・高さ56px（タッチは64px）で、はみ出す分は横スクロール", () => {
    expect(ui).toContain('ACTION_BAR_ICON = "w-6 h-6"');
    expect(ui).toMatch(/ACTION_BAR_BTN_BASE = "[^"]*min-h-14 pointer-coarse:min-h-16[^"]*text-xs/);
    // 幅は名前の長さに合わせる（等分だと「アーカイブ解除」がはみ出して左右と重なる。2026-12-17）
    expect(ui).toMatch(/ACTION_BAR_BTN_BASE = "flex-auto shrink-0 min-w-\[60px\]/);
    // 横スクロールは中のボタン行だけ。外枠はスクロールしないので「n件選択中」が中央に固定される（2026-12-16）
    expect(ui).toMatch(/ACTION_BAR_ROW = "[^"]*overflow-x-auto/);
    expect(ui).not.toMatch(/ACTION_BAR_COVER = "[^"]*overflow-x-auto/);
    expect(ui).not.toMatch(/ACTION_BAR_FLOAT = "[^"]*overflow-x-auto/);
  });
});

describe("作成画面の「コンタクトのラベルに追加」", () => {
  it("トグルは宛先を2つ以上選んだ時点で出し、「作成」はオフなら1回目の押下で開く（押してからトグルを出すと開かなかった。2026-12-21 本人報告）", () => {
    const c = read("app/components/modals/ComposeNewChatModal.tsx");
    expect(c).not.toContain("setLabelStep");
    expect(c).toContain('const labelStepShown = (isCreate || (isRecipients && !replySource)) && selected.length >= 2');
    expect(c).toMatch(/if \(labelStepShown && labelOn\) \{ void createWithContactGroup\(\(list\) => openChat\(target, list\)\); return; \}\n(?:.*\n)*?\s+openChat\(target, list\);/);
  });
  it("宛先を追加の画面でも同じトグルを出し、オンなら「決定」でラベルを作ってから宛先を置き換える（差出人は選ばないのでプラスエイリアスは足さない。2026-12-21 本人指示）", () => {
    const c = read("app/components/modals/ComposeNewChatModal.tsx");
    expect(c).toMatch(/if \(labelStepShown && labelOn\) \{ void createWithContactGroup\(applyRecipients\); return; \}\n\s+applyRecipients\(recipientsOfSelected\(\)\);/);
    expect(c).toContain("if (isCreate && !app.actions.registerPlusAlias(account, fromAddress)) return;");
    expect(c).toContain('{labelBusy ? "ラベルを作成中…" : isRecipients ? "決定"');
  });
});

describe("作成・宛先を追加の画面の宛先の種類と、作成の入力欄の隠し方（2026-12-21 本人指示）", () => {
  const c = read("app/components/modals/ComposeNewChatModal.tsx");
  it("候補（元のメールに入っていた人・候補・新しい宛先）でチェックした行にも To／Cc／Bcc のボタンを出し、選択中の宛先と同じキーの立場を変える", () => {
    expect(c).toContain("{id && <RoleButton role={roles[id] || \"to\"} onChange={(v) => setRole(id, v)} />}");
    // 「元のメールに入っていた人」の欄は出さない（2026-12-23 本人指示）
    expect(c).not.toContain("元のメールに入っていた人</div>");
    expect(c).not.toContain("participants.map(");
    expect(c).toContain("filteredContacts.map(c => candidateRow(c.room, selectedIdOfAddress(c.address),");
    expect(c).toContain('candidateRow("new", selected.includes(newAddressCandidate) ? newAddressCandidate : undefined,');
  });
  it("作成では差出人〜宛先の入力欄を一覧の先頭に上へ貼り付けて置き、タブバー・ナビゲーションバーと同じ useNavProgress の進み具合の分だけ上へずらして隠す（ほかの画面の入力欄は今までどおり固定）", () => {
    expect(c).toContain("{!isCreate && searchField}");
    expect(c).toMatch(/\{isCreate && \(\n\s+<div ref=\{headRef\} className="rm-compose-head sticky top-0 z-10 bg-app">\n\s+\{accountPicker\}\n\s+\{searchField\}/);
    expect(c).toContain("headNav.onScroll(headScrollTopRef.current, scrollTop)");
    expect(c).toContain("useNavProgress(");
  });
});
