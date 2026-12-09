import { expect, test } from "@playwright/test";

test.use({ storageState: "e2e/.auth/admin.json" });
import { addToCart, checkoutPickupTransfer, customerSignIn } from "./helpers";

test("admin sees a new order and marks it paid", async ({ page, browser }) => {
  const shopper = await browser.newPage();
  await addToCart(shopper);
  const url = await checkoutPickupTransfer(shopper, "08035550002");
  const orderId = /\/order\/(JDH-\d+)/.exec(url)![1];
  await shopper.close();

  await page.goto("/admin");
  await page.goto(`/admin/orders/${orderId}`);
  await expect(page.getByText(orderId).first()).toBeVisible();
  await page.getByRole("button", { name: /mark (as )?paid/i }).first().click();
  const confirm = page.getByRole("dialog").getByRole("button", { name: /mark (as )?paid|confirm/i });
  if (await confirm.count()) await confirm.first().click();
  await expect(page.getByText(/^paid$/i).first()).toBeVisible();
});

test("admin blocks a shopper, who is then signed out", async ({ page, browser }) => {
  const shopper = await browser.newPage();
  await customerSignIn(shopper, "0803 700 0010");

  await page.goto("/admin");
  await page.goto("/admin/customers?view=accounts&q=7000010");
  await page.getByRole("button", { name: "Block", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: /block account/i }).click();
  await expect(page.getByRole("button", { name: "Unblock" })).toBeVisible();

  await shopper.goto("/account");
  await expect(shopper.getByRole("button", { name: /sign out/i })).toHaveCount(0);
  await shopper.close();

  await page.getByRole("button", { name: "Unblock" }).click();
  await expect(page.getByRole("button", { name: "Block", exact: true })).toBeVisible();
});

test("admin core pages load", async ({ page }) => {
  await page.goto("/admin");
  for (const path of ["/admin", "/admin/products", "/admin/inventory", "/admin/offers", "/admin/orders", "/admin/customers", "/admin/requests", "/admin/settings", "/admin/activity"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBeLessThan(400);
    await expect(page.locator("main")).toBeVisible();
  }
});

test("shipping records the courier and the buyer confirms receipt", async ({ page, browser }) => {
  const shopper = await browser.newPage();
  await addToCart(shopper);
  const url = await checkoutPickupTransfer(shopper, "08035550003");
  const orderId = /\/order\/(JDH-\d+)/.exec(url)![1];

  await page.goto(`/admin/orders/${orderId}`);
  await page.getByRole("button", { name: /mark (as )?paid/i }).first().click();
  const paid = page.getByRole("dialog").getByRole("button", { name: /mark paid/i });
  if (await paid.count()) await paid.click();
  await page.getByRole("button", { name: /ready at hub|mark shipped/i }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /mark ready|mark shipped/i }).click();
  await expect(page.getByRole("button", { name: /mark delivered/i })).toBeVisible();

  await shopper.goto(url);
  await shopper.getByRole("button", { name: /it arrived, all good/i }).click();
  await shopper.getByRole("button", { name: /yes, confirm/i }).click();
  await expect(shopper.getByText(/thanks for confirming/i)).toBeVisible();
  await shopper.close();

  await page.reload();
  await expect(page.getByText(/buyer confirmed the item is as described/i).first()).toBeVisible();
});

test("a buyer's problem report appears in the admin and can be resolved", async ({ page, browser }) => {
  const shopper = await browser.newPage();
  await addToCart(shopper);
  const url = await checkoutPickupTransfer(shopper, "08035550004");
  const orderId = /\/order\/(JDH-\d+)/.exec(url)![1];

  await page.goto(`/admin/orders/${orderId}`);
  await page.getByRole("button", { name: /mark (as )?paid/i }).first().click();
  const paid = page.getByRole("dialog").getByRole("button", { name: /mark paid/i });
  if (await paid.count()) await paid.click();
  await page.getByRole("button", { name: /ready at hub|mark shipped/i }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /mark ready|mark shipped/i }).click();
  await expect(page.getByRole("button", { name: /mark delivered/i })).toBeVisible();

  await shopper.goto(url);
  await shopper.getByRole("button", { name: /report a problem/i }).click();
  await shopper.locator('select[name="reason"]').selectOption("wrong-item");
  await shopper.locator('textarea[name="details"]').fill("I received a different colour from the one I ordered.");
  await shopper.getByRole("button", { name: /send report/i }).click();
  await expect(shopper.getByText(/your payment stays in escrow/i).first()).toBeVisible();
  await shopper.close();

  await page.goto("/admin/orders?status=problems");
  await expect(page.getByText(orderId).first()).toBeVisible();
  await page.goto(`/admin/orders/${orderId}`);
  await expect(page.getByText(/problem reported by the buyer/i)).toBeVisible();
  await page.getByLabel(/release escrow/i).check();
  await page.locator('textarea[name="resolution"]').fill("Buyer happy to keep it after a call.");
  await page.getByRole("button", { name: /resolve and release escrow/i }).click();
  await expect(page.getByText(/escrow is released/i).first()).toBeVisible();
});
