import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createDrawing, deleteDrawing } from "./helpers/api";

const redPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";

test("PDF export preserves slide order, sizes, images and all reveal content", async ({
  page,
  request,
}) => {
  const drawing = await createDrawing(request, {
    name: "Presentation PDF",
    elements: [
      {
        id: "wide",
        type: "frame",
        name: "Wide",
        x: 0,
        y: 0,
        width: 640,
        height: 360,
        customData: {
          excalidashPresentation: { order: 1, notes: "Speaker notes" },
        },
      },
      {
        id: "tall",
        type: "frame",
        name: "Tall",
        x: 800,
        y: 100,
        width: 240,
        height: 400,
        customData: { excalidashPresentation: { order: 0 } },
      },
      {
        id: "deleted",
        type: "frame",
        x: 1500,
        y: 0,
        width: 640,
        height: 360,
        isDeleted: true,
      },
      {
        id: "blue",
        type: "rectangle",
        x: 840,
        y: 140,
        width: 100,
        height: 100,
        frameId: "tall",
        backgroundColor: "#0000ff",
        fillStyle: "solid",
        roughness: 0,
      },
      {
        id: "green",
        type: "rectangle",
        x: 200,
        y: 40,
        width: 100,
        height: 100,
        frameId: "wide",
        backgroundColor: "#00ff00",
        fillStyle: "solid",
        roughness: 0,
        customData: { excalidashReveal: { frameId: "wide", step: 2 } },
      },
      {
        id: "photo",
        type: "image",
        fileId: "photo-file",
        frameId: "wide",
        x: 40,
        y: 40,
        width: 100,
        height: 100,
        status: "saved",
        scale: [1, 1],
        customData: { excalidashReveal: { frameId: "wide", step: 1 } },
      },
    ],
    files: {
      "photo-file": {
        id: "photo-file",
        mimeType: "image/png",
        dataURL: redPng,
        created: Date.now(),
      },
    },
  });
  try {
    await page.goto(`/editor/${drawing.id}`);
    await page
      .getByRole("button", { name: "Presentation", exact: true })
      .click();
    await page.getByRole("button", { name: "Export PDF", exact: true }).click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Slides", exact: true }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("Presentation PDF.pdf");
    const bytes = new Uint8Array(await readFile((await download.path())!));
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    // Parse and render the downloaded artifact with an independent PDF engine.
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await getDocument({ data: bytes }).promise;
    try {
      expect(pdf.numPages).toBe(2);
      for (const [index, width, height, pixels] of [
        [1, 240, 400, [[90, 90, [0, 0, 255, 255]]]],
        [
          2,
          640,
          360,
          [
            [90, 90, [255, 0, 0, 255]],
            [250, 90, [0, 255, 0, 255]],
          ],
        ],
      ] as const) {
        const pdfPage = await pdf.getPage(index);
        const viewport = pdfPage.getViewport({ scale: 1 });
        expect(viewport.width).toBe(width);
        expect(viewport.height).toBe(height);
        const factory = pdf.canvasFactory as {
          create(
            width: number,
            height: number,
          ): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };
          destroy(target: unknown): void;
        };
        const target = factory.create(width, height);
        try {
          await pdfPage.render({
            canvas: target.canvas,
            canvasContext: target.context,
            viewport,
          }).promise;
          for (const [x, y, color] of pixels) {
            expect(
              Array.from(target.context.getImageData(x, y, 1, 1).data),
            ).toEqual(color);
          }
          expect(
            Array.from(target.context.getImageData(10, 10, 1, 1).data),
          ).toEqual([255, 255, 255, 255]);
        } finally {
          factory.destroy(target);
        }
      }
    } finally {
      await pdf.destroy();
    }
    await expect(
      page.getByRole("button", { name: "Export PDF", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByRole("dialog", { name: "Presentation", exact: true }),
    ).toBeVisible();
  } finally {
    await page.goto("/");
    await deleteDrawing(request, drawing.id);
  }
});

test("PDF image failures show an error and allow retry", async ({
  page,
  request,
}) => {
  const drawing = await createDrawing(request, {
    name: "PDF retry",
    elements: [
      {
        id: "slide",
        type: "frame",
        name: "Image slide",
        x: 0,
        y: 0,
        width: 640,
        height: 360,
      },
      {
        id: "image",
        type: "image",
        fileId: "image-file",
        frameId: "slide",
        x: 40,
        y: 40,
        width: 100,
        height: 100,
        status: "saved",
        scale: [1, 1],
      },
    ],
    files: {
      "image-file": {
        id: "image-file",
        mimeType: "image/png",
        dataURL: redPng,
        created: Date.now(),
      },
    },
  });
  try {
    await page.goto(`/editor/${drawing.id}`);
    await page
      .getByRole("button", { name: "Presentation", exact: true })
      .click();
    await expect(page.getByRole("img", { name: "Image slide" })).toBeVisible();
    const fileUrl = `**/api/files/${drawing.id}/image-file`;
    await page.route(fileUrl, (route) => route.fulfill({ status: 503 }));
    const button = page.getByRole("button", {
      name: "Export PDF",
      exact: true,
    });
    await button.click();
    await page.getByRole("menuitem", { name: "Slides", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText(
      "PDF export failed: Unable to load slide images",
    );
    await expect(button).toBeEnabled();
    await page.unroute(fileUrl);
    await button.click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Slides", exact: true }).click();
    const download = await downloadPromise;
    expect(await download.failure()).toBeNull();
    await expect(page.getByRole("alert")).toHaveCount(0);
  } finally {
    await page.goto("/");
    await deleteDrawing(request, drawing.id);
  }
});

test("PDF note sheet exports 6 slides per Letter page with speaker notes", async ({
  page,
  request,
}) => {
  const longNotes = Array.from(
    { length: 35 },
    (_, index) =>
      `Detailed speaker reminder ${index + 1} for the presenter handout.`,
  ).join(" ");
  const drawing = await createDrawing(request, {
    name: "Note Sheet PDF",
    elements: [
      {
        id: "slide-2",
        type: "frame",
        name: "Tall slide",
        x: 800,
        y: 0,
        width: 240,
        height: 400,
        customData: { excalidashPresentation: { order: 1 } },
      },
      {
        id: "slide-1",
        type: "frame",
        name: "First slide",
        x: 0,
        y: 0,
        width: 640,
        height: 360,
        customData: {
          excalidashPresentation: {
            order: 0,
            notes: "Opening talking points",
          },
        },
      },
      {
        id: "slide-3",
        type: "frame",
        name: "Long notes",
        x: 1200,
        y: 0,
        width: 640,
        height: 360,
        customData: {
          excalidashPresentation: { order: 2, notes: longNotes },
        },
      },
      ...Array.from({ length: 4 }, (_, offset) => {
        const number = offset + 4;
        return {
          id: `slide-${number}`,
          type: "frame",
          name: number === 7 ? "Seventh slide" : `Slide ${number}`,
          x: 1200 + (offset + 1) * 760,
          y: 0,
          width: 640,
          height: 360,
          customData: {
            excalidashPresentation: {
              order: number - 1,
              notes:
                number === 7
                  ? "Final slide on page two"
                  : `Notes for slide ${number}`,
            },
          },
        };
      }),
      {
        id: "green",
        type: "rectangle",
        x: 160,
        y: 80,
        width: 320,
        height: 200,
        frameId: "slide-1",
        backgroundColor: "#00ff00",
        fillStyle: "solid",
        roughness: 0,
        customData: { excalidashReveal: { frameId: "slide-1", step: 2 } },
      },
      {
        id: "blue",
        type: "rectangle",
        x: 840,
        y: 100,
        width: 160,
        height: 200,
        frameId: "slide-2",
        backgroundColor: "#0000ff",
        fillStyle: "solid",
        roughness: 0,
      },
    ],
  });
  try {
    await page.goto(`/editor/${drawing.id}`);
    await page
      .getByRole("button", { name: "Presentation", exact: true })
      .click();
    const exportButton = page.getByRole("button", {
      name: "Export PDF",
      exact: true,
    });
    await exportButton.click();
    await expect(
      page.getByRole("menu", { name: "Export PDF format" }),
    ).toBeVisible();
    // Escape closes the format menu without closing the Presentation dialog.
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("menu", { name: "Export PDF format" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: "Presentation", exact: true }),
    ).toBeVisible();

    await exportButton.click();
    const downloadPromise = page.waitForEvent("download");
    await page
      .getByRole("menuitem", { name: "Note sheet (6 per page)", exact: true })
      .click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("Note Sheet PDF - Notes.pdf");
    const bytes = new Uint8Array(await readFile((await download.path())!));
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");

    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await getDocument({ data: bytes }).promise;
    try {
      expect(pdf.numPages).toBe(2);
      const page1 = await pdf.getPage(1);
      const viewport1 = page1.getViewport({ scale: 1 });
      expect(viewport1.width).toBe(612);
      expect(viewport1.height).toBe(792);

      const page1Text = (await page1.getTextContent()).items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ");
      expect(page1Text).toContain("Note Sheet PDF");
      expect(page1Text).toContain("Page 1 of 2");
      expect(page1Text).toContain("1. First slide");
      expect(page1Text).toContain("Opening talking points");
      expect(page1Text).toContain("2. Tall slide");
      expect(page1Text).toContain("3. Long notes");
      expect(page1Text).toContain("6. Slide 6");
      expect(page1Text).toContain("\u2026");
      expect(page1Text).not.toContain("Final slide on page two");

      const factory = pdf.canvasFactory as {
        create(
          width: number,
          height: number,
        ): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };
        destroy(target: unknown): void;
      };
      const target = factory.create(612, 792);
      try {
        await page1.render({
          canvas: target.canvas,
          canvasContext: target.context,
          viewport: viewport1,
        }).promise;
        // Center of slot 0 (First slide) shows the revealed green rectangle.
        expect(
          Array.from(target.context.getImageData(166, 140, 1, 1).data),
        ).toEqual([0, 255, 0, 255]);
        // Center of slot 1 (Tall slide) shows the blue rectangle.
        expect(
          Array.from(target.context.getImageData(445, 140, 1, 1).data),
        ).toEqual([0, 0, 255, 255]);
      } finally {
        factory.destroy(target);
      }

      const page2 = await pdf.getPage(2);
      const viewport2 = page2.getViewport({ scale: 1 });
      expect(viewport2.width).toBe(612);
      expect(viewport2.height).toBe(792);
      const page2Text = (await page2.getTextContent()).items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ");
      expect(page2Text).toContain("Page 2 of 2");
      expect(page2Text).toContain("7. Seventh slide");
      expect(page2Text).toContain("Final slide on page two");
    } finally {
      await pdf.destroy();
    }
  } finally {
    await page.goto("/");
    await deleteDrawing(request, drawing.id);
  }
});

test("PDF slides with builds exports each reveal step as a separate page", async ({
  page,
  request,
}) => {
  const drawing = await createDrawing(request, {
    name: "Builds PDF",
    elements: [
      {
        id: "intro",
        type: "frame",
        name: "Intro",
        x: 0,
        y: 0,
        width: 320,
        height: 240,
        customData: { excalidashPresentation: { order: 0 } },
      },
      {
        id: "build-slide",
        type: "frame",
        name: "Build slide",
        x: 400,
        y: 0,
        width: 640,
        height: 360,
        customData: { excalidashPresentation: { order: 1 } },
      },
      {
        id: "intro-blue",
        type: "rectangle",
        x: 40,
        y: 40,
        width: 100,
        height: 100,
        frameId: "intro",
        backgroundColor: "#0000ff",
        fillStyle: "solid",
        roughness: 0,
      },
      {
        id: "base-red",
        type: "rectangle",
        x: 440,
        y: 40,
        width: 100,
        height: 100,
        frameId: "build-slide",
        backgroundColor: "#ff0000",
        fillStyle: "solid",
        roughness: 0,
      },
      {
        id: "reveal-green",
        type: "rectangle",
        x: 600,
        y: 40,
        width: 100,
        height: 100,
        frameId: "build-slide",
        backgroundColor: "#00ff00",
        fillStyle: "solid",
        roughness: 0,
        customData: { excalidashReveal: { frameId: "build-slide", step: 1 } },
      },
      {
        id: "reveal-blue",
        type: "rectangle",
        x: 760,
        y: 40,
        width: 100,
        height: 100,
        frameId: "build-slide",
        backgroundColor: "#0000ff",
        fillStyle: "solid",
        roughness: 0,
        customData: { excalidashReveal: { frameId: "build-slide", step: 2 } },
      },
    ],
  });
  try {
    await page.goto(`/editor/${drawing.id}`);
    await page
      .getByRole("button", { name: "Presentation", exact: true })
      .click();
    await page.getByRole("button", { name: "Export PDF", exact: true }).click();
    const downloadPromise = page.waitForEvent("download");
    await page
      .getByRole("menuitem", { name: "Slides (with builds)", exact: true })
      .click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("Builds PDF - Builds.pdf");
    const bytes = new Uint8Array(await readFile((await download.path())!));
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");

    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await getDocument({ data: bytes }).promise;
    try {
      // Intro (1 page) + Build slide (step 0, step 1, step 2 -> 3 pages) = 4 pages.
      expect(pdf.numPages).toBe(4);
      const white = [255, 255, 255, 255];
      const red = [255, 0, 0, 255];
      const green = [0, 255, 0, 255];
      const blue = [0, 0, 255, 255];
      for (const [pageNumber, width, height, pixels] of [
        [1, 320, 240, [[90, 90, blue]]],
        [
          2,
          640,
          360,
          [
            [90, 90, red],
            [250, 90, white],
            [410, 90, white],
          ],
        ],
        [
          3,
          640,
          360,
          [
            [90, 90, red],
            [250, 90, green],
            [410, 90, white],
          ],
        ],
        [
          4,
          640,
          360,
          [
            [90, 90, red],
            [250, 90, green],
            [410, 90, blue],
          ],
        ],
      ] as const) {
        const pdfPage = await pdf.getPage(pageNumber);
        const viewport = pdfPage.getViewport({ scale: 1 });
        expect(viewport.width).toBe(width);
        expect(viewport.height).toBe(height);
        const factory = pdf.canvasFactory as {
          create(
            width: number,
            height: number,
          ): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };
          destroy(target: unknown): void;
        };
        const target = factory.create(width, height);
        try {
          await pdfPage.render({
            canvas: target.canvas,
            canvasContext: target.context,
            viewport,
          }).promise;
          for (const [x, y, color] of pixels) {
            expect(
              Array.from(target.context.getImageData(x, y, 1, 1).data),
            ).toEqual(color);
          }
        } finally {
          factory.destroy(target);
        }
      }
    } finally {
      await pdf.destroy();
    }
  } finally {
    await page.goto("/");
    await deleteDrawing(request, drawing.id);
  }
});
