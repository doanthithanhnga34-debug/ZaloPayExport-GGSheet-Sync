import { Config } from "../../config/config.js";
import { log, setRunId } from "../../logger.js";
import { AMIS_SCHEMA, mapAmis } from "../../processing/amis/mapper.js";
import { Cell, toRow } from "../../schema/schema.js";
import { AMISApiClient } from "../../services/api/amis/amis.service.js";
import { SheetClient, UpsertStats } from "../../services/sheet/sheet.js";
import crypto from "crypto";
import { withRetry } from "../../utils/retry.js";
import {
  configureAuth,
  createRefreshToken,
  getAuth,
  initializeAuth,
  isTokenExpired,
} from "../../auth/amis/refreshToken.service.js";

export async function fetchAmisRows(cfg: Config): Promise<Cell[][]> {
  const url =
    cfg.AMIS_BASE_URL + "/g2/api/report/v1/report/dynamic/v2/paging_filter";
  const api = new AMISApiClient({
    url: url,
    token: cfg.AMIS_TOKEN,
  });

  const logs = await api.fetchAll(100);
  const unique = [...new Map(logs.map((t) => [t.detail_id, t])).values()];
  const rec = mapAmis(unique[0]);
  console.log("mapper keys:", Object.keys(rec));
  console.log(
    "schema keys:",
    AMIS_SCHEMA.columns.map((c) => c.key),
  );
  return unique.map((t) => toRow(AMIS_SCHEMA, mapAmis(t)));
}

// export async function buildAmisSync(cfg: Config): Promise<UpsertStats> {
//   setRunId(crypto.randomBytes(4).toString("hex"));
//   log.info("Start run one");
//   const url =
//     cfg.AMIS_BASE_URL + "/g2/api/report/v1/report/dynamic/v2/paging_filter";

//   configureAuth(
//     createRefreshToken({
//       baseUrl: cfg.AMIS_BASE_URL,
//       deviceId: cfg.AMIS_X_DEVICE,
//       tenantId: cfg.AMIS_TENANT_ID,
//       databaseId: cfg.AMIS_DATABASE_ID,
//       mid: cfg.AMIS_USER_ID,
//     }),
//   );
//   await initializeAuth();
//   const api = new AMISApiClient({
//     url: url,
//     token: cfg.AMIS_TOKEN,
//   });
//   const translogs = await withRetry(
//     "Fetch Zalopay api, ",
//     cfg.MAX_RETRIES,
//     () => api.fetchAll(100),
//   );

//   const unique = [
//     ...new Map(translogs.map((t) => [t.purchase_ledger_id, t])).values(),
//   ];
//   log.info("Fetched transactions", {
//     fetched: translogs.length,
//     unique: unique.length,
//   });
//   const matrix = unique.map((t) => toRow(AMIS_SCHEMA, mapAmis(t)));

//   const sheet = new SheetClient(
//     cfg.GSHEET_AMIS_ID,
//     cfg.GSHEET_AMIS_TAB,
//     AMIS_SCHEMA,
//   );
//   const stats = await withRetry("Write to ggsheet", cfg.MAX_RETRIES, () =>
//     sheet.upsert(matrix),
//   );
//   log.info("Run successfully", { ...stats });
//   return stats;
// }


export async function buildAmisSync(
  cfg: Config,
): Promise<UpsertStats> {
  setRunId(crypto.randomBytes(4).toString("hex"));

  log.info("[AMIS_SYNC_STARTED]");

  const url =
    cfg.AMIS_BASE_URL +
    "/g2/api/report/v1/report/dynamic/v2/paging_filter";

  configureAuth(
    createRefreshToken({
      baseUrl: cfg.AMIS_BASE_URL,
      deviceId: cfg.AMIS_X_DEVICE,
      tenantId: cfg.AMIS_TENANT_ID,
      databaseId: cfg.AMIS_DATABASE_ID,
      mid: cfg.AMIS_USER_ID,
    }),
  );

  await initializeAuth();

  // =============================
  // TEST REFRESH TOKEN
  // =============================

  const oldAuth = await getAuth();

  const newAuth = await getAuth(true);

  log.info("[AMIS_REFRESH_TEST]", {
    tokenChanged:
      oldAuth.accessToken !== newAuth.accessToken,

    oldExpired: oldAuth.tokenExpired,
    newExpired: newAuth.tokenExpired,

    sessionChanged:
      oldAuth.sessionId !== newAuth.sessionId,

    amisSessionChanged:
      oldAuth.amisSessionId !== newAuth.amisSessionId,

    isExpired: isTokenExpired(newAuth.accessToken, 0),
  });

  // =============================
  // END TEST
  // =============================

  const api = new AMISApiClient({
    url: url,
    token: cfg.AMIS_TOKEN,
  });

  const translogs = await withRetry(
    "Fetch AMIS API",
    cfg.MAX_RETRIES,
    () => api.fetchAll(100),
  );

  const unique = [
    ...new Map(
      translogs.map((t) => [t.purchase_ledger_id, t]),
    ).values(),
  ];

  log.info("Fetched transactions", {
    fetched: translogs.length,
    unique: unique.length,
  });

  const matrix = unique.map((t) =>
    toRow(AMIS_SCHEMA, mapAmis(t)),
  );

  const sheet = new SheetClient(
    cfg.GSHEET_AMIS_ID,
    cfg.GSHEET_AMIS_TAB,
    AMIS_SCHEMA,
  );

  const stats = await withRetry(
    "Write to Google Sheets",
    cfg.MAX_RETRIES,
    () => sheet.upsert(matrix),
  );

  log.info("[AMIS_SYNC_COMPLETED]", { ...stats });

  return stats;
}