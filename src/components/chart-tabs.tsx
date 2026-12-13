"use client";

import { useId, useRef, useState, type ReactNode } from "react";

export function ChartTabs({
  sections,
  label = "Patient records",
}: {
  label?: string;
  sections: { id: string; label: string; count?: number; lazy?: boolean; content: ReactNode }[];
}) {
  const prefix = useId();
  const [active, setActive] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <div className="chart-records">
      <div className="chart-tabs no-print" role="tablist" aria-label={label}>
        {sections.map((section, index) => (
          <button
            key={section.id}
            ref={(element) => {
              buttons.current[index] = element;
            }}
            type="button"
            role="tab"
            id={`${prefix}-${section.id}-tab`}
            aria-controls={`${prefix}-${section.id}-panel`}
            aria-selected={index === active}
            tabIndex={index === active ? 0 : -1}
            onClick={() => setActive(index)}
            onKeyDown={(event) => {
              let next = index;
              if (event.key === "ArrowRight") next = (index + 1) % sections.length;
              else if (event.key === "ArrowLeft")
                next = (index + sections.length - 1) % sections.length;
              else if (event.key === "Home") next = 0;
              else if (event.key === "End") next = sections.length - 1;
              else return;
              event.preventDefault();
              setActive(next);
              buttons.current[next]?.focus();
            }}
          >
            {section.label}
            {section.count !== undefined && <span aria-hidden="true">{section.count}</span>}
          </button>
        ))}
      </div>
      {sections.map((section, index) => (
        <section
          className="chart-panel"
          key={section.id}
          role="tabpanel"
          id={`${prefix}-${section.id}-panel`}
          aria-labelledby={`${prefix}-${section.id}-tab`}
          hidden={index !== active}
          tabIndex={0}
        >
          {(!section.lazy || index === active) && section.content}
        </section>
      ))}
    </div>
  );
}
