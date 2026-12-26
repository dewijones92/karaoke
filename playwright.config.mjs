import { defineConfig } from "@playwright/test";

const live = process.env.LIVE_URL?.replace(/\/*$/, "/");

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  fullyParallel: true,
  workers: 2,
  reporter: [["list"], ["junit", { outputFile: "reports/browser.xml" }]],
  use: {
    baseURL: live ?? "http://localhost:4173/karaoke/",
    channel: "chrome",
    launchOptions: { args: ["--autoplay-policy=user-gesture-required"] },
  },
  webServer: live ? undefined : { command: "node tests/e2e/serve.mjs dist 4173", url: "http://localhost:4173/karaoke/", reuseExistingServer: true },
});
