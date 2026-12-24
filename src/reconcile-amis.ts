import "dotenv/config";

import { reconcileAmis } from "./pipeline/amis/reconcile.js";
import { loadConfig } from "./config/config.js";
async function main() {
  const cfg = loadConfig();

  const apply = process.argv.includes("--apply");

  await reconcileAmis(cfg, apply);
}

main().catch((error) => {
  console.error("[AMIS_RECONCILE_FAILED]", error);

  process.exitCode = 1;
});
