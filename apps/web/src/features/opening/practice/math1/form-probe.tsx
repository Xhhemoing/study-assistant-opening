"use client";

import { useState } from "react";

// Only called for the handout compiler's two-variable form exercise, never a blind retest.
export function evaluateDirection(prompt: string, xInput: string, yInput: string) {
  const parts = /q\(x,y\)\s*=\s*([1-9]\d?)?x(?:²|\^2)\s*([+−-])\s*(\d{1,2})xy\s*\+\s*([1-9]\d?)?y(?:²|\^2) over the reals/.exec(prompt);
  if (!parts || ![xInput, yInput].every(v => /^[-−]?\d{1,4}$/.test(v))) return null;
  const x = Number(xInput.replace("−", "-")), y = Number(yInput.replace("−", "-"));
  const xx = Number(parts[1] ?? 1) * x * x;
  const xy = (parts[2] === "+" ? 1 : -1) * Number(parts[3]) * x * y;
  const yy = Number(parts[4] ?? 1) * y * y;
  return { x, y, xx, xy, yy, value: xx + xy + yy };
}

export function FormProbe({ prompt, en }: { prompt: string; en: boolean }) {
  const [x, changeX] = useState("");
  const [y, changeY] = useState("");
  const point = evaluateDirection(prompt, x, y);
  return <details className="border-l-2 border-studio-pine pl-3 text-sm">
    <summary className="min-h-11 cursor-pointer py-3 font-medium text-studio-pine">
      {en ? "Try a direction" : "试一个方向，看看三个项各是多少"}
    </summary>
    <div className="flex flex-wrap items-center gap-3 pb-2">
      {(["x", "y"] as const).map(axis => <label key={axis} className="flex items-center gap-1">
        {axis} <input type="text" className="min-h-11 w-20 rounded-ctl border border-line bg-bg px-2 text-base tabular-nums"
          value={axis === "x" ? x : y} maxLength={5} onChange={e => (axis === "x" ? changeX : changeY)(e.target.value.trim())} />
      </label>)}
      <output className="break-words font-mono text-base tabular-nums">
        {point ? "q(" + point.x + ", " + point.y + ") = " + point.xx + (point.xy < 0 ? " − " : " + ") + Math.abs(point.xy) + " + " + point.yy + " = " + point.value :
          en ? "Enter integers from −9999 to 9999" : "请输入 −9999 到 9999 之间的整数"}
      </output>
    </div>
    {point && <p className="pb-2 text-text-2">{!point.x && !point.y
      ? en ? "Try a nonzero vector." : "零向量不能区分正定和半正定。换个非零方向试试。"
      : en ? "What does this example rule out?" : "这个例子能排除哪种判断？"}</p>}
  </details>;
}
