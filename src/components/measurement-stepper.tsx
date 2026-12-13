"use client";
import { useId, useRef } from "react";
import { stepMeasurement } from "@/lib/exam-entry";
export function MeasurementStepper({
  label,
  value,
  onChange,
  increment,
  unit,
  min,
  max,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  increment: string;
  unit: string;
  min?: number;
  max?: number;
}) {
  const hint = useId(),
    input = useRef<HTMLInputElement>(null);
  const up = stepMeasurement(value, increment, 1, min, max),
    down = stepMeasurement(value, increment, -1, min, max);
  const numeric =
    value.trim() && Number.isFinite(Number(value.replace("−", "-")))
      ? Number(value.replace("−", "-"))
      : undefined;
  function change(direction: 1 | -1) {
    const next = direction === 1 ? up : down;
    if (next !== null) onChange(next);
    input.current?.focus({ preventScroll: true });
  }
  return (
    <div className="measurement-stepper">
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Decrease ${label} by ${increment} ${unit}`}
        disabled={down === null || down === value}
        onClick={() => change(-1)}
      >
        −
      </button>
      <input
        ref={input}
        data-measurement-input="true"
        role={numeric === undefined ? "textbox" : "spinbutton"}
        aria-label={label}
        aria-valuenow={numeric}
        aria-valuetext={value || "Not documented"}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-describedby={hint}
        inputMode="decimal"
        value={value}
        placeholder="—"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey
          )
            return;
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            change(event.key === "ArrowUp" ? 1 : -1);
          }
        }}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Increase ${label} by ${increment} ${unit}`}
        disabled={up === null || up === value}
        onClick={() => change(1)}
      >
        +
      </button>
      <span id={hint} className="sr-only">
        {increment} {unit} per step. Type a numeric value to enable stepping. Unknown and Not
        assessed remain text entries.
      </span>
    </div>
  );
}
