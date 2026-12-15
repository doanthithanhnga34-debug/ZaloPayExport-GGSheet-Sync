import { Config } from "../../config/config.js";
import { log, setRunId } from "../../logger.js";
import {
  AMIS_SCHEMA,
  buildInventoryMap,
  mapAmis,
} from "../../processing/amis/mapper.js";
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
import { formatAmisInvoiceGroups } from "../../services/api/amis/amis.formater.js";

export async function fetchAmisRows(cfg: Config): Promise<Cell[][]> {
  const url =
    cfg.AMIS_BASE_URL + "/g2/api/report/v1/report/dynamic/v2/paging_filter";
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
  const api = new AMISApiClient({
    url: url,
    token: cfg.AMIS_TOKEN,
  });

  const translogs = await withRetry(
    "Fetch AMIS purchase report",
    cfg.MAX_RETRIES,
    () => api.fetchAll(100),
  );
  const inventoryItems = await withRetry(
    "Fetch AMIS inventory",
    cfg.MAX_RETRIES,
    () => api.fetchInvAllPage(100),
  );

  const inventoryMap = buildInventoryMap(inventoryItems);

  const unique = [
    ...new Map(
      translogs.map((item) => [item.purchase_ledger_id, item]),
    ).values(),
  ];
  log.info("[AMIS_PURCHASE_FETCH_COMPLETED]", {
    fetched: translogs.length,
    unique: unique.length,
  });
  const records = unique.map((item) => mapAmis(item, inventoryMap));

  const matched = records.filter((item) => item.closing_quantity !== "").length;

  log.info("[AMIS_INVENTORY_MATCH]", {
    purchaseRows: unique.length,
    inventoryItems: inventoryItems.length,
    uniqueInventoryCodes: inventoryMap.size,
    matched,
    unmatched: unique.length - matched,
  });
  return records.map((record) => toRow(AMIS_SCHEMA, record));
}

export async function buildAmisSync(cfg: Config): Promise<UpsertStats> {
  setRunId(crypto.randomBytes(4).toString("hex"));
  const startedAt = Date.now();
  log.info("[AMIS_SYNC_STARTED]");
  const matrix = await fetchAmisRows(cfg);

  const sheet = new SheetClient(
    cfg.GSHEET_AMIS_ID,
    cfg.GSHEET_AMIS_TAB,
    AMIS_SCHEMA,
  );

  const stats = await withRetry("Write to Google Sheets", cfg.MAX_RETRIES, () =>
    sheet.upsert(matrix),
  );
  await formatAmisInvoiceGroups(cfg.GSHEET_AMIS_ID, cfg.GSHEET_AMIS_TAB);
  log.info("[AMIS_SYNC_COMPLETED]", {
    ...stats,
    durationMs: Date.now() - startedAt,
  });

  return stats;
}
