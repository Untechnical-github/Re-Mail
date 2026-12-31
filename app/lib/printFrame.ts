// 印刷用の文書を、見えない iframe に入れて印刷の画面を出す（DOM を使うので純粋関数ではない）。
// メール本文を表示する iframe とは別物：スクリプトは許さず（allow-scripts なし）、印刷の呼び出しだけ allow-modals で通す。
// 文書は lib/printMail.ts が CSP つきで作る。印刷が終わったら（afterprint・念のため1分後）取り除く
export function printHtmlDocument(html: string): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
  const remove = () => { frame.remove(); };
  frame.addEventListener("load", () => {
    const win = frame.contentWindow;
    if (!win) { remove(); return; }
    win.addEventListener("afterprint", remove);
    setTimeout(remove, 60_000);
    win.focus();
    win.print();
  });
  frame.srcdoc = html;
  document.body.appendChild(frame);
}
