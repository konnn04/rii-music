// node web/src/lib/appDownload.test.ts
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Only computerOs is tested: leave the app's other modules out.
registerHooks({
  resolve: (spec, ctx, next) => (spec.startsWith("node:") || spec.includes("appDownload") ? next(spec, ctx) : { url: "data:text/javascript,export const useQuery=0,api=0,isDesktop=()=>false", shortCircuit: true }),
});
const { computerOs } = await import("./appDownload.ts");

const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const cases: [string, number, string | null][] = [
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36", 10, "windows"],
  [mac, 0, "mac"],
  [mac, 5, null], // iPad
  ["Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", 0, "linux"],
  ["Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", 0, "linux"],
  ["Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36", 0, null],
  ["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36", 0, null],
  ["Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36", 5, null],
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", 5, null],
  ["Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/94.0.4606.128 Safari/537.36", 0, null],
];
for (const [ua, touch, want] of cases) assert.equal(computerOs(ua, touch), want, ua);
console.log(`ok: ${cases.length} devices`);
