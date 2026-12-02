import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  renderSlideSvg,
  type PresentationScene,
  type SlideFileCache,
} from "./presentationRendering";
import type { Slide } from "./presentation";

// Load the slide's images and glyphs before showing it, so navigation never
// flashes a blank image or fallback font.
async function waitForSlideAssets(svg: SVGSVGElement) {
  await Promise.all([
    ...Array.from(svg.querySelectorAll("image"), (node) => {
      const image = new Image();
      image.src = node.getAttribute("href") ?? "";
      return image.decode().catch(() => {});
    }),
    ...Array.from(svg.querySelectorAll("text"), (node) =>
      document.fonts
        .load(
          `${node.getAttribute("font-size") ?? "16px"} ${node.getAttribute("font-family") ?? ""}`,
          node.textContent ?? "",
        )
        .catch(() => {}),
    ),
  ]);
}

export function SlidePreview({
  scene,
  slide,
}: {
  scene: PresentationScene;
  slide: Slide;
}) {
  const files = useRef<SlideFileCache>(new Map());
  const container = useRef<HTMLDivElement>(null);
  const [image, setImage] = useState<{
    scene: PresentationScene;
    id: string;
    title: string;
    svg: SVGSVGElement;
  } | null>(null);
  const [failure, setFailure] = useState<{
    scene: PresentationScene;
    id: string;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void renderSlideSvg(scene, slide.frame, files.current)
      .then(async (svg) => {
        if (cancelled) return;
        svg.setAttribute("width", "100%");
        svg.setAttribute("height", "100%");
        svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
        svg.setAttribute("aria-hidden", "true");
        svg.style.display = "block";
        await waitForSlideAssets(svg);
        if (!cancelled)
          setImage({ scene, id: slide.frame.id, title: slide.title, svg });
      })
      .catch(() => {
        if (!cancelled) setFailure({ scene, id: slide.frame.id });
      });
    return () => {
      cancelled = true;
    };
  }, [scene, slide.frame, slide.title]);

  useLayoutEffect(() => {
    if (image) container.current?.replaceChildren(image.svg);
  }, [image]);

  const failed = failure?.scene === scene && failure.id === slide.frame.id;
  if (image) {
    return (
      <div className="relative h-full w-full">
        <div
          ref={container}
          role="img"
          aria-label={image.title}
          className="h-full w-full select-none"
          onMouseDown={(event) => event.preventDefault()}
        />
        {failed && (
          <p
            role="alert"
            className="absolute bottom-4 left-4 right-4 rounded-lg bg-white p-3 text-sm text-slate-900"
          >
            Unable to render the requested slide. The previous slide is still
            displayed. Try navigating again.
          </p>
        )}
      </div>
    );
  }
  return (
    <div
      role="status"
      className="flex h-full items-center justify-center p-6 text-sm text-slate-400"
    >
      {failed
        ? "Unable to render this slide. Try reopening the presentation."
        : "Rendering slide…"}
    </div>
  );
}
