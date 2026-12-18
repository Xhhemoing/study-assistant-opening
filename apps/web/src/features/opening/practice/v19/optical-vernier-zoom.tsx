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
    <nav aria-label="学习视图切换（今日、关联、精学、原书）" className="hidden items-center gap-3 md:flex">
      <div className="inline-flex shrink-0 items-center gap-0.5">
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
              className={`min-h-8 shrink-0 whitespace-nowrap px-2 text-cap transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring lg:px-2.5 ${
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

      {/* Custom Precision View Vernier Track (purely navigates Today -> Graph -> Study -> Source, NOT difficulty!) */}
      <div className="flex shrink-0 items-center gap-1.5" title="左右拖动：在今日、关联、精学、原书视图间平滑切换">
        <span aria-hidden="true" className="hidden shrink-0 whitespace-nowrap text-micro text-text-2 xl:inline">
          视图
        </span>
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          data-testid="optical-zoom-slider"
          data-dragging={dragging ? "true" : "false"}
          aria-label="在今日、关联、精学、原书视图间切换"
          aria-valuemin={0.05}
          aria-valuemax={1}
          aria-valuenow={zoom}
          aria-valuetext={`${lens === "Z2_LIVING_BOOK" ? (zoom >= 0.68 ? "精学·标准推导" : "精学·直觉要点") : V19_ZOOM_STOPS.find(s => s.id === lens)?.label ?? "今日"}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => setDragging(false)}
          onKeyDown={handleKeyDown}
          className="v19-vernier-track w-20 rounded-ctl focus-visible:outline-2 focus-visible:outline-focus-ring lg:w-24"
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
      </div>
    </nav>
  );
}
