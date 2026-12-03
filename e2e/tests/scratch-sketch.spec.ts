import { test, expect, type Page } from "@playwright/test";
import { deleteDrawing, getDrawing } from "./helpers/api";

const drawRectangle = async (page: Page) => {
  await page
    .locator("label")
    .filter({
      has: page.getByRole("radio", { name: "Rectangle", exact: true }),
    })
    .click();
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(550, 420, { steps: 8 });
  await page.mouse.up();
};

test("sketches stay in the browser until saved, and can be deleted from the dashboard", async ({
  page,
  request,
}) => {
  let savedId: string | null = null;
  try {
    await page.goto("/");
    const banner = page.getByText("You have an unsaved sketch");
    await expect(banner).toHaveCount(0);
    await page.getByRole("button", { name: "Sketch", exact: true }).click();
    await expect(page).toHaveURL(/\/scratch$/);
    const save = page.getByRole("button", { name: "Save to ExcaliDash" });
    await expect(save).toBeDisabled();

    // An unsaved sketch survives leaving and reloading.
    await drawRectangle(page);
    await expect(save).toBeEnabled();
    await page.getByRole("button", { name: "Back to dashboard" }).click();
    await expect(banner).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Open sketch" }).click();
    await expect(page).toHaveURL(/\/scratch$/);
    await expect(save).toBeEnabled();

    // Saving creates a real drawing and clears the local sketch.
    await save.click();
    const dialog = page.getByRole("dialog", { name: "Save sketch" });
    await dialog.getByLabel("Name").fill("E2E Sketch");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page).toHaveURL(/\/editor\/[^/]+$/);
    savedId = page.url().split("/editor/")[1];
    const saved = await getDrawing(request, savedId);
    expect(saved.name).toBe("E2E Sketch");
    expect(
      saved.elements?.filter((e) => e.type === "rectangle" && !e.isDeleted),
    ).toHaveLength(1);
    await page.goto("/");
    await expect(page.getByText("E2E Sketch")).toBeVisible();
    await expect(banner).toHaveCount(0);

    // The banner can delete a sketch without opening it.
    await page.getByRole("button", { name: "Sketch", exact: true }).click();
    await drawRectangle(page);
    await page.getByRole("button", { name: "Back to dashboard" }).click();
    await page.getByRole("button", { name: "Delete unsaved sketch" }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(banner).toHaveCount(0);
    await page.reload();
    await expect(banner).toHaveCount(0);
  } finally {
    await page.goto("/");
    if (savedId) await deleteDrawing(request, savedId);
  }
});
