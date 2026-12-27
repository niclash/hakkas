// SPDX-License-Identifier: GPL-2.0-only
import type {Page} from "@playwright/test";
import {ADMIN, expect, PROGRAMMER, test, type TestUser, VIEWER} from "./fixtures";
import {loggedIn, login} from "./ui";

// 06 §4.20, 02 §3.9: an admin adds, changes and removes users; everyone changes their password.

const row = (page: Page, user: string) => page.locator(`[data-testid=user-row][data-user="${user}"]`);

test("an admin adds a user, who logs in; changes the role, which ends their session; removes them",
    async ({page, engine, browser}) => {
    await loggedIn(page, engine.url, ADMIN);
    await page.getByTestId("users-open").click();
    await expect(page.getByTestId("user-row")).toHaveCount(4);
    await expect(row(page, "adam").getByTestId("user-remove")).toHaveCount(0);

    await page.getByTestId("user-add").click();
    await page.locator("#userName").fill("alice");
    await page.locator("#userPassword").fill("brand-new-pw");
    await page.locator("#userPassword2").fill("brand-new-px");
    await page.getByTestId("user-send").click();
    await expect(page.getByTestId("users-message")).toHaveText("There is a user of that name");
    await page.locator("#userName").fill("Åsa, L");
    await page.locator("#userRole").selectOption("operator");
    await page.getByTestId("user-send").click();
    await expect(page.getByTestId("users-message")).toHaveText("The two are not the same");
    await page.locator("#userPassword2").fill("brand-new-pw");
    await page.getByTestId("user-send").click();
    await expect(row(page, "Åsa, L").getByTestId("user-role")).toHaveValue("operator");

    const context = await browser.newContext();
    const theirs = await context.newPage();
    const asa: TestUser = {user: "Åsa, L", password: "brand-new-pw", role: "operator"};
    await loggedIn(theirs, engine.url, asa);
    await expect(theirs.getByTestId("user")).toHaveText("Åsa, L · operator");
    await expect(theirs.getByTestId("users-open")).toHaveCount(0);

    await row(page, "Åsa, L").getByTestId("user-role").selectOption("programmer");
    await expect(row(page, "Åsa, L").getByTestId("user-role")).toHaveValue("programmer");
    await expect(theirs.getByTestId("logout")).toHaveCount(0);
    await loggedIn(theirs, engine.url, asa);
    await expect(theirs.getByTestId("user")).toHaveText("Åsa, L · programmer");

    await row(page, "Åsa, L").getByTestId("user-remove").click();
    await page.getByTestId("user-remove-confirm").click();
    await expect(row(page, "Åsa, L")).toHaveCount(0);
    await expect(theirs.getByTestId("logout")).toHaveCount(0);
    await login(theirs, engine.url, asa);
    await expect(theirs.getByTestId("login-message")).toHaveText("Login failed");
    await context.close();

    // The last admin stays one; the list keeps the engine's role.
    await row(page, "adam").getByTestId("user-role").selectOption("viewer");
    await expect(page.getByTestId("users-message")).toHaveText("There must be an admin");
    await expect(row(page, "adam").getByTestId("user-role")).toHaveValue("admin");
    expect(engine.log()).not.toContain("brand-new-pw");
});

test("an admin gives a user a new password, also after a reload", async ({page, engine}) => {
    await loggedIn(page, engine.url, ADMIN);
    await page.reload();
    await page.getByTestId("users-open").click();
    await row(page, VIEWER.user).getByTestId("user-password").click();
    await page.locator("#userPassword").fill("seen-from-afar");
    await page.locator("#userPassword2").fill("seen-from-afar");
    await page.getByTestId("user-send").click();
    await expect(page.getByTestId("user-form")).toHaveCount(0);
    await page.getByTestId("dialog-ok").click();
    await page.getByTestId("logout").click();
    await login(page, engine.url, VIEWER);
    await expect(page.getByTestId("login-message")).toHaveText("Login failed");
    await loggedIn(page, engine.url, {...VIEWER, password: "seen-from-afar"});
});

test("everyone changes their own password, knowing the old one", async ({page, engine}) => {
    await loggedIn(page, engine.url);
    await expect(page.getByTestId("users-open")).toHaveCount(0);
    await page.getByTestId("user").click();
    await page.locator("#oldPassword").fill("not-it");
    await page.locator("#newPassword").fill("another-one");
    await page.locator("#newPassword2").fill("another-one");
    await page.getByTestId("dialog-ok").click();
    await expect(page.getByTestId("password-message")).toHaveText("The old password is not right");
    await expect(page.getByTestId("logout")).toBeVisible();
    await page.locator("#oldPassword").fill(PROGRAMMER.password);
    await page.getByTestId("dialog-ok").click();
    await expect(page.getByTestId("login-message")).toHaveText("Your password is changed: log in with the new one.");
    await login(page, engine.url, PROGRAMMER);
    await expect(page.getByTestId("login-message")).toHaveText("Login failed");
    await loggedIn(page, engine.url, {...PROGRAMMER, password: "another-one"});
});
