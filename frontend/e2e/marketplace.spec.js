import { expect, test } from "@playwright/test";
import { apiCall, inSeconds, loginToken, newUser, signIn } from "./helpers";

test.describe("BidZone end to end", () => {
  test("visitor can browse, filter by category and open an auction @mobile", async ({ page }) => {
    await page.goto("/browse");
    await expect(page.getByRole("heading", { name: "Explore auctions" })).toBeVisible();
    await page.getByRole("button", { name: "Electronics" }).click();
    await expect(page).toHaveURL(/category=electronics/);
    const first = page.locator("a[href^='/auctions/']").first();
    await expect(first).toBeVisible();
    await first.click();
    await expect(page.getByRole("heading", { name: "Price history" })).toBeVisible();
  });

  test("user registers, lists an item and sees it live", async ({ page }) => {
    const email = `e2e-seller-${Date.now()}@test.com`;
    await page.goto("/register");
    await page.getByLabel("Full name").fill("E2E Seller");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("password123");
    await page.getByRole("button", { name: /create account/i }).click();
    await expect(page.getByText("Resend link")).toBeVisible();

    await page.goto("/create");
    await page.getByPlaceholder(/e\.g\./).fill("E2E Vintage Typewriter");
    await page.getByRole("button", { name: "Collectibles" }).click();
    const money = page.locator("input[type=number]");
    await money.nth(0).fill("5000");
    await money.nth(1).fill("250");
    await page.getByRole("button", { name: /publish auction/i }).click();
    await expect(page).toHaveURL(/\/auctions\/\d+$/);
    await expect(page.getByRole("heading", { name: "E2E Vintage Typewriter" })).toBeVisible();
  });

  test("bidding with auto-bid answers a rival instantly", async ({ page, request }) => {
    const seller = await newUser(request, "s");
    const rival = await newUser(request, "r");
    const created = await apiCall(request, "POST", "/auctions", {
      token: seller.token,
      data: { title: `E2E Auto ${Date.now()}`, starting_price: 1000, min_increment: 100, starts_at: inSeconds(-5), ends_at: inSeconds(3600), category: "art" },
    });
    const bidder = await newUser(request, "b");
    await signIn(page, bidder.token);
    await page.goto(`/auctions/${created.body.id}`);

    await page.getByText("Bid automatically").click();
    await page.getByLabel("Auto-bid maximum").fill("3000");
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByText("Auto-bid is on")).toBeVisible();
    await expect(page.getByText("You're winning")).toBeVisible();

    const rivalBid = await apiCall(request, "POST", `/auctions/${created.body.id}/bids`, { token: rival.token, data: { amount: 1500 } });
    expect(rivalBid.body.outbid_by_auto_bid).toBe(true);
    // The live stream updates the open page without a refresh.
    await expect(page.locator("p[class*='sm:text-5xl']")).toContainText("1,600");
    await expect(page.getByText("You're winning")).toBeVisible();
  });

  test("winner pays and reviews the seller", async ({ page, request }) => {
    const seller = await newUser(request, "ps");
    const winner = await newUser(request, "pw");
    const created = await apiCall(request, "POST", "/auctions", {
      token: seller.token,
      data: { title: `E2E Pay ${Date.now()}`, starting_price: 2000, min_increment: 100, starts_at: inSeconds(-5), ends_at: inSeconds(4), category: "books" },
    });
    await apiCall(request, "POST", `/auctions/${created.body.id}/bids`, { token: winner.token, data: { amount: 2100 } });
    await page.waitForTimeout(4500);
    await apiCall(request, "POST", `/auctions/${created.body.id}/settle`, { token: seller.token });

    await signIn(page, winner.token);
    await page.goto(`/auctions/${created.body.id}`);
    const config = await apiCall(request, "GET", "/payments/config");
    test.skip(config.body.mode !== "demo", "Razorpay keys are set; the demo checkout is not available");

    await page.getByRole("button", { name: "Pay ₹2,100" }).click();
    await page.getByRole("button", { name: /Simulate paying/ }).click();
    await expect(page.getByText("Paid ₹2,100", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "5 stars" }).click();
    await page.getByRole("button", { name: "Submit review" }).click();
    await expect(page.getByText("Your review")).toBeVisible();

    await page.goto(`/users/${seller.user.id}`);
    await expect(page.getByText("5.0").first()).toBeVisible();
  });

  test("admin can open moderation and regular users cannot", async ({ page, request }) => {
    const user = await newUser(request, "plain");
    await signIn(page, user.token);
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin" })).toHaveCount(0);

    const admin = await loginToken(request, "demo@bidzone.local");
    await page.evaluate((t) => localStorage.setItem("bidzone_token", t), admin);
    await page.addInitScript((t) => window.localStorage.setItem("bidzone_token", t), admin);
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin" })).toBeVisible();
    await expect(page.getByText("Paid volume")).toBeVisible();
  });

  test("forgot password never reveals whether an account exists", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page.getByRole("heading", { name: "Forgot password" })).toBeVisible();
    await page.getByLabel("Email").fill(`nobody-${Date.now()}@test.com`);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByText(/If an account exists/)).toBeVisible();
  });
});
