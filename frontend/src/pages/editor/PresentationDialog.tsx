import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Expand,
  FileText,
  Loader2,
  Play,
  Plus,
  X,
} from "lucide-react";
import {
  getSlides,
  isPresentationShortcut,
  moveSlide,
  updateSlideMetadata,
} from "./presentation";
import { ExportPdfDropdown } from "./ExportPdfDropdown";
import type { PdfExportLayout } from "./presentationPdf";
import { SlidePreview } from "./SlidePreview";
import type { PresentationScene } from "./presentationRendering";
import { SlideTemplatePicker } from "./SlideTemplatePicker";
import { insertSlideTemplate } from "./slideTemplates";
import { getPresentationStops, getRevealedElements } from "./slideReveals";

function readScene(api: ExcalidrawImperativeAPI): PresentationScene {
  const { viewBackgroundColor, theme } = api.getAppState();
  return {
    elements: api.getSceneElementsIncludingDeleted(),
    files: api.getFiles(),
    appState: { viewBackgroundColor, theme },
  };
}

export function PresentationDialog({
  api,
  canEdit,
  drawingName,
  onClose,
  onEditCanvas,
  startImmediately = false,
  initialSlideId = null,
}: {
  api: ExcalidrawImperativeAPI;
  canEdit: boolean;
  drawingName: string;
  onClose: () => void;
  onEditCanvas: () => void;
  startImmediately?: boolean;
  initialSlideId?: string | null;
}) {
  const [scene, setScene] = useState(() => readScene(api));
  const [selectedId, setSelectedId] = useState<string | null>(initialSlideId);
  const [playback, setPlayback] = useState<PresentationScene | null>(() =>
    startImmediately ? structuredClone(readScene(api)) : null,
  );
  const [position, setPosition] = useState(() => {
    const index = getSlides(scene.elements).findIndex(
      (slide) => slide.frame.id === initialSlideId,
    );
    return Math.max(
      0,
      getPresentationStops(scene.elements).findIndex(
        (stop) => stop.slideIndex === index,
      ),
    );
  });
  const [showNotes, setShowNotes] = useState(false);
  const [fullscreenMessage, setFullscreenMessage] = useState("");
  const [controlsVisible, setControlsVisible] = useState(true);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showPdfMenu, setShowPdfMenu] = useState(false);
  const [pdfProgress, setPdfProgress] = useState<{
    completed: number;
    total: number;
    unit: "slides" | "pages";
  } | null>(null);
  const [pdfError, setPdfError] = useState("");
  const pdfExport = useRef<AbortController | null>(null);
  const pdfTrigger = useRef<HTMLButtonElement>(null);
  const pdfMenu = useRef<HTMLDivElement>(null);
  const controlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const exitButton = useRef<HTMLButtonElement>(null);
  const slides = getSlides((playback || scene).elements);
  const stops = useMemo(
    () => getPresentationStops((playback || scene).elements),
    [playback, scene],
  );
  const stop = stops[position];
  const selectedIndex = Math.max(
    0,
    slides.findIndex((slide) => slide.frame.id === selectedId),
  );
  const index = playback ? (stop?.slideIndex ?? 0) : selectedIndex;
  const slide = slides[index];
  const previewScene = useMemo(() => {
    if (!playback) return scene;
    const current = getPresentationStops(playback.elements)[position];
    const frame = getSlides(playback.elements)[current?.slideIndex ?? 0]?.frame;
    return frame
      ? {
          ...playback,
          elements: getRevealedElements(
            playback.elements,
            frame.id,
            current?.step ?? 0,
          ),
        }
      : playback;
  }, [playback, scene, position]);
  const advance = () =>
    setPosition((current) => Math.min(stops.length - 1, current + 1));

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    controlsTimer.current = setTimeout(() => setControlsVisible(false), 2000);
  }, []);

  useEffect(
    () => () => {
      if (controlsTimer.current) clearTimeout(controlsTimer.current);
      pdfExport.current?.abort();
    },
    [],
  );

  useEffect(
    () =>
      api.onChange((elements, appState, files) => {
        setScene((current) => {
          // Pointer, selection and viewport updates do not change a slide.
          const unchanged =
            current.appState.theme === appState.theme &&
            current.appState.viewBackgroundColor ===
              appState.viewBackgroundColor &&
            current.elements.length === elements.length &&
            current.elements.every((element, i) => element === elements[i]) &&
            Object.keys(current.files).length === Object.keys(files).length &&
            Object.entries(current.files).every(
              ([id, file]) => file === files[id],
            );
          if (unchanged) return current;
          return {
            elements,
            appState: {
              viewBackgroundColor: appState.viewBackgroundColor,
              theme: appState.theme,
            },
            files,
          };
        });
      }),
    [api],
  );

  const leavePlayback = useCallback(() => {
    setPlayback(null);
    setShowNotes(false);
    setFullscreenMessage("");
    if (document.fullscreenElement === root.current)
      void document.exitFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    exitButton.current?.focus();
    return () => {
      previousFocus?.focus();
    };
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) leavePlayback();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, [leavePlayback]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!playback && isPresentationShortcut(event)) {
        const target =
          event.target instanceof HTMLElement ? event.target : null;
        if (
          !target?.closest(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
          )
        ) {
          event.preventDefault();
          event.stopImmediatePropagation();
          root.current
            ?.querySelector<HTMLButtonElement>("[data-start-presentation]")
            ?.click();
          return;
        }
      }
      if (event.key === "Tab") {
        if (showPdfMenu) setShowPdfMenu(false);
        revealControls();
        event.stopImmediatePropagation();
        const controls = root.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled):not([tabindex='-1']), textarea, [tabindex='0']",
        );
        if (!controls?.length) return;
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      // The mounted editor also listens globally; never let presentation keys edit it.
      event.stopImmediatePropagation();
      if (!playback && showPdfMenu) {
        if (event.key === "Escape") {
          event.preventDefault();
          setShowPdfMenu(false);
          pdfTrigger.current?.focus();
          return;
        }
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
          event.preventDefault();
          const items = Array.from(
            pdfMenu.current?.querySelectorAll<HTMLButtonElement>(
              "[role='menuitem']",
            ) || [],
          );
          if (!items.length) return;
          const currentIndex = items.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          const nextIndex =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? items.length - 1
                : (currentIndex +
                    (event.key === "ArrowDown" ? 1 : -1) +
                    items.length) %
                  items.length;
          items[nextIndex]?.focus();
          return;
        }
      }
      if (
        !playback &&
        !showPdfMenu &&
        event.key === "ArrowDown" &&
        document.activeElement === pdfTrigger.current &&
        !pdfTrigger.current?.disabled
      ) {
        event.preventDefault();
        setShowTemplates(false);
        setShowPdfMenu(true);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (playback) leavePlayback();
        else onClose();
        return;
      }
      if (!playback || event.ctrlKey || event.metaKey || event.altKey) return;
      const next = ["ArrowRight", "ArrowDown", "PageDown", " "].includes(
        event.key,
      );
      const previous = ["ArrowLeft", "ArrowUp", "PageUp"].includes(event.key);
      if (next || previous || event.key === "Home" || event.key === "End") {
        event.preventDefault();
        setPosition((current) =>
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? stops.length - 1
              : Math.max(
                  0,
                  Math.min(stops.length - 1, current + (next ? 1 : -1)),
                ),
        );
      } else if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        setShowNotes((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    leavePlayback,
    onClose,
    playback,
    stops.length,
    revealControls,
    showPdfMenu,
  ]);

  function requestFullscreen() {
    setFullscreenMessage("");
    if (!root.current?.requestFullscreen) {
      setFullscreenMessage(
        "Fullscreen is unavailable. Presenting in this window.",
      );
      return;
    }
    void root.current.requestFullscreen().catch(() => {
      setFullscreenMessage(
        "Fullscreen was blocked. Presenting in this window.",
      );
    });
  }

  function start() {
    setShowPdfMenu(false);
    // Excalidraw may mutate elements/files in place as remote changes arrive.
    const snapshot = structuredClone(readScene(api));
    setPlayback(snapshot);
    setPosition(
      Math.max(
        0,
        getPresentationStops(snapshot.elements).findIndex(
          (item) => item.slideIndex === selectedIndex,
        ),
      ),
    );
    setShowNotes(false);
    requestFullscreen();
    exitButton.current?.focus();
    revealControls();
  }

  function changeNotes(notes: string) {
    if (!canEdit || !slide) return;
    api.updateScene({
      elements: updateSlideMetadata(
        api.getSceneElementsIncludingDeleted(),
        new Map([[slide.frame.id, { notes }]]),
      ),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  }

  async function exportPdf(layout: PdfExportLayout) {
    if (pdfExport.current) return;
    setShowPdfMenu(false);
    const controller = new AbortController();
    pdfExport.current = controller;
    setPdfError("");
    try {
      const snapshot = structuredClone(readScene(api));
      const total =
        layout === "slides-builds"
          ? getPresentationStops(snapshot.elements).length
          : getSlides(snapshot.elements).length;
      const unit = layout === "slides-builds" ? "pages" : "slides";
      setPdfProgress({ completed: 0, total, unit });
      const { createPresentationPdf, getPdfDownloadFilename } = await import(
        "./presentationPdf"
      );
      const blob = await createPresentationPdf(
        snapshot,
        drawingName,
        controller.signal,
        (completed) => {
          if (!controller.signal.aborted)
            setPdfProgress({ completed, total, unit });
        },
        { layout },
      );
      controller.signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = getPdfDownloadFilename(drawingName, layout);
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Allow the browser to start the download before releasing the blob.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (!controller.signal.aborted) {
        setPdfError(
          error instanceof Error
            ? `PDF export failed: ${error.message}`
            : "PDF export failed. Please try again.",
        );
      }
    } finally {
      if (!controller.signal.aborted) setPdfProgress(null);
      pdfExport.current = null;
    }
  }

  return createPortal(
    <div
      ref={root}
      id="presentation-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={playback ? "Presentation playback" : "Presentation"}
      className={`fixed inset-0 z-[100] flex flex-col bg-white text-slate-900 dark:bg-neutral-950 dark:text-neutral-100 ${playback && !controlsVisible ? "cursor-none" : ""}`}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onPointerMove={playback ? revealControls : undefined}
      onTouchStart={playback ? revealControls : undefined}
    >
      <header
        data-testid="presentation-controls"
        onFocusCapture={playback ? revealControls : undefined}
        className={`flex shrink-0 items-center justify-between gap-3 px-4 py-3 ${playback ? `absolute inset-x-0 top-0 z-10 bg-white/95 shadow-sm transition-opacity dark:bg-neutral-950/95 ${controlsVisible ? "opacity-100" : "pointer-events-none opacity-0"}` : "relative z-20 border-b border-slate-200 dark:border-neutral-800"}`}
      >
        <div className="min-w-0">
          <h2 className="truncate font-semibold">
            {playback ? slide?.title : "Presentation"}
          </h2>
          <p className="truncate text-xs text-slate-500 dark:text-neutral-400">
            {drawingName}
            {playback
              ? ` · ${index + 1} / ${slides.length}`
              : ` · ${slides.length} slides`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!playback && (
            <ExportPdfDropdown
              open={showPdfMenu}
              disabled={!slide || !!pdfProgress}
              triggerRef={pdfTrigger}
              menuRef={pdfMenu}
              onOpenChange={(nextOpen) => {
                if (nextOpen) setShowTemplates(false);
                setShowPdfMenu(nextOpen);
              }}
              onSelect={(layout) => void exportPdf(layout)}
            />
          )}
          {!playback && canEdit && (
            <button
              className="ui-button-secondary gap-2 px-3"
              aria-expanded={showTemplates}
              onClick={() => {
                setShowPdfMenu(false);
                setShowTemplates(!showTemplates);
              }}
            >
              <Plus size={16} />
              Add slide
            </button>
          )}
          {playback ? (
            <>
              <button
                className="ui-toolbar-button"
                aria-label="Toggle speaker notes"
                title="Speaker notes (N) — visible on this screen"
                aria-pressed={showNotes}
                onClick={() => setShowNotes(!showNotes)}
              >
                <FileText size={20} />
              </button>
              <button
                className="ui-toolbar-button"
                aria-label="Enter fullscreen"
                onClick={requestFullscreen}
              >
                <Expand size={20} />
              </button>
            </>
          ) : (
            <button
              className="ui-button-primary gap-2 px-4"
              onClick={start}
              data-start-presentation
              aria-keyshortcuts="Meta+Enter Control+Enter Shift+Enter"
              title="Start from selected slide (Shift+Enter or Cmd/Ctrl+Enter)"
              disabled={!slide}
            >
              <Play size={16} />
              Present
            </button>
          )}
          <button
            ref={exitButton}
            className="ui-toolbar-button"
            aria-label={playback ? "Exit presentation" : "Close presentation"}
            onClick={playback ? leavePlayback : onClose}
          >
            <X size={20} />
          </button>
        </div>
        {!playback && (pdfProgress || pdfError) && (
          <div className="pointer-events-none absolute inset-x-4 top-full z-20 mt-2 flex justify-end">
            {pdfProgress ? (
              <p
                role="status"
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-lg dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
              >
                <Loader2 size={15} className="shrink-0 animate-spin" />
                <span>
                  Exporting PDF… {pdfProgress.completed} / {pdfProgress.total}{" "}
                  {pdfProgress.unit}
                </span>
              </p>
            ) : (
              <div
                role="alert"
                className="pointer-events-auto flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 shadow-lg dark:border-red-800 dark:bg-red-950 dark:text-red-200"
              >
                <span>{pdfError}</span>
                <button
                  type="button"
                  onClick={() => setPdfError("")}
                  aria-label="Dismiss PDF error"
                  className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900"
                >
                  <X size={14} />
                </button>
              </div>
            )}
          </div>
        )}
      </header>
      {!playback && canEdit && showTemplates && (
        <SlideTemplatePicker
          onSelect={(template) => {
            insertSlideTemplate(api, template);
            onClose();
            onEditCanvas();
          }}
        />
      )}
      {fullscreenMessage && (
        <p
          role="status"
          className="absolute top-20 left-4 right-4 z-10 rounded-lg bg-white p-3 text-sm text-slate-900"
        >
          {fullscreenMessage}
        </p>
      )}
      {!slide ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          <h3 className="text-xl font-semibold">Turn frames into slides</h3>
          <p className="max-w-md text-slate-500 dark:text-neutral-400">
            Use the Frame tool (F) to draw a frame around each slide on your
            canvas. Return here to arrange slides, add notes, and present.
          </p>
          <button
            className="ui-button-primary px-4"
            onClick={() => {
              onClose();
              if (canEdit) api.setActiveTool({ type: "frame" });
            }}
          >
            {canEdit ? "Create a frame" : "Back to drawing"}
          </button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {!playback && (
            <aside
              className="max-h-44 w-full shrink-0 overflow-auto border-b border-slate-200 p-3 sm:max-h-none sm:w-64 sm:border-b-0 sm:border-r dark:border-neutral-800"
              aria-label="Slides"
            >
              <p className="mb-3 text-xs text-slate-500">
                Each frame is a slide. Reordering arranges frames in a
                horizontal row on the canvas.
              </p>
              <ol className="space-y-2">
                {slides.map((item, i) => (
                  <li
                    key={item.frame.id}
                    className={`flex items-center rounded-lg border ${i === index ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40" : "border-slate-200 dark:border-neutral-800"}`}
                  >
                    <button
                      className="min-w-0 flex-1 truncate p-3 text-left text-sm"
                      aria-current={i === index ? "step" : undefined}
                      onClick={() => setSelectedId(item.frame.id)}
                    >
                      {i + 1}. {item.title}
                    </button>
                    {canEdit && (
                      <div className="flex shrink-0 pr-1">
                        {([-1, 1] as const).map((direction) => (
                          <button
                            key={direction}
                            className="rounded p-1 hover:bg-slate-200 disabled:opacity-25 dark:hover:bg-neutral-700"
                            aria-label={`Move ${item.title} ${direction === -1 ? "up" : "down"}`}
                            disabled={
                              direction === -1
                                ? i === 0
                                : i === slides.length - 1
                            }
                            onClick={() => {
                              setSelectedId(item.frame.id);
                              api.updateScene({
                                elements: moveSlide(
                                  api.getSceneElementsIncludingDeleted(),
                                  item.frame.id,
                                  direction,
                                ),
                                captureUpdate: CaptureUpdateAction.IMMEDIATELY,
                              });
                            }}
                          >
                            {direction === -1 ? (
                              <ArrowUp size={16} />
                            ) : (
                              <ArrowDown size={16} />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </aside>
          )}
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              className={`min-h-0 flex-1 bg-neutral-900 ${playback ? "" : "p-3 sm:p-6"}`}
              data-testid="presentation-slide"
              onClick={playback ? advance : undefined}
            >
              <SlidePreview
                key={playback ? "playback" : "setup"}
                scene={previewScene}
                slide={slide}
              />
            </div>
            {(!playback || showNotes) && (
              <section
                className={`max-h-[35vh] shrink-0 overflow-auto border-t border-slate-200 p-4 dark:border-neutral-800 ${playback ? "pb-20" : ""}`}
              >
                <label
                  htmlFor="slide-notes"
                  className="mb-2 block text-sm font-semibold"
                >
                  Speaker notes
                </label>
                {playback ? (
                  <p className="whitespace-pre-wrap text-sm">
                    {slide.notes || "No notes for this slide."}
                  </p>
                ) : (
                  <>
                    <textarea
                      id="slide-notes"
                      value={slide.notes}
                      readOnly={!canEdit}
                      maxLength={20000}
                      onChange={(event) => changeNotes(event.target.value)}
                      placeholder={
                        canEdit
                          ? "Add talking points for this slide…"
                          : "No notes for this slide."
                      }
                      className="h-24 w-full resize-y rounded-lg border border-slate-300 bg-transparent p-3 text-sm focus:outline-indigo-500 dark:border-neutral-700"
                    />
                    <p className="mt-1 text-xs text-slate-500 dark:text-neutral-400">
                      {canEdit
                        ? "Notes save with the drawing and are visible to everyone with access. "
                        : ""}
                      Hidden during playback unless you show them on this
                      screen.
                    </p>
                  </>
                )}
              </section>
            )}
            {playback && (
              <footer
                onFocusCapture={revealControls}
                className={`absolute inset-x-0 bottom-0 z-10 flex items-center justify-between gap-2 bg-white/95 px-4 py-3 transition-opacity dark:bg-neutral-950/95 ${controlsVisible ? "opacity-100" : "pointer-events-none opacity-0"}`}
              >
                <span className="text-xs text-slate-500 dark:text-neutral-400">
                  Click or ← → to navigate · Esc to exit
                </span>
                <div className="flex items-center gap-3">
                  <button
                    className="ui-toolbar-button"
                    aria-label="Previous slide"
                    disabled={position === 0}
                    onClick={() =>
                      setPosition((current) => Math.max(0, current - 1))
                    }
                  >
                    <ChevronLeft size={20} />
                  </button>
                  <span
                    aria-live="polite"
                    className="whitespace-nowrap text-sm"
                  >
                    {index + 1} / {slides.length}
                    {!!stop?.revealCount && (
                      <span
                        className="ml-2 text-xs text-slate-500"
                        data-testid="reveal-progress"
                      >
                        Reveal {stop.revealIndex} / {stop.revealCount}
                      </span>
                    )}
                  </span>
                  <button
                    className="ui-toolbar-button"
                    aria-label="Next slide"
                    disabled={position === stops.length - 1}
                    onClick={advance}
                  >
                    <ChevronRight size={20} />
                  </button>
                </div>
              </footer>
            )}
          </main>
        </div>
      )}
    </div>,
    document.body,
  );
}
