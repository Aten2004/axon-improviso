"use client";

import React, { useEffect, useState, useCallback, useRef } from "react";
import { usePathname } from "next/navigation";
import { useTour } from "./TourProvider";

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export default function SpotlightTour() {
  const pathname = usePathname();
  const { currentStep, currentStepIndex, totalSteps, nextStep, prevStep, skipTour } = useTour();

  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState({ width: 1280, height: 720 });
  const hasScrolledRef = useRef(false);

  const updatePosition = useCallback(() => {
    setViewport((prev) =>
      prev.width === window.innerWidth && prev.height === window.innerHeight
        ? prev
        : { width: window.innerWidth, height: window.innerHeight }
    );

    if (!currentStep?.target) {
      setTargetRect(null);
      return;
    }

    const el = document.querySelector(`[data-tour="${currentStep.target}"]`) as HTMLElement | null;
    if (!el) {
      setTargetRect(null);
      return;
    }

    const rect = el.getBoundingClientRect();

    // เลื่อนจอหา element แค่ครั้งแรกต่อสเต็ป (กันอาการจอเด้งสู้มือผู้ใช้)
    if (!hasScrolledRef.current && (rect.top < 80 || rect.bottom > window.innerHeight - 80)) {
      hasScrolledRef.current = true;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }

    // อัปเดตพิกัดเฉพาะตอนตำแหน่งหรือขนาดเปลี่ยนจริง (รองรับ Layout Shift หลังโหลดข้อมูล)
    setTargetRect((prev) => {
      if (
        prev &&
        Math.abs(prev.top - rect.top) < 1 &&
        Math.abs(prev.left - rect.left) < 1 &&
        Math.abs(prev.width - rect.width) < 1 &&
        Math.abs(prev.height - rect.height) < 1
      ) {
        return prev;
      }
      return {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      };
    });
  }, [currentStep]);

  useEffect(() => {
    hasScrolledRef.current = false;

    if (!currentStep || pathname !== currentStep.path) {
      setTargetRect(null);
      return;
    }

    updatePosition();

    // เช็กพิกัดต่อเนื่องทุก 150ms ระหว่างเปิดทัวร์ เพื่อให้กรอบขยับตามทันทีเมื่อข้อมูลโหลดเสร็จ
    const timer = setInterval(updatePosition, 150);

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    return () => {
      clearInterval(timer);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [currentStep, pathname, updatePosition]);

  if (!currentStep) return null;

  const pad = 8;
  const tooltipWidth = Math.min(380, viewport.width - 24);
  const isLastStep = currentStepIndex === totalSteps - 1;

  const getTooltipStyle = (): React.CSSProperties => {
    if (!targetRect) {
      return {
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        width: tooltipWidth,
      };
    }

    const spaceBelow = viewport.height - (targetRect.top + targetRect.height);
    const spaceAbove = targetRect.top;
    const estimatedHeight = 270;

    let top = targetRect.top + targetRect.height + pad + 12;
    if (spaceBelow < estimatedHeight && spaceAbove > estimatedHeight) {
      top = targetRect.top - pad - estimatedHeight - 12;
    } else if (spaceBelow < estimatedHeight && spaceAbove <= estimatedHeight) {
      top = Math.max(16, (viewport.height - estimatedHeight) / 2);
    }

    const idealLeft = targetRect.left + targetRect.width / 2 - tooltipWidth / 2;
    const left = Math.max(12, Math.min(idealLeft, viewport.width - tooltipWidth - 12));

    return {
      top,
      left,
      width: tooltipWidth,
    };
  };

  return (
    <div className="fixed inset-0 z-[9999] pointer-events-auto">
      {!targetRect ? (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-[1px] transition-opacity duration-300" />
      ) : (
        <div
          className="fixed rounded-xl border-2 border-cyan-400/90 transition-all duration-300 pointer-events-none"
          style={{
            top: targetRect.top - pad,
            left: targetRect.left - pad,
            width: targetRect.width + pad * 2,
            height: targetRect.height + pad * 2,
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.78), 0 0 24px rgba(34, 211, 238, 0.45)",
          }}
        />
      )}

      <div
        className="fixed z-[10000] rounded-2xl border border-zinc-700/80 bg-zinc-900/95 p-5 text-zinc-100 shadow-2xl transition-all duration-300"
        style={getTooltipStyle()}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 text-xs font-medium text-cyan-300">
            {currentStep.pageLabel}
          </span>
          <span className="text-xs text-zinc-400">
            {currentStepIndex + 1} / {totalSteps}
          </span>
        </div>

        <h3 className="mb-1.5 text-base font-semibold text-white">{currentStep.title}</h3>
        <p className="mb-5 text-sm leading-relaxed text-zinc-300 whitespace-pre-line">{currentStep.description}</p>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={skipTour}
            className="text-xs font-medium text-zinc-400 hover:text-zinc-200 transition-colors px-2 py-1.5"
          >
            ข้าม
          </button>

          <div className="flex items-center gap-2">
            {currentStepIndex > 0 && (
              <button
                type="button"
                onClick={prevStep}
                className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 transition-colors"
              >
                ย้อนกลับ
              </button>
            )}
            <button
              type="button"
              onClick={nextStep}
              className="rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-cyan-400 transition-colors"
            >
              {isLastStep ? "เสร็จสิ้น" : "ถัดไป"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}