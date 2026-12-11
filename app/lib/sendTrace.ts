// 二重送信を切り分けるための送信の印（中身を含まない）。
// sendId は1回の送信操作（再送ダイアログからの再送を含む一連）ごと、requestId は送信 API を実際に呼ぶたびに作るランダムな16進。
// attempt はその送信操作の中で何回目の呼び出しか（1から）。ログでは
// 同じ requestId が2回＝通信経路での繰り返し／同じ sendId で attempt が増える＝再送ダイアログ経由／sendId が違う＝送信操作が2回、と読む
export type SendTrace = { sendId: string; attempts: number };
export type SendTraceFields = { sendId?: string; requestId?: string; attempt?: number };

// 16バイト＝32文字。サーバーはこの形（16進・16〜32文字）でないものを捨てる
const TRACE_ID_BYTES = 16;
export const TRACE_ID_RE = /^[0-9a-f]{16,32}$/;
export const MAX_SEND_ATTEMPT = 100;

type RandomBytes = (n: number) => Uint8Array;
const defaultRandom: RandomBytes = n => crypto.getRandomValues(new Uint8Array(n));

export function randomTraceId(random: RandomBytes = defaultRandom): string {
  return Array.from(random(TRACE_ID_BYTES), b => b.toString(16).padStart(2, "0")).join("");
}

export function createSendTrace(random: RandomBytes = defaultRandom): SendTrace {
  return { sendId: randomTraceId(random), attempts: 0 };
}

// 送信 API を呼ぶ直前に1回だけ呼ぶ（attempt を1つ進め、新しい requestId を付ける）
export function nextSendRequest(trace: SendTrace, random: RandomBytes = defaultRandom): Required<SendTraceFields> {
  trace.attempts += 1;
  return { sendId: trace.sendId, requestId: randomTraceId(random), attempt: trace.attempts };
}

export const isTraceId = (v: unknown): v is string => typeof v === "string" && TRACE_ID_RE.test(v);
export const isSendAttempt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_SEND_ATTEMPT;

// 画面から届いた値のうち、形の合うものだけを取り出す（合わないものは捨てる）
export function pickSendTrace(body: { sendId?: unknown; requestId?: unknown; attempt?: unknown }): SendTraceFields {
  const out: SendTraceFields = {};
  if (isTraceId(body.sendId)) out.sendId = body.sendId;
  if (isTraceId(body.requestId)) out.requestId = body.requestId;
  if (isSendAttempt(body.attempt)) out.attempt = body.attempt;
  return out;
}
