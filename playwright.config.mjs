import { defineConfig, devices } from "@playwright/test";

const live = process.env.LIVE_URL?.replace(/\/*$/, "/");
const chrome = { channel: "chrome", launchOptions: { args: ["--autoplay-policy=user-gesture-required"] } };
const phone = (name, more = {}) => ({ use: { ...devices[name], ...more }, testMatch: "phone.spec.mjs" });

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  fullyParallel: true,
  workers: 2,
  reporter: [["list"], ["junit", { outputFile: "reports/browser.xml" }]],
  use: { baseURL: live ?? "http://localhost:4173/karaoke/", serviceWorkers: "block" },
  projects: [
    { name: "laptop", use: chrome, testIgnore: ["phone.spec.mjs", "app.spec.mjs"] },
    { name: "app", use: { ...chrome, serviceWorkers: "allow" }, testMatch: "app.spec.mjs" },
    { name: "android", ...phone("Pixel 7", chrome) },
    { name: "small-android", ...phone("Galaxy S8", chrome) },
    { name: "iphone", ...phone("iPhone 14") },
    { name: "small-iphone", ...phone("iPhone SE") },
    { name: "tablet", ...phone("iPad (gen 7)") },
  ],
  webServer: live
    ? undefined
    : [
        { command: "node tests/e2e/serve.mjs dist 4173", url: "http://localhost:4173/karaoke/", reuseExistingServer: true },
        { command: "node tests/e2e/serve.mjs sample 4174", url: "http://localhost:4174/karaoke/", reuseExistingServer: true },
      ],
});
