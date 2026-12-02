import { exportToCanvas, exportToSvg } from "@excalidraw/excalidraw";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
} from "@excalidraw/excalidraw/types";
import type {
  ExcalidrawElement,
  ExcalidrawFrameElement,
} from "@excalidraw/excalidraw/element/types";
import {
  isRehydratableRef,
  rehydrateFilesFromUrls,
} from "../../utils/rehydrateFiles";

export type PresentationScene = {
  elements: readonly ExcalidrawElement[];
  files: BinaryFiles;
  appState: Partial<AppState>;
};

/** Stored file reference -> inline data URL, shared across one dialog or export. */
export type SlideFileCache = Map<string, string>;

const overlapsFrame = (
  element: ExcalidrawElement,
  frame: ExcalidrawFrameElement,
) =>
  element.frameId === frame.id ||
  (Math.min(element.x, element.x + element.width) < frame.x + frame.width &&
    Math.max(element.x, element.x + element.width) > frame.x &&
    Math.min(element.y, element.y + element.height) < frame.y + frame.height &&
    Math.max(element.y, element.y + element.height) > frame.y);

// Inline stored image references (the authenticated file endpoint or S3) so
// SVGs are self-contained and canvases are not tainted by cross-origin images.
async function getSlideFiles(
  scene: PresentationScene,
  frame: ExcalidrawFrameElement,
  cache: SlideFileCache,
): Promise<BinaryFiles> {
  const files: BinaryFiles = { ...scene.files };
  const pending: Record<string, BinaryFileData> = {};
  for (const element of scene.elements) {
    if (element.isDeleted || element.type !== "image" || !element.fileId)
      continue;
    const file = scene.files[element.fileId];
    if (!file || !overlapsFrame(element, frame)) continue;
    if (!isRehydratableRef(file.dataURL)) continue;
    const cached = cache.get(file.dataURL);
    if (cached) files[file.id] = { ...file, dataURL: cached as never };
    else pending[file.id] = file;
  }
  if (Object.keys(pending).length) {
    const hydrated = await rehydrateFilesFromUrls(pending);
    for (const [id, file] of Object.entries(hydrated)) {
      if (!/^data:image\//i.test(file?.dataURL ?? "")) {
        throw new Error("Unable to load slide images");
      }
      cache.set(pending[id].dataURL, file.dataURL);
      files[id] = { ...pending[id], dataURL: file.dataURL };
    }
  }
  return files;
}

function exportOptions(
  scene: PresentationScene,
  frame: ExcalidrawFrameElement,
) {
  return {
    elements: scene.elements.filter((element) => !element.isDeleted),
    exportingFrame: frame,
    exportPadding: 0,
    appState: {
      ...scene.appState,
      exportBackground: true,
      exportWithDarkMode: scene.appState.theme === "dark",
    },
  };
}

// Displayed inline, so text uses the fonts the editor already loaded instead
// of fonts Excalidraw would need to fetch, subset, and embed in the SVG.
export async function renderSlideSvg(
  scene: PresentationScene,
  frame: ExcalidrawFrameElement,
  cache: SlideFileCache = new Map(),
) {
  return exportToSvg({
    ...exportOptions(scene, frame),
    files: await getSlideFiles(scene, frame, cache),
    skipInliningFonts: true,
  });
}

// Draws with the page's loaded fonts, like the editor canvas, at up to 2x the
// frame size (capped at maxPixels per side).
export async function renderSlideCanvas(
  scene: PresentationScene,
  frame: ExcalidrawFrameElement,
  maxPixels: number,
  cache: SlideFileCache = new Map(),
) {
  return (await exportToCanvas({
    ...exportOptions(scene, frame),
    files: await getSlideFiles(scene, frame, cache),
    getDimensions: (width: number, height: number) => {
      const scale = Math.min(2, maxPixels / Math.max(width, height));
      return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
        scale,
      };
    },
  })) as HTMLCanvasElement;
}
