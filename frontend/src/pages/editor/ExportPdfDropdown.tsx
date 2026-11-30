import { useEffect, useId, useRef, type RefObject } from "react";
import { ChevronDown, Download } from "lucide-react";
import type { PdfExportLayout } from "./presentationPdf";

const PDF_EXPORT_OPTIONS: ReadonlyArray<{
  id: PdfExportLayout;
  label: string;
  description: string;
}> = [
  {
    id: "slides",
    label: "Slides",
    description: "One slide per page at full size, with all reveals visible",
  },
  {
    id: "slides-builds",
    label: "Slides (with builds)",
    description: "One page per reveal step, matching click-through playback",
  },
  {
    id: "notes-6up",
    label: "Note sheet (6 per page)",
    description: "Six small slides per Letter page with speaker notes below",
  },
];

function PdfLayoutIcon({ layout }: { layout: PdfExportLayout }) {
  if (layout === "slides") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 40 28"
        className="h-7 w-10 shrink-0 text-indigo-500 dark:text-indigo-400"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <rect x="2" y="2" width="36" height="24" rx="3" />
        <path d="M8 9h16" strokeWidth="2.2" />
        <path d="M8 15h24M8 19h18" opacity=".5" />
      </svg>
    );
  }

  if (layout === "slides-builds") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 40 28"
        className="h-7 w-10 shrink-0 text-indigo-500 dark:text-indigo-400"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      >
        <path d="M7 5V4a2 2 0 0 1 2-2h27a2 2 0 0 1 2 2v17a2 2 0 0 1-2 2h-1" opacity=".45" />
        <rect x="2" y="6" width="31" height="20" rx="2.5" />
        <path d="M7 12h13" strokeWidth="2" />
        <path d="M7 17h18" opacity=".6" />
        <path d="M7 21h12" strokeDasharray="2.5 2" opacity=".7" />
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 40 28"
      className="h-7 w-10 shrink-0 text-indigo-500 dark:text-indigo-400"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
    >
      <rect x="10" y="1" width="20" height="26" rx="2" />
      {[4.5, 12, 19.5].map((y) =>
        [12.5, 21].map((x) => (
          <g key={`${x}-${y}`}>
            <rect x={x} y={y} width="6.5" height="3.5" rx="0.5" />
            <path d={`M${x} ${y + 5.2}h6.5`} strokeWidth="1" opacity=".55" />
          </g>
        )),
      )}
    </svg>
  );
}

export function ExportPdfDropdown({
  open,
  disabled,
  triggerRef,
  menuRef,
  onOpenChange,
  onSelect,
}: {
  open: boolean;
  disabled: boolean;
  triggerRef: RefObject<HTMLButtonElement>;
  menuRef: RefObject<HTMLDivElement>;
  onOpenChange: (open: boolean) => void;
  onSelect: (layout: PdfExportLayout) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open || disabled) return;
    menuRef.current
      ?.querySelector<HTMLButtonElement>("[role='menuitem']")
      ?.focus();
    const handlePointerDown = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) {
        onOpenChange(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", handlePointerDown, true);
  }, [open, disabled, menuRef, onOpenChange]);

  const menuOpen = open && !disabled;

  return (
    <div ref={container} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        className={`ui-button-secondary gap-2 px-3 ${menuOpen ? "bg-indigo-50 dark:bg-neutral-700" : ""}`}
        onClick={() => onOpenChange(!open)}
        disabled={disabled}
        aria-label="Export PDF"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        title="Export PDF as slides, build steps, or a 6-up note sheet"
      >
        <Download size={16} />
        <span className="hidden sm:inline">Export PDF</span>
        <ChevronDown
          size={14}
          className={`text-slate-400 transition-transform ${menuOpen ? "rotate-180" : ""}`}
        />
      </button>
      {menuOpen && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Export PDF format"
          className="ui-menu absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)]"
        >
          <div className="px-3 pb-2 pt-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-neutral-500">
            PDF format
          </div>
          {PDF_EXPORT_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="menuitem"
              aria-label={option.label}
              tabIndex={-1}
              className="ui-menu-item gap-3 p-3 focus:outline-none focus-visible:bg-indigo-50 focus-visible:text-indigo-600 dark:focus-visible:bg-neutral-800 dark:focus-visible:text-indigo-400"
              onClick={() => {
                onOpenChange(false);
                onSelect(option.id);
              }}
            >
              <PdfLayoutIcon layout={option.id} />
              <span className="min-w-0">
                <span className="block font-semibold">{option.label}</span>
                <span className="mt-0.5 block text-xs font-normal leading-relaxed text-slate-400 dark:text-neutral-500">
                  {option.description}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
