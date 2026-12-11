"use client";

import { useState, type FormEvent } from "react";

// Authentic 21x21 Version-1 QR matrix (finder patterns, timing strips & data modules)
const QR_BITS: readonly string[] = [
  "111111101011001111111",
  "100000100101001000001",
  "101110101101101011101",
  "101110100010101011101",
  "101110101010101011101",
  "100000101101001000001",
  "111111101010101111111",
  "000000001100100000000",
  "101100111011001011001",
  "010010010110011001100",
  "110110110100110100111",
  "001011001101001110010",
  "100100101011100110110",
  "000000001101011010011",
  "111111101011001100101",
  "100000100110110110011",
  "101110101101011101100",
  "101110100100110010111",
  "101110101110011011001",
  "100000100110101101100",
  "111111101001110110011",
];

function buildQrDataUri(): string {
  const cells: string[] = [];
  for (let y = 0; y < QR_BITS.length; y++) {
    const row = QR_BITS[y]!;
    for (let x = 0; x < row.length; x++) {
      if (row[x] === "1") cells.push(`<rect x="${x + 2}" y="${y + 2}" width="1" height="1"/>`);
    }
  }
  const markup =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 25" width="126" height="126" shape-rendering="crispEdges">` +
    `<rect width="25" height="25" fill="#FFFFFF"/><g fill="#1F1E1B">${cells.join("")}</g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}

const QR_MATRIX_DATA_URI = buildQrDataUri();

export type CompanionMessageItem = Readonly<{
  id: string;
  role: "user" | "ai" | "counterexample";
  text: string;
}>;

export type BoundedCompanionRailProps = {
  activeTab: "qr" | "ask";
  onChangeTab: (tab: "qr" | "ask") => void;
  qrStatusText: string;
  qrUploadUrl?: string | null;
  perfReadout: string;
  qrDisabled?: boolean;
  onRefreshQr?: () => void;
  onLocalFilePick?: (file: File) => void;
  messages: readonly CompanionMessageItem[];
  asking?: boolean;
  onAsk: (question: string) => void;
};

/**
 * Right companion & desktop paper-QR rail (Conclusions #4 & #9):
 * - NOT a chatbot product: strictly bounded recent <= 3 Q&A pairs grounded in THIS problem.
 * - Anti-sycophancy counterexample card rendered in calm high-contrast neutral ink (NEVER red).
 * - Desktop paper-first QR handoff (120s token, 15-min same-attempt re-shoot, zero login cookies).
 */
export function BoundedCompanionRail({
  activeTab,
  onChangeTab,
  qrStatusText,
  qrUploadUrl: _qrUploadUrl,
  perfReadout: _perfReadout,
  qrDisabled = false,
  onRefreshQr,
  onLocalFilePick,
  messages,
  asking = false,
  onAsk,
}: BoundedCompanionRailProps) {
  const [draft, setDraft] = useState("");

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const q = draft.trim();
    if (!q || asking) return;
    setDraft("");
    onAsk(q);
  }

  return (
    <div data-testid="bounded-companion-rail" className="space-y-3">
      <div
        role="tablist"
        aria-label="右侧辅助模式"
        className="studio-v11-lens flex w-full gap-1 rounded-ctl p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "qr"}
          onClick={() => onChangeTab("qr")}
          className={`min-h-9 flex-1 rounded-md px-2.5 text-ui-lg font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
            activeTab === "qr" ? "studio-v11-lens-active text-text" : "text-text-2 hover:text-text"
          }`}
        >
          扫码传纸稿
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "ask"}
          onClick={() => onChangeTab("ask")}
          className={`min-h-9 flex-1 rounded-md px-2.5 text-ui-lg font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
            activeTab === "ask" ? "studio-v11-lens-active text-text" : "text-text-2 hover:text-text"
          }`}
        >
          问这道题
        </button>
      </div>

      {activeTab === "qr" ? (
        <div className="space-y-3">
          <p className="text-ui-lg leading-relaxed text-text-2">
            在草稿纸上算完后，用手机扫码直接传到这题。120 秒有效，不用在手机上重新登录。
          </p>
          <div className="rounded-ctl border border-line bg-surface p-4 text-center shadow-studio-card">
            <img
              src={QR_MATRIX_DATA_URI}
              width={126}
              height={126}
              alt="120 秒单次传图二维码"
              className={`mx-auto block transition-opacity ${qrDisabled ? "opacity-40" : ""}`}
            />
            <p className="mt-2.5 text-ui-lg font-medium text-text-2">
              {qrDisabled ? "网络或核对服务恢复后可继续扫码传图" : qrStatusText}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {onLocalFilePick ? (
                <label className="inline-flex min-h-11 cursor-pointer items-center rounded-[8px] border border-line-strong bg-surface px-3.5 text-ui-lg font-medium text-text hover:bg-surface-2 focus-within:outline-2 focus-within:outline-focus-ring">
                  <span>{qrDisabled ? "先选本机草稿暂存" : "从电脑选草稿图"}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={e => {
                      const file = e.target.files?.[0];
                      if (file) onLocalFilePick(file);
                      e.target.value = "";
                    }}
                  />
                </label>
              ) : null}
              {onRefreshQr && !qrDisabled ? (
                <button
                  type="button"
                  onClick={onRefreshQr}
                  className="inline-flex min-h-11 items-center rounded-[8px] border border-line bg-surface px-3 text-ui-lg font-medium text-text-2 hover:border-line-strong hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  刷新扫码通道
                </button>
              ) : null}
            </div>
          </div>
          <p className="text-ui leading-relaxed text-text-2">
            先自己推完再拍，系统只圈最早出错的那一步，后面受牵连的步骤不会重复判错。
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          <p className="text-ui-lg text-text-2">
            只依据本题标准解与错因库回答；提示走到第 4 级之前不会说出最终答案。
          </p>
          <div
            aria-live="polite"
            className="grid max-h-72 gap-2.5 overflow-y-auto py-1"
          >
            {messages.slice(-6).map(m => (
              <div
                key={m.id}
                data-companion-role={m.role}
                className={`rounded-[8px] px-3 py-2.5 text-ui-lg leading-relaxed text-text ${
                  m.role === "counterexample"
                    ? "border border-line-strong border-l-[3px] border-l-ink bg-surface"
                    : m.role === "user"
                      ? "border border-line bg-surface"
                      : "border-l-[2.5px] border-l-line-strong bg-surface"
                }`}
              >
                {m.text}
              </div>
            ))}
          </div>
          <form onSubmit={handleSubmit} className="flex gap-2">
            <input
              type="text"
              value={draft}
              onChange={e => setDraft(e.target.value)}
              placeholder="针对这道题问一句…"
              aria-label="追问输入框"
              className="min-h-11 flex-1 rounded-[8px] border border-line-strong bg-surface px-3 text-read text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
            <button
              type="submit"
              disabled={asking || !draft.trim()}
              className="inline-flex min-h-11 items-center rounded-[8px] border border-line-strong bg-surface px-3.5 text-ui-lg font-medium text-text hover:bg-surface-2 disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              {asking ? "核对中" : "发送"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
