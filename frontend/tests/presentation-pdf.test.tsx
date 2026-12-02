import { describe, expect, it, vi } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import {
  NOTE_SHEET,
  createPresentationPdf,
  fitRectInBox,
  getNoteSheetCellRect,
  getPdfDownloadFilename,
  layoutNoteText,
  truncateSingleLine,
  type SlidePngRenderer,
} from "../src/pages/editor/presentationPdf";
import type { PresentationScene } from "../src/pages/editor/presentationRendering";

vi.mock("@excalidraw/excalidraw", () => ({
  exportToSvg: vi.fn(),
  exportToCanvas: vi.fn(),
  newElementWith: (
    element: ExcalidrawElement,
    updates: Partial<ExcalidrawElement>,
  ) => ({ ...element, ...updates, version: element.version + 1 }),
}));

// Minimal valid 1x1 red PNG.
const RED_PNG_BYTES = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

function makeFrame(
  id: string,
  extra: Record<string, unknown> = {},
): ExcalidrawElement {
  return {
    id,
    type: "frame",
    x: 0,
    y: 0,
    width: 640,
    height: 360,
    name: id,
    version: 1,
    isDeleted: false,
    ...extra,
  } as unknown as ExcalidrawElement;
}

function makeScene(elements: ExcalidrawElement[]): PresentationScene {
  return {
    elements,
    files: {},
    appState: { viewBackgroundColor: "#ffffff", theme: "light" },
  };
}

const mockRenderSlide: SlidePngRenderer = async () => RED_PNG_BYTES;

describe("presentation PDF helpers", () => {
  it("builds download filenames for slides, builds, and note sheets", () => {
    expect(getPdfDownloadFilename("Quarterly Review", "slides")).toBe(
      "Quarterly Review.pdf",
    );
    expect(getPdfDownloadFilename("Quarterly Review", "slides-builds")).toBe(
      "Quarterly Review - Builds.pdf",
    );
    expect(getPdfDownloadFilename("Quarterly Review", "notes-6up")).toBe(
      "Quarterly Review - Notes.pdf",
    );
    expect(getPdfDownloadFilename("   ", "slides")).toBe("Presentation.pdf");
    expect(getPdfDownloadFilename("   ", "slides-builds")).toBe(
      "Presentation - Builds.pdf",
    );
    expect(getPdfDownloadFilename("   ", "notes-6up")).toBe(
      "Presentation - Notes.pdf",
    );
  });

  it("places all 6 note-sheet cells inside US Letter margins without overlap", () => {
    const rects = Array.from({ length: 6 }, (_, index) =>
      getNoteSheetCellRect(index),
    );
    for (const rect of rects) {
      expect(rect.cell.x).toBeGreaterThanOrEqual(NOTE_SHEET.marginX);
      expect(rect.cell.x + rect.cell.width).toBeLessThanOrEqual(
        NOTE_SHEET.pageWidth - NOTE_SHEET.marginX,
      );
      expect(rect.cell.y).toBeGreaterThanOrEqual(NOTE_SHEET.marginBottom);
      expect(rect.cell.y + rect.cell.height).toBeLessThanOrEqual(
        NOTE_SHEET.gridTopY,
      );
      // Title above thumbnail, notes below thumbnail.
      expect(rect.titleY).toBeGreaterThan(
        rect.thumbnail.y + rect.thumbnail.height,
      );
      expect(rect.thumbnail.y).toBeGreaterThan(
        rect.notes.y + rect.notes.height,
      );
      expect(rect.notes.height).toBeGreaterThan(60);
    }

    // Verify no two cells overlap.
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].cell;
        const b = rects[j].cell;
        const overlapsX = a.x < b.x + b.width && a.x + a.width > b.x;
        const overlapsY = a.y < b.y + b.height && a.y + a.height > b.y;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }
  });

  it("fits frames inside thumbnail slots while preserving aspect ratios", () => {
    const box = { x: 36, y: 500, width: 261, height: 118 };

    const wide = fitRectInBox(640, 360, box);
    expect(wide.height).toBeCloseTo(118, 5);
    expect(wide.width / wide.height).toBeCloseTo(640 / 360, 5);
    expect(wide.x).toBeGreaterThan(box.x);

    const tall = fitRectInBox(240, 400, box);
    expect(tall.height).toBeCloseTo(118, 5);
    expect(tall.width / tall.height).toBeCloseTo(240 / 400, 5);
    expect(tall.x).toBeCloseTo(box.x + (box.width - tall.width) / 2, 5);

    const ultrawide = fitRectInBox(1000, 200, box);
    expect(ultrawide.width).toBeCloseTo(261, 5);
    expect(ultrawide.width / ultrawide.height).toBeCloseTo(5, 5);
    expect(ultrawide.y).toBeCloseTo(
      box.y + (box.height - ultrawide.height) / 2,
      5,
    );
  });

  it("handles note wrapping, font shrinking, and ellipsis truncation cleanly", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const measure = (value: string, size: number) =>
      font.widthOfTextAtSize(value, size);
    const { notes: notesBox } = getNoteSheetCellRect(0);

    const empty = layoutNoteText(
      "   \n\n  ",
      notesBox.width,
      notesBox.height,
      measure,
    );
    expect(empty.lines).toEqual([]);
    expect(empty.truncated).toBe(false);

    const short = layoutNoteText(
      "Opening point.\n\nSecond paragraph.",
      notesBox.width,
      notesBox.height,
      measure,
    );
    expect(short.fontSize).toBe(NOTE_SHEET.noteFontSizes[0]);
    expect(short.truncated).toBe(false);
    expect(short.lines).toEqual(["Opening point.", "", "Second paragraph."]);

    // Medium notes: too many lines for 9pt, but fits cleanly when shrunk.
    const mediumLines = Array.from(
      { length: 9 },
      (_, i) => `Talking point ${i + 1} with a concise reminder.`,
    ).join("\n");
    const medium = layoutNoteText(
      mediumLines,
      notesBox.width,
      notesBox.height,
      measure,
    );
    expect(medium.fontSize).toBeLessThan(NOTE_SHEET.noteFontSizes[0]);
    expect(medium.truncated).toBe(false);
    expect(medium.lines).toHaveLength(9);

    // Very long notes: shrinks to minimum size and truncates with an ellipsis.
    const longNotes = Array.from(
      { length: 40 },
      (_, i) =>
        `Detailed talking point number ${i + 1} covering architecture, deployment, and metrics.`,
    ).join(" ");
    const longLayout = layoutNoteText(
      longNotes,
      notesBox.width,
      notesBox.height,
      measure,
    );
    expect(longLayout.fontSize).toBe(
      NOTE_SHEET.noteFontSizes[NOTE_SHEET.noteFontSizes.length - 1],
    );
    expect(longLayout.truncated).toBe(true);
    expect(longLayout.lines.at(-1)?.endsWith("\u2026")).toBe(true);
    for (const line of longLayout.lines) {
      expect(measure(line, longLayout.fontSize)).toBeLessThanOrEqual(
        notesBox.width + 0.01,
      );
    }

    // Long unbroken URL breaks cleanly without exceeding cell width.
    const longUrl = `https://example.com/${"segment/".repeat(20)}end`;
    const urlLayout = layoutNoteText(
      longUrl,
      notesBox.width,
      notesBox.height,
      measure,
    );
    expect(urlLayout.lines.length).toBeGreaterThan(1);
    for (const line of urlLayout.lines) {
      expect(measure(line, urlLayout.fontSize)).toBeLessThanOrEqual(
        notesBox.width + 0.01,
      );
    }
  });

  it("truncates long single-line titles cleanly", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.HelveticaBold);
    const measure = (value: string) => font.widthOfTextAtSize(value, 8);

    expect(truncateSingleLine("Short title", 200, measure)).toBe("Short title");
    const longTitle =
      "A very long slide title that will definitely exceed a narrow single line budget";
    const truncated = truncateSingleLine(longTitle, 120, measure);
    expect(truncated.endsWith("\u2026")).toBe(true);
    expect(measure(truncated)).toBeLessThanOrEqual(120 + 0.01);
  });
});

describe("createPresentationPdf", () => {
  it("exports traditional slides with one page per slide matching frame sizes", async () => {
    const scene = makeScene([
      makeFrame("second", {
        width: 640,
        height: 360,
        customData: { excalidashPresentation: { order: 1 } },
      }),
      makeFrame("first", {
        width: 240,
        height: 400,
        customData: { excalidashPresentation: { order: 0 } },
      }),
    ]);
    const progress: number[] = [];
    const blob = await createPresentationPdf(
      scene,
      "Slide Deck",
      new AbortController().signal,
      (completed) => progress.push(completed),
      { layout: "slides", renderSlide: mockRenderSlide },
    );

    expect(progress).toEqual([1, 2]);
    const pdf = await PDFDocument.load(await blob.arrayBuffer());
    expect(pdf.getTitle()).toBe("Slide Deck");
    expect(pdf.getPageCount()).toBe(2);
    expect(pdf.getPage(0).getSize()).toEqual({ width: 240, height: 400 });
    expect(pdf.getPage(1).getSize()).toEqual({ width: 640, height: 360 });
  });

  it("exports one page per reveal build step in slides-builds mode", async () => {
    const scene = makeScene([
      makeFrame("second", {
        width: 640,
        height: 360,
        customData: { excalidashPresentation: { order: 1 } },
      }),
      makeFrame("first", {
        width: 240,
        height: 400,
        customData: { excalidashPresentation: { order: 0 } },
      }),
      {
        id: "always-visible",
        type: "rectangle",
        frameId: "second",
        x: 10,
        y: 10,
        width: 50,
        height: 50,
        opacity: 100,
        isDeleted: false,
        version: 1,
      } as unknown as ExcalidrawElement,
      {
        id: "step-1",
        type: "rectangle",
        frameId: "second",
        x: 70,
        y: 10,
        width: 50,
        height: 50,
        opacity: 100,
        isDeleted: false,
        version: 1,
        customData: { excalidashReveal: { frameId: "second", step: 1 } },
      } as unknown as ExcalidrawElement,
      {
        id: "step-3",
        type: "rectangle",
        frameId: "second",
        x: 130,
        y: 10,
        width: 50,
        height: 50,
        opacity: 100,
        isDeleted: false,
        version: 1,
        customData: { excalidashReveal: { frameId: "second", step: 3 } },
      } as unknown as ExcalidrawElement,
    ]);

    const renderedPages: Array<{
      frameId: string;
      opacities: Record<string, number>;
    }> = [];
    const renderSlide: SlidePngRenderer = async (pageScene, slide) => {
      const opacities = Object.fromEntries(
        pageScene.elements
          .filter((el) => el.frameId === "second")
          .map((el) => [el.id, el.opacity]),
      );
      renderedPages.push({ frameId: slide.frame.id, opacities });
      return RED_PNG_BYTES;
    };

    const progress: number[] = [];
    const blob = await createPresentationPdf(
      scene,
      "Builds Deck",
      new AbortController().signal,
      (completed) => progress.push(completed),
      { layout: "slides-builds", renderSlide },
    );

    // Slide 1 ("first") has no reveals -> 1 page; Slide 2 ("second") has steps 1 and 3 -> 3 pages.
    expect(progress).toEqual([1, 2, 3, 4]);
    expect(renderedPages).toEqual([
      {
        frameId: "first",
        opacities: { "always-visible": 100, "step-1": 100, "step-3": 100 },
      },
      {
        frameId: "second",
        opacities: { "always-visible": 100, "step-1": 0, "step-3": 0 },
      },
      {
        frameId: "second",
        opacities: { "always-visible": 100, "step-1": 100, "step-3": 0 },
      },
      {
        frameId: "second",
        opacities: { "always-visible": 100, "step-1": 100, "step-3": 100 },
      },
    ]);

    const pdf = await PDFDocument.load(await blob.arrayBuffer());
    expect(pdf.getPageCount()).toBe(4);
    expect(pdf.getPage(0).getSize()).toEqual({ width: 240, height: 400 });
    expect(pdf.getPage(1).getSize()).toEqual({ width: 640, height: 360 });
    expect(pdf.getPage(2).getSize()).toEqual({ width: 640, height: 360 });
    expect(pdf.getPage(3).getSize()).toEqual({ width: 640, height: 360 });
  });

  it("exports 6-up note sheets paginated across US Letter portrait pages", async () => {
    const slides = Array.from({ length: 7 }, (_, i) =>
      makeFrame(`slide-${i + 1}`, {
        name: `Slide ${i + 1}`,
        width: i % 2 === 0 ? 640 : 240,
        height: i % 2 === 0 ? 360 : 400,
        customData: {
          excalidashPresentation: {
            order: i,
            notes:
              i === 0
                ? "Intro notes with bullet • dash — and café."
                : i === 1
                  ? ""
                  : i === 2
                    ? "Arrow → Japanese 日本語 and check ✓"
                    : `Notes for slide ${i + 1}`,
          },
        },
      }),
    );
    const renderedMaxPixels: number[] = [];
    const renderSlide: SlidePngRenderer = async (
      _scene,
      _slide,
      maxPixels,
    ) => {
      renderedMaxPixels.push(maxPixels);
      return RED_PNG_BYTES;
    };
    const progress: number[] = [];
    const blob = await createPresentationPdf(
      makeScene(slides),
      "Workshop → Handout",
      new AbortController().signal,
      (completed) => progress.push(completed),
      { layout: "notes-6up", renderSlide },
    );

    expect(progress).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(renderedMaxPixels).toEqual([1600, 1600, 1600, 1600, 1600, 1600, 1600]);
    const pdf = await PDFDocument.load(await blob.arrayBuffer());
    expect(pdf.getPageCount()).toBe(2);
    for (const page of pdf.getPages()) {
      expect(page.getSize()).toEqual({
        width: NOTE_SHEET.pageWidth,
        height: NOTE_SHEET.pageHeight,
      });
    }
  });

  it("rejects empty presentations and honors AbortSignal", async () => {
    await expect(
      createPresentationPdf(
        makeScene([]),
        "Empty",
        new AbortController().signal,
        () => {},
        { layout: "notes-6up", renderSlide: mockRenderSlide },
      ),
    ).rejects.toThrow("Create a frame before exporting a PDF.");

    const controller = new AbortController();
    controller.abort();
    await expect(
      createPresentationPdf(
        makeScene([makeFrame("one")]),
        "Aborted",
        controller.signal,
        () => {},
        { layout: "notes-6up", renderSlide: mockRenderSlide },
      ),
    ).rejects.toThrow();
  });
});
