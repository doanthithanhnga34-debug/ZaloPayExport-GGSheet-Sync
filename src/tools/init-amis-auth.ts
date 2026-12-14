import { decodeJwt } from "../auth/amis/refreshToken.service.js";
import { loadConfig } from "../config/config.js";
import { saveAuth } from "../services/api/amis/amisAuthStore.js";


const cfg = loadConfig();

async function main(): Promise<void> {
  const payload = decodeJwt(cfg.AMIS_TOKEN);

  if (!payload?.exp || payload.exp <= Date.now() / 1000) {
    throw new Error("AMIS access token is invalid or expired");
  }

  await saveAuth({
    accessToken: cfg.AMIS_TOKEN,
    sessionId: cfg.AMIS_SESSIONID,
    amisSessionId: cfg.AMIS_AMIS_SESSION_ID,
    tokenExpired: new Date(payload.exp * 1000).toISOString(),
  });

  console.log("[AMIS_AUTH_SEED_COMPLETED]");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});