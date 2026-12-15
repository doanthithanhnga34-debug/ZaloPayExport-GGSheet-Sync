import { google, type sheets_v4 } from "googleapis";
import { AMIS_SCHEMA } from "../../../processing/amis/mapper.js";
import { log } from "../../../logger.js";


const GROUP_COLORS: sheets_v4.Schema$Color[] = [
  {
    red: 225 / 255,
    green: 239 / 255,
    blue: 1,
  },
  {
    red: 1,
    green: 1,
    blue: 1,
  },
];

function columnLetter(index: number): string {
  let result = "";

  while (index > 0) {
    index--;

    result =
      String.fromCharCode(65 + (index % 26)) + result;

    index = Math.floor(index / 26);
  }

  return result;
}

function normalize(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/^'+/, "");
}

export async function formatAmisInvoiceGroups(
  spreadsheetId: string,
  tabName: string,
): Promise<void> {
  const startedAt = Date.now();

  const auth = new google.auth.GoogleAuth({
    scopes: [
      "https://www.googleapis.com/auth/spreadsheets",
    ],
  });

  const api = google.sheets({
    version: "v4",
    auth,
  });

  const metadata = await api.spreadsheets.get({
    spreadsheetId,
    fields: "sheets(properties(sheetId,title))",
  });

  const sheetId = metadata.data.sheets?.find(
    (sheet) => sheet.properties?.title === tabName,
  )?.properties?.sheetId;

  if (sheetId == null) {
    throw new Error(`[AMIS_FORMAT] Tab not found: ${tabName}`);
  }


  const invoiceIndex = AMIS_SCHEMA.columns.findIndex(
    (column) => column.key === "inv_no",
  );

  const refIndex = AMIS_SCHEMA.columns.findIndex(
    (column) => column.key === "refno",
  );

  if (invoiceIndex === -1 || refIndex === -1) {
    throw new Error("[AMIS_FORMAT] Missing invoice column");
  }

  const columnCount = AMIS_SCHEMA.columns.length;
  const lastColumn = columnLetter(columnCount);

  const escapedTab = `'${tabName.replace(/'/g, "''")}'`;

  const response = await api.spreadsheets.values.get({
    spreadsheetId,
    range: `${escapedTab}!A2:${lastColumn}`,
    valueRenderOption: "UNFORMATTED_VALUE",
  });

  const rows = response.data.values ?? [];

  if (rows.length === 0) return;

  const groups = rows.map((row) => {
    const invoiceNo = normalize(row[invoiceIndex]);
    const refNo = normalize(row[refIndex]);

    if (!invoiceNo && !refNo) return "";

    return JSON.stringify([refNo, invoiceNo]);
  });

  const requests: sheets_v4.Schema$Request[] = [];

  let groupStart = 0;
  let colorIndex = 0;

  for (let i = 1; i <= groups.length; i++) {
    const isLast = i === groups.length;

    const isNewGroup =
      !isLast && groups[i] !== groups[groupStart];

    if (!isLast && !isNewGroup) {
      continue;
    }

    const color = groups[groupStart]
      ? GROUP_COLORS[colorIndex % GROUP_COLORS.length]
      : GROUP_COLORS[1];

    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: groupStart + 1,
          endRowIndex: i + 1,
          startColumnIndex: 0,
          endColumnIndex: columnCount,
        },
        cell: {
          userEnteredFormat: {
            backgroundColorStyle: {
              rgbColor: color,
            },
          },
        },
        fields: "userEnteredFormat.backgroundColorStyle",
      },
    });

    if (groups[groupStart]) {
      colorIndex++;
    }

    groupStart = i;
  }

  await api.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests,
    },
  });

  log.info("[AMIS_INVOICE_FORMAT_COMPLETED]", {
    totalRows: rows.length,
    groups: requests.length,
    durationMs: Date.now() - startedAt,
  });
}