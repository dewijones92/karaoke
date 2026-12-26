import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  fullyParallel: true,
  workers: 2,
  reporter: [["list"], ["json", { outputFile: "test-results/report.json" }]],
  use: {
    baseURL: "http://localhost:4173/karaoke/",
    channel: "chrome",
    launchOptions: { args: ["--autoplay-policy=user-gesture-required"] },
  },
  webServer: { command: "node tests/e2e/serve.mjs dist 4173", url: "http://localhost:4173/karaoke/", reuseExistingServer: true },
});
