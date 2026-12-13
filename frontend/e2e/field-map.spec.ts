import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function openMap(page: Page) {
  await page.route("https://basemap.nationalmap.gov/**", (r) => r.abort());
  await page.route("https://arcgis.netl.doe.gov/**", (r) =>
    r.fulfill({
      json: {
        features: [
          {
            attributes: { field_name: "Test field" },
            geometry: {
              rings: [
                [
                  [-102, 32],
                  [-102, 32.1],
                  [-102.1, 32.1],
                  [-102, 32],
                ],
              ],
            },
          },
        ],
      },
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.goto("/");
  await page
    .getByRole("button", { name: "Explore Permian Basin field map" })
    .click();
  await expect(page.locator(".field-pin")).toHaveCount(15);
}

test("regional selection, network links, thresholds, scenario changes and drill copy", async ({
  page,
}) => {
  await openMap(page);
  await expect(page.locator(".map-sources")).toContainText("1 ·");
  await expect(page.locator(".link-list")).toContainText("0.91 mi");
  await page
    .getByRole("checkbox", { name: "Include Loving County Wildcat" })
    .check();
  await expect(page.locator(".field-pin.member")).toHaveCount(2);
  await page.getByRole("button", { name: "Shortest network" }).click();
  await expect(page.locator(".link-list>div")).toHaveCount(2);
  await page.locator(".cost-form summary").click();
  const price = page.getByRole("spinbutton", {
    name: "Connection cost ($/mi)",
  });
  await price.fill("9999999");
  await expect(page.locator(".case-result")).toContainText("capital added");
  await price.fill("100");
  await expect(page.locator(".case-result")).toContainText("capital saved");
  await page
    .locator(".stress-grid button")
    .filter({ hasText: "Crash Case" })
    .click();
  await expect(page.getByLabel("Result scenario")).toHaveValue("Crash Case");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export GeoJSON" }).click();
  const data = JSON.parse(
    await readFile(await (await download).path(), "utf8"),
  );
  expect(data.features).toHaveLength(5);
  expect(data.scenario).toBe("Crash Case");
  expect(data.terms.network).toBe(true);
  await page.getByRole("button", { name: "Create drill case" }).click();
  await expect(page.getByLabel("Portfolio name", { exact: true })).toHaveValue(
    /Shared development/,
  );
  const request = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/portfolios") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const response = await request;
  expect(response.ok()).toBeTruthy();
  const copy = (await response.json()).input;
  expect(copy.constraints.fixed_decisions.permian_2).toBe("drill");
  expect(copy.prospects[1].facility_cost).toBeLessThan(400000);
  expect(copy.prospects[1].notes).toContain("Shared development");
  await page.getByRole("button", { name: "Field map", exact: true }).click();
  await expect(page.locator(".business-case")).toContainText(
    "already includes shared costs",
  );
  await expect(page.locator(".case-result")).toHaveCount(0);
  await expect(page.locator(".decision-brief")).toHaveCount(0);
});

test("private drafts keep their locations local and a clicked pin adds a real draft site", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (req) => {
    if (/^https:/.test(req.url())) external.push(req.url());
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "New portfolio", exact: true })
    .click();
  await page.getByRole("button", { name: "Field map", exact: true }).click();
  const map = page.getByRole("region", { name: "Interactive prospect map" });
  await expect(map).toBeVisible();
  await expect(page.locator(".map-sources")).toContainText(
    "No external requests",
  );
  await map.click({ position: { x: 100, y: 125 } });
  await expect(
    page.getByRole("region", { name: "Pinned location" }),
  ).toContainText("from New prospect");
  await page.getByRole("button", { name: "Add to draft" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("Prospect name")).toHaveValue("Map prospect 2");
  await page.keyboard.press("Escape");
  await expect(page.locator(".field-pin")).toHaveCount(2);
  expect(external).toEqual([]);
});

test("map markers support keyboard and re-centering the group on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap(page);
  await page.getByRole("button", { name: "Fit group" }).click();
  await expect(page.locator(".field-pin.hub")).toBeInViewport();
  await page.locator(".field-pin.member").first().press("Enter");
  await expect(page.locator(".group-count")).toHaveText("1 selected");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.getByRole("button", { name: /Layers \(/ }).click();
  await page.getByRole("button", { name: "Go offline" }).click();
  await page.getByRole("button", { name: "Fit all" }).click();
  await expect(page.locator(".field-pin").nth(2)).toBeInViewport();
  expect(errors).toEqual([]);
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.locator(".group-count")).toHaveText("0 selected");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("a traced detour updates the selected pair without editing either prospect", async ({
  page,
}) => {
  await openMap(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Fit group").click();
  await button("Measure").click();
  const map = page.locator(".regional-canvas");
  const size = (await map.boundingBox())!;
  await page.locator(".field-pin.hub").click();
  await map.click({ position: { x: size.width / 2, y: size.height / 2 + 80 } });
  await page.locator(".field-pin.member").click();
  const ruler = page.locator(".map-ruler");
  await expect(ruler).toContainText("0.91 mi direct");
  await expect(ruler).toContainText("3 points");
  await button("Undo point").click();
  await expect(ruler).toContainText("2 points");
  await page.locator(".field-pin.member").click();
  const use = ruler.getByRole("button", { name: /Use .*% extra length/ });
  const percent = Number(
    (await use.innerText()).split(" ")[1].replace("%", ""),
  );
  expect(percent).toBeGreaterThan(0);
  await use.click();
  await expect(page.locator(".group-count")).toHaveText("2 selected");
  await expect(page.locator(".business-case")).toContainText(
    "+" + percent + "% length",
  );
  await expect(page.locator(".field-pin")).toHaveCount(15);
  await expect(page.locator(".map-ruler")).toHaveCount(0);
  await page.getByRole("button", { name: /Layers \(/ }).click();
  await expect(button("Go offline")).toBeVisible();
});
