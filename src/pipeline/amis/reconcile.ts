import {
  configureAuth,
  createRefreshToken,
  initializeAuth,
} from "../../auth/amis/refreshToken.service.js";
import { Config } from "../../config/config.js";
import { AMIS_SCHEMA } from "../../processing/amis/mapper.js";
import { AMISApiClient } from "../../services/api/amis/amis.service.js";
import { SheetClient } from "../../services/sheet/sheet.js";
import { backupAmisToGCS } from "../../services/storage/backup.service.js";
import { getCurrentMonthRange } from "../../utils/date.helper.js";
import fs from "node:fs/promises";
import path from "node:path";

function normalize(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/^'+/, "");
}

function normalizeDate(value: unknown): string {
  const text = normalize(value);

  // YYYY-MM-DD
  const iso = text.match(/^(\d{4}-\d{2}-\d{2})/);

  if (iso) return iso[1];

  // DD-MM-YYYY hoặc DD/MM/YYYY
  const local = text.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);

  if (local) {
    return `${local[3]}-${local[2]}-${local[1]}`;
  }

  return "";
}

export async function reconcileAmis(
  cfg: Config,
  apply = false,
) {
  console.log("[AMIS_RECONCILE_STARTED]");

  // 1. Khởi tạo AMIS Authentication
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

  const url = cfg.AMIS_BASE_URL + cfg.AMIS_FILTER_REPORT;
  const api = new AMISApiClient({
    url: url,
    token: cfg.AMIS_TOKEN,
  });

  // 2. Khởi tạo Sheet Client
  const sheet = new SheetClient(
    cfg.GSHEET_AMIS_ID,
    cfg.GSHEET_AMIS_TAB,
    AMIS_SCHEMA,
  );

  // 3. Đọc song song hai nguồn dữ liệu
  const [amisRows, sheetValues] = await Promise.all([
    api.fetchAll(100),
    sheet.readRows(),
  ]);

  console.log("\n=== NK03509/T12 - AMIS CURRENT ROWS ===");


  if (sheetValues.length === 0) {
    throw new Error("[RECONCILE] Sheet is empty");
  }

  const headers = sheetValues[0].map(normalize);

  function getColumn(header: string): number {
    const index = headers.indexOf(header);

    if (index === -1) {
      throw new Error(`[RECONCILE] Missing column: ${header}`);
    }

    return index;
  }

  const idPos = getColumn("Id");
  const refnoPos = getColumn("Số chứng từ");
  const datePos = getColumn("Ngày hạch toán");
  const itemCodePos = getColumn("Mã hàng");
  const itemNamePos = getColumn("Tên hàng");

  // 5. Chuẩn hóa dữ liệu Sheet
  const sheetRows = sheetValues
    .slice(1)
    .map((row, index) => ({
      rowNo: index + 2,
      id: normalize(row[idPos]),
      refno: normalize(row[refnoPos]),
      postedDate: normalizeDate(row[datePos]),
      itemCode: normalize(row[itemCodePos]),
      itemName: normalize(row[itemNamePos]),
    }))
    .filter((row) => row.id || row.refno);

  // 6. Lọc đúng phạm vi thời gian AMIS
  const { fromDate, toDate } = getCurrentMonthRange();

  const invalidDateRows = sheetRows.filter((row) => !row.postedDate);

  const currentSheetRows = sheetRows.filter(
    (row) =>
      row.postedDate && row.postedDate >= fromDate && row.postedDate <= toDate,
  );

  const outOfDateRange = sheetRows.filter(
    (row) =>
      row.postedDate && (row.postedDate < fromDate || row.postedDate > toDate),
  );

  // 7. Tạo Set chứa ID và số chứng từ
  const amisIds = new Set(
    amisRows.map((row) => normalize(row.purchase_ledger_id)).filter(Boolean),
  );

  const amisRefnos = new Set(
    amisRows.map((row) => normalize(row.refno)).filter(Boolean),
  );

  const sheetIds = new Set(
    currentSheetRows.map((row) => row.id).filter(Boolean),
  );

  const sheetRefnos = new Set(
    currentSheetRows.map((row) => row.refno).filter(Boolean),
  );

  // 8. Chứng từ có trên Sheet nhưng không có trên AMIS
  const missingRefnosInAmis = [...sheetRefnos].filter(
    (refno) => !amisRefnos.has(refno),
  );

  const missingRefnoSet = new Set(missingRefnosInAmis);

  const missingVoucherRows = currentSheetRows.filter((row) =>
    missingRefnoSet.has(row.refno),
  );

  // 9. Chứng từ có trên AMIS nhưng chưa có trên Sheet
  const missingRefnosInSheet = [...amisRefnos].filter(
    (refno) => !sheetRefnos.has(refno),
  );

  // 10. Dòng hàng dư trên Sheet
  const missingIdsInAmis = currentSheetRows.filter(
    (row) => row.id && !amisIds.has(row.id),
  );

  // Chứng từ vẫn tồn tại nhưng ID dòng hàng không còn
  const staleDetailRows = missingIdsInAmis.filter((row) =>
    amisRefnos.has(row.refno),
  );

  // 11. Dòng hàng chưa có trên Sheet
  const missingIdsInSheet = amisRows.filter((row) => {
    const id = normalize(row.purchase_ledger_id);
    return id && !sheetIds.has(id);
  });
  const idGroups = new Map<string, typeof sheetRows>();

  for (const row of currentSheetRows) {
    if (!row.id) continue;

    const group = idGroups.get(row.id) ?? [];

    group.push(row);

    idGroups.set(row.id, group);
  }

  const duplicateRows = [...idGroups.values()]
    .filter((group) => group.length > 1)
    .flat();

  // 13. Tổng hợp theo số chứng từ
  const missingVouchers = missingRefnosInAmis.map((refno) => {
    const rows = missingVoucherRows.filter((row) => row.refno === refno);

    return {
      refno,
      postedDate: rows[0]?.postedDate,
      totalRows: rows.length,
      sheetRowNumbers: rows.map((row) => row.rowNo).join(", "),
    };
  });

  const summary = {
    fromDate,
    toDate,
    amisRows: amisRows.length,
    sheetRows: sheetRows.length,
    sheetRowsInRange: currentSheetRows.length,
    difference: currentSheetRows.length - amisRows.length,

    amisUniqueVouchers: amisRefnos.size,
    sheetUniqueVouchers: sheetRefnos.size,

    missingVouchersInAmis: missingRefnosInAmis.length,
    missingVouchersInSheet: missingRefnosInSheet.length,

    missingVoucherRows: missingVoucherRows.length,
    missingIdsInAmis: missingIdsInAmis.length,
    staleDetailRows: staleDetailRows.length,
    missingIdsInSheet: missingIdsInSheet.length,

    duplicateRows: duplicateRows.length,
    outOfDateRange: outOfDateRange.length,
    invalidDateRows: invalidDateRows.length,
  };

  // 14. In kết quả
  console.log("[AMIS_RECONCILE_SUMMARY]", summary);

  console.log("\n=== CHỨNG TỪ KHÔNG CÒN TRÊN AMIS ===");
  console.table(missingVouchers);

  console.log("\n=== CHI TIẾT DÒNG HÀNG KHÔNG CÒN TRÊN AMIS ===");
  console.table(missingIdsInAmis);

  console.log("\n=== CHỨNG TỪ CÒN NHƯNG DƯ DÒNG HÀNG ===");
  console.table(staleDetailRows);

  console.log("\n=== CHỨNG TỪ CHƯA CÓ TRÊN SHEET ===");
  console.table(missingRefnosInSheet);

  console.log("\n=== ID TRÙNG TRÊN SHEET ===");
  console.table(duplicateRows);

  console.log("\n=== DỮ LIỆU NGOÀI KHOẢNG THỜI GIAN ===");
  console.table(outOfDateRange);

  console.log("\n=== NGÀY KHÔNG ĐỌC ĐƯỢC ===");
  console.table(invalidDateRows);

  console.log("[AMIS_RECONCILE_COMPLETED]");
  if (apply) {
  if (
    amisRows.length === 0 ||
    amisIds.size !== amisRows.length ||
    missingIdsInSheet.length > 0 ||
    duplicateRows.length > 0 ||
    invalidDateRows.length > 0 ||
    outOfDateRange.length > 0
  ) {
    throw new Error(
      "[AMIS_RECONCILE] Safety validation failed",
    );
  }

 const rowsToDelete = missingIdsInAmis;
 if (rowsToDelete.length === 0) {
  console.log("[AMIS_RECONCILE_NO_CHANGES]", {
    message: "No stale rows found",
  });

  return { summary, deleted: 0 };
}
  if (
  sheetRows.length - rowsToDelete.length !== amisRows.length
) {
  throw new Error(
    "[AMIS_RECONCILE] Row count mismatch. Abort deletion.",
  );
}

  // Đọc lại Sheet để kiểm tra vị trí dòng chưa thay đổi
  const latestValues = await sheet.readRows();

  if (
    JSON.stringify(latestValues) !==
    JSON.stringify(sheetValues)
  ) {
    throw new Error(
      "[AMIS_RECONCILE] Sheet changed during reconciliation",
    );
  }

  // Backup toàn bộ giá trị Sheet trước khi xóa
  const backupDir = path.resolve(
  cfg.WORK_DIR,
  "reconcile-backups",
);
  if (!cfg.AMIS_BACKUP_BUCKET) {
  throw new Error(
    "[AMIS_BACKUP_ERROR] Missing AMIS_BACKUP_BUCKET",
  );
}

const backupUri = await backupAmisToGCS({
  bucket: cfg.AMIS_BACKUP_BUCKET,
  data: {
    createdAt: new Date().toISOString(),
    spreadsheetId: cfg.GSHEET_AMIS_ID,
    tab: cfg.GSHEET_AMIS_TAB,
    fromDate,
    toDate,
    summary,
    rowsToDelete,
    sheetValues: latestValues,
  },
});

console.log("[AMIS_RECONCILE_BACKUP]", {
  backupUri,
});

  await fs.mkdir(backupDir, { recursive: true });

  const backupFile = path.join(
    backupDir,
    `amis-${Date.now()}.json`,
  );

  await fs.writeFile(
    backupFile,
    JSON.stringify(latestValues, null, 2),
    "utf8",
  );

  console.log("[AMIS_RECONCILE_BACKUP]", {
    backupFile,
  });

  const deleted = await sheet.deleteRows(
    rowsToDelete.map((row) => row.rowNo),
  );

  console.log("[AMIS_RECONCILE_DELETED]", {
    deleted,
    ids: rowsToDelete.map((row) => row.id),
  });
} else {
  console.log("[AMIS_RECONCILE_DRY_RUN]", {
    rowsToDelete: missingIdsInAmis.length,
  });
}

  return {
    summary,
    missingVouchers,
    missingVoucherRows,
    missingIdsInAmis,
    missingIdsInSheet,
    missingRefnosInSheet,
    staleDetailRows,
    duplicateRows,
    outOfDateRange,
    invalidDateRows,
  };
}
