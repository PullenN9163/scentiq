import {defineConfig} from "@playwright/test";
import path from "node:path";
const artifactRoot=process.env.SCENTIQ_VISUAL_ARTIFACTS ?? path.resolve(import.meta.dirname,"../../../artifacts/frontend-redesign/browser");
// FIXTURE_PORT moves the fixtures off a busy port; BROWSER_CHANNEL=chrome uses an installed Chrome.
const origin=`http://127.0.0.1:${process.env.FIXTURE_PORT || 3100}`;
export default defineConfig({
  testDir:"./e2e",testMatch:["visual.spec.ts","atelier.spec.ts","blend.spec.ts","cutouts.spec.ts","browse.spec.ts","scentinel.spec.ts"],workers:2,fullyParallel:true,
  outputDir:path.join(artifactRoot,"results"),
  snapshotPathTemplate:path.join(artifactRoot,"snapshots","{arg}{ext}"),
  reporter:"list",use:{baseURL:origin,browserName:"chromium",channel:process.env.BROWSER_CHANNEL || undefined,trace:"retain-on-failure"},
  webServer:{command:"node e2e/fixtures/server.mjs",url:origin,reuseExistingServer:!process.env.CI,timeout:60000},
});
