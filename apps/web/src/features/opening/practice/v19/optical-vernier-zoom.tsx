"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { clampStageZoom, V19_ZOOM_STOPS, type ZoomLens } from "./stage-types";

const DETENTS = [0.15, 0.4, 0.62, 0.76, 0.95] as const;
const TICKS = Array.from({ length: 21 }, (_, idx) => 0.05 + (idx / 20) * 0.95);

function applyMagneticDetent(raw: number, radius = 0.028): number {
  for (const d of DETENTS) {
    const delta = raw - d;
    if (Math.abs(delta) < radius) {
      const t = delta / radius;
      return d + Math.sign(t) * Math.pow(Math.abs(t), 2.2) * radius;
    }
  }
  return raw;
}

export type OpticalVernierZoomBarProps = {
  zoom: number;
  lens: ZoomLens;
  onUserSetZoom: (zoom: number) => void;
};

/**
 * V20 Leica-Inspired Precision Optical Vernier Zoom Rail:
 * - Zero ugly native <input type="range"> chrome, zero stacked pill clutter.
 * - Full keyboard slider ARIA (`role="slider"`, ArrowLeft/Right, Home/End) + pointer scrub with magnetic detents.
 * - Exposes Z2 skeleton (0.62) and full detail (0.76) smoothly along one continuous focal axis.
 */
export function OpticalVernierZoomBar({ zoom, lens, onUserSetZoom }: OpticalVernierZoomBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  function zoomFromClientX(clientX: number): number {
    const el = trackRef.current;
    if (!el) return zoom;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return zoom;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const raw = 0.05 + ratio * 0.95;
    return clampStageZoom(applyMagneticDetent(raw));
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    onUserSetZoom(zoomFromClientX(e.clientX));
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    onUserSetZoom(zoomFromClientX(e.clientX));
  }

  function handlePointerUp(e: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    setDragging(false);
    const landed = zoomFromClientX(e.clientX);
    for (const d of DETENTS) {
      if (Math.abs(landed - d) <= 0.025) {
        onUserSetZoom(d);
        return;
      }
    }
    onUserSetZoom(landed);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      onUserSetZoom(clampStageZoom(zoom + 0.06));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      onUserSetZoom(clampStageZoom(zoom - 0.06));
    } else if (e.key === "Home") {
      e.preventDefault();
      onUserSetZoom(0.15);
    } else if (e.key === "End") {
      e.preventDefault();
      onUserSetZoom(0.95);
    }
  }

  const pct = Math.max(0, Math.min(100, ((zoom - 0.05) / 0.95) * 100));

  return (
    <nav aria-label="学习深度切换（由浅入深）" className="hidden items-center gap-3 md:flex">
      <div className="inline-flex items-center gap-0.5">
        {V19_ZOOM_STOPS.map(stop => {
          const active = lens === stop.id;
          return (
            <button
              key={stop.id}
              type="button"
              data-testid={`zoom-stop-${stop.id}`}
              title={stop.hint}
              aria-current={active ? "page" : undefined}
              onClick={() => onUserSetZoom(stop.snapZoom)}
              className={`min-h-8 px-2.5 text-cap transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                active
                  ? "border-b-2 border-b-studio-pine font-semibold text-studio-pine"
                  : "border-b-2 border-b-transparent text-text-2 hover:text-text"
              }`}
            >
              {stop.label}
            </button>
          );
        })}
      </div>

      {/* Custom Precision Vernier Track with Clear Shallow -> Deep Cue */}
      <div className="flex items-center gap-1.5" title="左右拖动：同一个知识点由浅入深切换">
        <span aria-hidden="true" className="hidden text-micro text-text-3 lg:inline">
          浅
        </span>
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          data-testid="optical-zoom-slider"
          data-dragging={dragging ? "true" : "false"}
          aria-label="由浅入深调节当前知识点的学习深度"
          aria-valuemin={0.05}
          aria-valuemax={1}
          aria-valuenow={zoom}
          aria-valuetext={`${lens === "Z2_LIVING_BOOK" ? (zoom >= 0.68 ? "精学·完整推导" : "精学·只看要点") : V19_ZOOM_STOPS.find(s => s.id === lens)?.label ?? "今日"}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => setDragging(false)}
          onKeyDown={handleKeyDown}
          className="v19-vernier-track w-20 rounded-ctl focus-visible:outline-2 focus-visible:outline-focus-ring lg:w-28"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line-strong"
          />
          {TICKS.map((tick, idx) => {
            const isMajor = idx % 5 === 0;
            const isZ2Split = Math.abs(tick - 0.68) < 0.03;
            const leftPct = ((tick - 0.05) / 0.95) * 100;
            return (
              <span
                key={idx}
                aria-hidden="true"
                style={{ left: `${leftPct}%` }}
                className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 ${
                  isZ2Split
                    ? "h-2.5 w-[1.5px] bg-studio-pine/70"
                    : isMajor
                      ? "h-2.5 w-px bg-line-strong"
                      : "h-1.5 w-px bg-line"
                }`}
              />
            );
          })}
          <span
            aria-hidden="true"
            style={{ left: `${pct}%` }}
            className="v19-vernier-needle pointer-events-none"
          />
        </div>
        <span aria-hidden="true" className="hidden text-micro text-text-3 lg:inline">
          深
        </span>
      </div>
    </nav>
  );
}
