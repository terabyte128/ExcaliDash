import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { getSlides, type Slide } from "./presentation";
import {
  renderSlideSvg,
  type PresentationScene,
} from "./presentationRendering";
import { getPresentationStops, getRevealedElements } from "./slideReveals";

export type PdfExportLayout = "slides" | "slides-builds" | "notes-6up";

export type PdfRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type NoteSheetCellRect = {
  cell: PdfRect;
  titleY: number;
  thumbnail: PdfRect;
  notes: PdfRect;
};

export type NoteTextLayout = {
  fontSize: number;
  lineHeight: number;
  lines: string[];
  truncated: boolean;
};

export type SlidePngRenderer = (
  scene: PresentationScene,
  slide: Slide,
  maxPixels: number,
  signal: AbortSignal,
) => Promise<Uint8Array>;

export type CreatePresentationPdfOptions = {
  layout?: PdfExportLayout;
  renderSlide?: SlidePngRenderer;
};

// US Letter portrait (8.5 x 11 inches) with a 2-column by 3-row grid.
export const NOTE_SHEET = {
  pageWidth: 612,
  pageHeight: 792,
  marginX: 36,
  marginTop: 36,
  marginBottom: 32,
  headerBaselineY: 746,
  headerRuleY: 738,
  gridTopY: 728,
  columns: 2,
  rows: 3,
  slidesPerPage: 6,
  colGap: 18,
  rowGap: 15,
  titleAreaHeight: 14,
  titleToThumbGap: 3,
  thumbnailHeight: 118,
  thumbToNotesGap: 7,
  titleFontSize: 8,
  headerTitleFontSize: 9,
  headerPageFontSize: 8.5,
  noteFontSizes: [9, 8.5, 8, 7.5, 7, 6.5, 6] as const,
  lineHeightRatio: 1.28,
} as const;

const SLIDE_PAGE_MAX_PIXELS = 4096;
const NOTE_THUMB_MAX_PIXELS = 1600;
const ELLIPSIS = "\u2026";

const COLORS = {
  headerTitle: rgb(0.118, 0.161, 0.231), // slate-800
  headerPage: rgb(0.392, 0.455, 0.545), // slate-500
  divider: rgb(0.796, 0.835, 0.882), // slate-300
  slideTitle: rgb(0.2, 0.255, 0.333), // slate-700
  notesText: rgb(0.118, 0.161, 0.231), // slate-800
  thumbBorder: rgb(0.796, 0.835, 0.882), // slate-300
};

export function getPdfDownloadFilename(
  drawingName: string,
  layout: PdfExportLayout,
): string {
  const base = drawingName.trim() || "Presentation";
  if (layout === "notes-6up") return `${base} - Notes.pdf`;
  if (layout === "slides-builds") return `${base} - Builds.pdf`;
  return `${base}.pdf`;
}

export function getNoteSheetCellRect(slotIndex: number): NoteSheetCellRect {
  const col = slotIndex % NOTE_SHEET.columns;
  const row = Math.floor(slotIndex / NOTE_SHEET.columns);
  const contentWidth = NOTE_SHEET.pageWidth - NOTE_SHEET.marginX * 2;
  const cellWidth =
    (contentWidth - NOTE_SHEET.colGap * (NOTE_SHEET.columns - 1)) /
    NOTE_SHEET.columns;
  const gridHeight = NOTE_SHEET.gridTopY - NOTE_SHEET.marginBottom;
  const cellHeight =
    (gridHeight - NOTE_SHEET.rowGap * (NOTE_SHEET.rows - 1)) / NOTE_SHEET.rows;

  const x = NOTE_SHEET.marginX + col * (cellWidth + NOTE_SHEET.colGap);
  const cellTop =
    NOTE_SHEET.gridTopY - row * (cellHeight + NOTE_SHEET.rowGap);
  const y = cellTop - cellHeight;

  const titleY = cellTop - 9;
  const thumbTop =
    cellTop - NOTE_SHEET.titleAreaHeight - NOTE_SHEET.titleToThumbGap;
  const thumbY = thumbTop - NOTE_SHEET.thumbnailHeight;
  const notesTop = thumbY - NOTE_SHEET.thumbToNotesGap;
  const notesHeight = notesTop - y;

  return {
    cell: { x, y, width: cellWidth, height: cellHeight },
    titleY,
    thumbnail: {
      x,
      y: thumbY,
      width: cellWidth,
      height: NOTE_SHEET.thumbnailHeight,
    },
    notes: {
      x,
      y,
      width: cellWidth,
      height: notesHeight,
    },
  };
}

export function fitRectInBox(
  contentWidth: number,
  contentHeight: number,
  box: PdfRect,
): PdfRect {
  const safeW = Math.max(1, contentWidth);
  const safeH = Math.max(1, contentHeight);
  const scale = Math.min(box.width / safeW, box.height / safeH);
  const width = safeW * scale;
  const height = safeH * scale;
  return {
    x: box.x + (box.width - width) / 2,
    y: box.y + (box.height - height) / 2,
    width,
    height,
  };
}

export function normalizePdfText(text: string): string {
  return (
    text
      .replace(/\r\n?/g, "\n")
      .replace(/\t/g, "  ")
      .replace(/[\u00A0\u2000-\u200A\u202F\u205F]/g, " ")
      // Strip non-printable ASCII control characters (except newline) and BOM.
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFEFF]/g, "")
  );
}

export function truncateSingleLine(
  text: string,
  maxWidth: number,
  measureWidth: (value: string) => number,
): string {
  const singleLine = normalizePdfText(text).replace(/\n+/g, " ").trim();
  if (!singleLine) return "";
  if (measureWidth(singleLine) <= maxWidth) return singleLine;
  return fitWithEllipsis(singleLine, maxWidth, measureWidth);
}

function fitWithEllipsis(
  line: string,
  maxWidth: number,
  measureWidth: (value: string) => number,
): string {
  const trimmed = line.trimEnd();
  if (measureWidth(trimmed + ELLIPSIS) <= maxWidth) {
    return trimmed + ELLIPSIS;
  }

  // Prefer breaking on a word boundary so truncated text stays readable.
  const words = trimmed.split(" ");
  for (let count = words.length - 1; count >= 1; count--) {
    const candidate = words.slice(0, count).join(" ").trimEnd();
    if (candidate && measureWidth(candidate + ELLIPSIS) <= maxWidth) {
      return candidate + ELLIPSIS;
    }
  }

  // Fall back to character-level trimming for long unbroken tokens.
  const chars = Array.from(trimmed);
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = chars.slice(0, mid).join("").trimEnd();
    if (measureWidth(candidate + ELLIPSIS) <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  const prefix = chars.slice(0, low).join("").trimEnd();
  if (measureWidth(prefix + ELLIPSIS) <= maxWidth) {
    return prefix + ELLIPSIS;
  }
  return measureWidth(ELLIPSIS) <= maxWidth ? ELLIPSIS : "";
}

function breakLongToken(
  token: string,
  maxWidth: number,
  measureWidth: (value: string) => number,
): string[] {
  const chars = Array.from(token);
  const chunks: string[] = [];
  let start = 0;
  while (start < chars.length) {
    let low = start + 1;
    let high = chars.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const candidate = chars.slice(start, mid).join("");
      if (measureWidth(candidate) <= maxWidth) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    chunks.push(chars.slice(start, low).join(""));
    start = low;
  }
  return chunks;
}

function wrapParagraph(
  paragraph: string,
  maxWidth: number,
  measureWidth: (value: string) => number,
): string[] {
  const trimmedEnd = paragraph.trimEnd();
  if (!trimmedEnd) return [""];

  const indentMatch = trimmedEnd.match(/^ +/);
  const indent = indentMatch ? indentMatch[0] : "";
  const body = trimmedEnd.slice(indent.length);
  const words = body.split(/ +/);
  const lines: string[] = [];
  let current = measureWidth(indent) < maxWidth * 0.5 ? indent : "";

  for (const word of words) {
    const needsSpace = current.trim().length > 0;
    const candidate = needsSpace ? `${current} ${word}` : `${current}${word}`;
    if (measureWidth(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current.trim().length > 0) {
      lines.push(current);
      current = "";
    }

    if (measureWidth(word) <= maxWidth) {
      current = word;
    } else {
      const broken = breakLongToken(word, maxWidth, measureWidth);
      lines.push(...broken.slice(0, -1));
      current = broken[broken.length - 1] ?? "";
    }
  }

  if (current.length > 0 || lines.length === 0) {
    lines.push(current);
  }
  return lines;
}

function wrapText(
  text: string,
  maxWidth: number,
  measureWidth: (value: string) => number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    lines.push(...wrapParagraph(paragraph, maxWidth, measureWidth));
  }
  return lines;
}

function getMaxLinesForHeight(
  maxHeight: number,
  fontSize: number,
  lineHeight: number,
): number {
  const firstLineHeight = fontSize * 1.1;
  if (maxHeight < firstLineHeight) return 0;
  return 1 + Math.floor((maxHeight - firstLineHeight) / lineHeight);
}

export function layoutNoteText(
  rawText: string,
  maxWidth: number,
  maxHeight: number,
  measureWidth: (value: string, fontSize: number) => number,
): NoteTextLayout {
  const normalized = normalizePdfText(rawText)
    .replace(/ +$/gm, "")
    .replace(/^\n+|\n+$/g, "");
  const defaultSize = NOTE_SHEET.noteFontSizes[0];
  if (!normalized || maxWidth <= 0 || maxHeight <= 0) {
    return {
      fontSize: defaultSize,
      lineHeight: defaultSize * NOTE_SHEET.lineHeightRatio,
      lines: [],
      truncated: false,
    };
  }

  let fallbackLines: string[] = [];
  let fallbackSize: number =
    NOTE_SHEET.noteFontSizes[NOTE_SHEET.noteFontSizes.length - 1];
  let fallbackLineHeight = fallbackSize * NOTE_SHEET.lineHeightRatio;

  for (const fontSize of NOTE_SHEET.noteFontSizes) {
    const lineHeight = fontSize * NOTE_SHEET.lineHeightRatio;
    const maxLines = getMaxLinesForHeight(maxHeight, fontSize, lineHeight);
    const wrapped = wrapText(normalized, maxWidth, (value) =>
      measureWidth(value, fontSize),
    );
    if (wrapped.length <= maxLines) {
      return {
        fontSize,
        lineHeight,
        lines: wrapped,
        truncated: false,
      };
    }
    fallbackLines = wrapped;
    fallbackSize = fontSize;
    fallbackLineHeight = lineHeight;
  }

  const maxLines = getMaxLinesForHeight(
    maxHeight,
    fallbackSize,
    fallbackLineHeight,
  );
  if (maxLines <= 0) {
    return {
      fontSize: fallbackSize,
      lineHeight: fallbackLineHeight,
      lines: [],
      truncated: true,
    };
  }

  const kept = fallbackLines.slice(0, maxLines);
  // Avoid ending a truncated block on a dangling blank line.
  while (kept.length > 1 && kept[kept.length - 1].trim() === "") {
    kept.pop();
  }
  const lastIndex = kept.length - 1;
  kept[lastIndex] = fitWithEllipsis(kept[lastIndex], maxWidth, (value) =>
    measureWidth(value, fallbackSize),
  );

  return {
    fontSize: fallbackSize,
    lineHeight: fallbackLineHeight,
    lines: kept,
    truncated: true,
  };
}

function canEncodeWinAnsi(font: PDFFont, text: string): boolean {
  try {
    font.encodeText(text.replace(/\n/g, ""));
    return true;
  } catch {
    return false;
  }
}

const ASCII_FALLBACKS: Record<string, string> = {
  "\u2192": "->",
  "\u2190": "<-",
  "\u2191": "^",
  "\u2193": "v",
  "\u21D2": "=>",
  "\u21D0": "<=",
  "\u2264": "<=",
  "\u2265": ">=",
  "\u2260": "!=",
  "\u2248": "~=",
  "\u2713": "[x]",
  "\u2714": "[x]",
  "\u2717": "[ ]",
  "\u2718": "[ ]",
};

function sanitizeForWinAnsi(font: PDFFont, text: string): string {
  const out: string[] = [];
  for (const char of Array.from(text)) {
    if (char === "\n") {
      out.push(char);
      continue;
    }
    try {
      font.encodeText(char);
      out.push(char);
    } catch {
      out.push(ASCII_FALLBACKS[char] ?? "?");
    }
  }
  return out.join("");
}

async function renderCanvasTextPng(
  widthPt: number,
  heightPt: number,
  draw: (context: CanvasRenderingContext2D) => void,
): Promise<Uint8Array | null> {
  if (typeof document === "undefined") return null;
  const scale = 3;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(widthPt * scale));
  canvas.height = Math.max(1, Math.ceil(heightPt * scale));
  try {
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.scale(scale, scale);
    draw(context);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function canvasFont(fontSize: number, bold: boolean): string {
  const weight = bold ? "700 " : "";
  return `${weight}${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif`;
}

async function drawSingleLine(
  pdf: PDFDocument,
  page: PDFPage,
  text: string,
  options: {
    x: number;
    baselineY: number;
    maxWidth: number;
    fontSize: number;
    font: PDFFont;
    bold: boolean;
    color: ReturnType<typeof rgb>;
    cssColor: string;
  },
): Promise<void> {
  const normalized = normalizePdfText(text).replace(/\n+/g, " ").trim();
  if (!normalized || options.maxWidth <= 0) return;

  if (canEncodeWinAnsi(options.font, normalized)) {
    const fitted = truncateSingleLine(normalized, options.maxWidth, (value) =>
      options.font.widthOfTextAtSize(value, options.fontSize),
    );
    if (!fitted) return;
    page.drawText(fitted, {
      x: options.x,
      y: options.baselineY,
      size: options.fontSize,
      font: options.font,
      color: options.color,
    });
    return;
  }

  const boxHeight = options.fontSize * 1.4;
  const png = await renderCanvasTextPng(options.maxWidth, boxHeight, (ctx) => {
    ctx.font = canvasFont(options.fontSize, options.bold);
    ctx.fillStyle = options.cssColor;
    ctx.textBaseline = "alphabetic";
    const fitted = truncateSingleLine(
      normalized,
      options.maxWidth,
      (value) => ctx.measureText(value).width,
    );
    if (fitted) {
      ctx.fillText(fitted, 0, options.fontSize * 1.05);
    }
  });
  if (png) {
    const embedded = await pdf.embedPng(png);
    page.drawImage(embedded, {
      x: options.x,
      y: options.baselineY - options.fontSize * 0.35,
      width: options.maxWidth,
      height: boxHeight,
    });
    return;
  }

  const sanitized = sanitizeForWinAnsi(options.font, normalized);
  const fitted = truncateSingleLine(sanitized, options.maxWidth, (value) =>
    options.font.widthOfTextAtSize(value, options.fontSize),
  );
  if (fitted) {
    page.drawText(fitted, {
      x: options.x,
      y: options.baselineY,
      size: options.fontSize,
      font: options.font,
      color: options.color,
    });
  }
}

async function drawNotesBlock(
  pdf: PDFDocument,
  page: PDFPage,
  notes: string,
  box: PdfRect,
  font: PDFFont,
): Promise<void> {
  const normalized = normalizePdfText(notes)
    .replace(/ +$/gm, "")
    .replace(/^\n+|\n+$/g, "");
  if (!normalized) return;

  if (canEncodeWinAnsi(font, normalized)) {
    const layout = layoutNoteText(
      normalized,
      box.width,
      box.height,
      (value, size) => font.widthOfTextAtSize(value, size),
    );
    const firstBaselineY = box.y + box.height - layout.fontSize * 0.85;
    for (const [index, line] of layout.lines.entries()) {
      if (!line) continue;
      page.drawText(line, {
        x: box.x,
        y: firstBaselineY - index * layout.lineHeight,
        size: layout.fontSize,
        font,
        color: COLORS.notesText,
      });
    }
    return;
  }

  const png = await renderCanvasTextPng(box.width, box.height, (ctx) => {
    ctx.fillStyle = "#1e293b";
    ctx.textBaseline = "alphabetic";
    const layout = layoutNoteText(
      normalized,
      box.width,
      box.height,
      (value, size) => {
        ctx.font = canvasFont(size, false);
        return ctx.measureText(value).width;
      },
    );
    ctx.font = canvasFont(layout.fontSize, false);
    const firstBaselineY = layout.fontSize * 0.85;
    for (const [index, line] of layout.lines.entries()) {
      if (!line) continue;
      ctx.fillText(line, 0, firstBaselineY + index * layout.lineHeight);
    }
  });
  if (png) {
    const embedded = await pdf.embedPng(png);
    page.drawImage(embedded, {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    });
    return;
  }

  const sanitized = sanitizeForWinAnsi(font, normalized);
  const layout = layoutNoteText(
    sanitized,
    box.width,
    box.height,
    (value, size) => font.widthOfTextAtSize(value, size),
  );
  const firstBaselineY = box.y + box.height - layout.fontSize * 0.85;
  for (const [index, line] of layout.lines.entries()) {
    if (!line) continue;
    page.drawText(line, {
      x: box.x,
      y: firstBaselineY - index * layout.lineHeight,
      size: layout.fontSize,
      font,
      color: COLORS.notesText,
    });
  }
}

function createBrowserSlidePngRenderer(): SlidePngRenderer {
  const imageCache = new Map<string, string>();
  return async (scene, slide, maxPixels, signal) => {
    signal.throwIfAborted();
    const svg = await renderSlideSvg(scene, slide.frame, imageCache);
    signal.throwIfAborted();
    const url = URL.createObjectURL(
      new Blob([svg.outerHTML], { type: "image/svg+xml" }),
    );
    const canvas = document.createElement("canvas");
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      signal.throwIfAborted();
      const { width, height } = slide.frame;
      // Rasterize the same self-contained SVG used by playback, preserving
      // Excalidraw's fonts, clipping and images at up to 2x (capped per side).
      const scale = Math.min(2, maxPixels / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Unable to render PDF pages.");
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const png = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) =>
            blob
              ? resolve(blob)
              : reject(new Error("Unable to render PDF pages.")),
          "image/png",
        ),
      );
      signal.throwIfAborted();
      return new Uint8Array(await png.arrayBuffer());
    } finally {
      URL.revokeObjectURL(url);
      canvas.width = canvas.height = 0;
    }
  };
}

async function buildSlidesPdf(
  pdf: PDFDocument,
  scene: PresentationScene,
  slides: Slide[],
  includeBuilds: boolean,
  signal: AbortSignal,
  onProgress: (completed: number) => void,
  renderSlide: SlidePngRenderer,
): Promise<void> {
  // Render one page at a time to bound canvas memory for larger presentations.
  const stops = includeBuilds
    ? getPresentationStops(scene.elements)
    : slides.map((_, slideIndex) => ({
        slideIndex,
        step: null as number | null,
      }));

  for (const [index, stop] of stops.entries()) {
    signal.throwIfAborted();
    const slide = slides[stop.slideIndex];
    const pageScene =
      stop.step === null
        ? scene
        : {
            ...scene,
            elements: getRevealedElements(
              scene.elements,
              slide.frame.id,
              stop.step,
            ),
          };
    const pngBytes = await renderSlide(
      pageScene,
      slide,
      SLIDE_PAGE_MAX_PIXELS,
      signal,
    );
    signal.throwIfAborted();
    const embedded = await pdf.embedPng(pngBytes);
    const { width, height } = slide.frame;
    // PDF pages have a 200-inch maximum. Scale oversized frames uniformly.
    const pageScale = Math.min(1, 14400 / Math.max(width, height));
    const page = pdf.addPage([width * pageScale, height * pageScale]);
    page.drawImage(embedded, { x: 0, y: 0, ...page.getSize() });
    onProgress(index + 1);
  }
}

async function buildNoteSheetPdf(
  pdf: PDFDocument,
  scene: PresentationScene,
  slides: Slide[],
  title: string,
  signal: AbortSignal,
  onProgress: (completed: number) => void,
  renderSlide: SlidePngRenderer,
): Promise<void> {
  const regularFont = await pdf.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdf.embedFont(StandardFonts.HelveticaBold);
  const totalPages = Math.ceil(slides.length / NOTE_SHEET.slidesPerPage);
  const headerTitle = title.trim() || "Presentation";
  const contentWidth = NOTE_SHEET.pageWidth - NOTE_SHEET.marginX * 2;

  for (let pageIndex = 0; pageIndex < totalPages; pageIndex++) {
    signal.throwIfAborted();
    const page = pdf.addPage([NOTE_SHEET.pageWidth, NOTE_SHEET.pageHeight]);
    const pageLabel = `Page ${pageIndex + 1} of ${totalPages}`;
    const pageLabelWidth = regularFont.widthOfTextAtSize(
      pageLabel,
      NOTE_SHEET.headerPageFontSize,
    );
    await drawSingleLine(pdf, page, headerTitle, {
      x: NOTE_SHEET.marginX,
      baselineY: NOTE_SHEET.headerBaselineY,
      maxWidth: Math.max(0, contentWidth - pageLabelWidth - 16),
      fontSize: NOTE_SHEET.headerTitleFontSize,
      font: boldFont,
      bold: true,
      color: COLORS.headerTitle,
      cssColor: "#1e293b",
    });
    page.drawText(pageLabel, {
      x: NOTE_SHEET.marginX + contentWidth - pageLabelWidth,
      y: NOTE_SHEET.headerBaselineY,
      size: NOTE_SHEET.headerPageFontSize,
      font: regularFont,
      color: COLORS.headerPage,
    });
    page.drawLine({
      start: { x: NOTE_SHEET.marginX, y: NOTE_SHEET.headerRuleY },
      end: {
        x: NOTE_SHEET.pageWidth - NOTE_SHEET.marginX,
        y: NOTE_SHEET.headerRuleY,
      },
      thickness: 0.5,
      color: COLORS.divider,
    });

    const pageStart = pageIndex * NOTE_SHEET.slidesPerPage;
    const pageSlides = slides.slice(
      pageStart,
      pageStart + NOTE_SHEET.slidesPerPage,
    );

    for (const [slotIndex, slide] of pageSlides.entries()) {
      signal.throwIfAborted();
      const slideIndex = pageStart + slotIndex;
      const rect = getNoteSheetCellRect(slotIndex);

      await drawSingleLine(pdf, page, `${slideIndex + 1}. ${slide.title}`, {
        x: rect.cell.x,
        baselineY: rect.titleY,
        maxWidth: rect.cell.width,
        fontSize: NOTE_SHEET.titleFontSize,
        font: boldFont,
        bold: true,
        color: COLORS.slideTitle,
        cssColor: "#334155",
      });

      const pngBytes = await renderSlide(
        scene,
        slide,
        NOTE_THUMB_MAX_PIXELS,
        signal,
      );
      signal.throwIfAborted();
      const embedded = await pdf.embedPng(pngBytes);
      const imageRect = fitRectInBox(
        slide.frame.width,
        slide.frame.height,
        rect.thumbnail,
      );
      page.drawImage(embedded, imageRect);
      page.drawRectangle({
        ...imageRect,
        borderWidth: 0.5,
        borderColor: COLORS.thumbBorder,
      });

      await drawNotesBlock(pdf, page, slide.notes, rect.notes, regularFont);
      onProgress(slideIndex + 1);
    }
  }
}

export async function createPresentationPdf(
  scene: PresentationScene,
  title: string,
  signal: AbortSignal,
  onProgress: (completed: number) => void,
  options: CreatePresentationPdfOptions = {},
): Promise<Blob> {
  const slides = getSlides(scene.elements);
  if (!slides.length) throw new Error("Create a frame before exporting a PDF.");
  const layout = options.layout ?? "slides";
  const renderSlide = options.renderSlide ?? createBrowserSlidePngRenderer();

  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator("ExcaliDash");

  if (layout === "notes-6up") {
    await buildNoteSheetPdf(
      pdf,
      scene,
      slides,
      title,
      signal,
      onProgress,
      renderSlide,
    );
  } else {
    await buildSlidesPdf(
      pdf,
      scene,
      slides,
      layout === "slides-builds",
      signal,
      onProgress,
      renderSlide,
    );
  }

  signal.throwIfAborted();
  return new Blob([new Uint8Array(await pdf.save())], {
    type: "application/pdf",
  });
}
