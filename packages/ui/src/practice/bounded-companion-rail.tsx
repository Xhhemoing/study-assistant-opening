"use client";

import { useState, type FormEvent } from "react";

// ISO/IEC 18004 Byte-mode ECC-L QR encoder (Versions 1-6, up to 134 UTF-8 bytes)
const QR_VERSIONS: readonly [size: number, totalCw: number, ecCw: number, blocks: number, align: readonly number[]][] = [
  [21, 26, 7, 1, []],
  [25, 44, 10, 1, [6, 18]],
  [29, 70, 15, 1, [6, 22]],
  [33, 100, 20, 1, [6, 26]],
  [37, 134, 26, 1, [6, 30]],
  [41, 172, 18, 2, [6, 34]],
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let v = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = v;
    GF_LOG[v] = i;
    v <<= 1;
    if (v & 0x100) v ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[(GF_LOG[a]! + GF_LOG[b]!) % 255]!;
}

function rsRemainder(data: readonly number[], ecLen: number): number[] {
  let gen = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array<number>(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j]! ^= gen[j]!;
      next[j + 1]! ^= gfMul(gen[j]!, GF_EXP[i]!);
    }
    gen = next;
  }
  const rem = new Array<number>(ecLen).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem[0]!;
    rem.shift();
    rem.push(0);
    for (let j = 0; j < ecLen; j++) rem[j]! ^= gfMul(gen[j + 1]!, factor);
  }
  return rem;
}

export function buildQrSvgDataUri(payload: string): string {
  const raw = Array.from(new TextEncoder().encode(payload || "https://aistudy.local/try")).slice(0, 134);
  const spec = QR_VERSIONS.find(([, total, ec, blk]) => raw.length + 2 <= total - ec * blk) ?? QR_VERSIONS[5]!;
  const [size, totalCw, ecCw, blocks, align] = spec;
  const dataCw = totalCw - ecCw * blocks;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(raw.length, 8);
  for (const b of raw) pushBits(b, 8);
  for (let t = Math.min(4, dataCw * 8 - bits.length); t > 0; t--) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const cws: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let k = 0; k < 8; k++) byte = (byte << 1) | bits[i + k]!;
    cws.push(byte);
  }
  for (let p = 0; cws.length < dataCw; p++) cws.push(p % 2 === 0 ? 0xec : 0x11);

  const blkLen = dataCw / blocks;
  const dBlocks = Array.from({ length: blocks }, (_, b) => cws.slice(b * blkLen, (b + 1) * blkLen));
  const ecBlocks = dBlocks.map(b => rsRemainder(b, ecCw));
  const out: number[] = [];
  for (let i = 0; i < blkLen; i++) for (let b = 0; b < blocks; b++) out.push(dBlocks[b]![i]!);
  for (let i = 0; i < ecCw; i++) for (let b = 0; b < blocks; b++) out.push(ecBlocks[b]![i]!);
  const stream: number[] = [];
  for (const cw of out) for (let i = 7; i >= 0; i--) stream.push((cw >> i) & 1);

  const grid = Array.from({ length: size }, () => new Uint8Array(size));
  const used = Array.from({ length: size }, () => new Uint8Array(size));
  const setFn = (x: number, y: number, dark: boolean) => {
    if (x >= 0 && x < size && y >= 0 && y < size) {
      grid[y]![x] = dark ? 1 : 0;
      used[y]![x] = 1;
    }
  };
  for (const [fx, fy] of [[0, 0], [size - 7, 0], [0, size - 7]] as const) {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const in7 = dx >= 0 && dx < 7 && dy >= 0 && dy < 7;
        setFn(fx + dx, fy + dy, in7 && (dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4)));
      }
    }
  }
  for (const cy of align) {
    for (const cx of align) {
      if (used[cy]![cx]) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFn(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  for (let i = 8; i < size - 8; i++) {
    setFn(i, 6, i % 2 === 0);
    setFn(6, i, i % 2 === 0);
  }
  setFn(8, size - 8, true);
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      used[8]![i] = 1;
      used[i]![8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    used[8]![size - 1 - i] = 1;
    if (i < 7) used[size - 1 - i]![8] = 1;
  }

  let bitIdx = 0;
  let upward = true;
  for (let x = size - 1; x > 0; x -= 2) {
    if (x === 6) x -= 1;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (const dx of [0, 1]) {
        const cx = x - dx;
        if (!used[y]![cx]) {
          let bit = bitIdx < stream.length ? stream[bitIdx++]! : 0;
          if ((cx + y) % 2 === 0) bit ^= 1;
          grid[y]![cx] = bit;
        }
      }
    }
    upward = !upward;
  }

  const d5 = 0b01000;
  let rem = d5 << 10;
  for (let i = 4; i >= 0; i--) if ((rem >> (i + 10)) & 1) rem ^= 0x537 << i;
  const fmt = ((d5 << 10) | rem) ^ 0x5412;
  const tlX = [0, 1, 2, 3, 4, 5, 7, 8];
  const tlY = [7, 5, 4, 3, 2, 1, 0];
  tlX.forEach((px, k) => { grid[8]![px] = (fmt >> (14 - k)) & 1; });
  tlY.forEach((py, k) => { grid[py]![8] = (fmt >> (6 - k)) & 1; });
  for (let k = 0; k < 7; k++) grid[size - 1 - k]![8] = (fmt >> (14 - k)) & 1;
  for (let k = 0; k < 8; k++) grid[8]![size - 8 + k] = (fmt >> (7 - k)) & 1;

  const cells: string[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (grid[y]![x]) cells.push(`<rect x="${x + 2}" y="${y + 2}" width="1" height="1"/>`);
    }
  }
  const view = size + 4;
  const markup =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view} ${view}" width="126" height="126" shape-rendering="crispEdges">` +
    `<rect width="${view}" height="${view}" fill="#FFFFFF"/><g fill="#1F1E1B">${cells.join("")}</g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}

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
  qrUploadUrl,
  perfReadout: _perfReadout,
  qrDisabled = false,
  onRefreshQr,
  onLocalFilePick,
  messages,
  asking = false,
  onAsk,
}: BoundedCompanionRailProps) {
  const [draft, setDraft] = useState("");
  const qrSrc = buildQrSvgDataUri(qrUploadUrl?.trim() || "https://aistudy.local/try");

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
              src={qrSrc}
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
