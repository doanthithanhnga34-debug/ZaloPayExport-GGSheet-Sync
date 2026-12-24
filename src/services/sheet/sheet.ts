import { google, sheets_v4 } from "googleapis";
import { SyncError, TransientError } from "../../error.js";

import { log } from "../../logger.js";
import { Cell, TabSchema } from "../../schema/schema.js";

const SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];
const TRANSIENT_STATUS = new Set([429, 500, 502, 503, 504]);
const NETWORK_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
]);
const NUMBER_PATTERN = "#,##0";

function colLetter(n: number): string {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) {
    s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  }
  return s;
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export interface UpsertStats {
  inserted: number;
  updated: number;
  unchanged: number;
}

function wrapError(e: unknown): SyncError {
  const err = e as {
    code?: number | string;
    status?: number;
    message?: string;
  };
  const status = Number(err.code ?? err.status);
  const msg = err.message ?? String(e);

  if (TRANSIENT_STATUS.has(status) || NETWORK_CODES.has(String(err.code))) {
    return new TransientError(`Sheets API ${status || err.code}: ${msg}`, {
      cause: e,
    });
  }
  if (status === 403) {
    return new SyncError(
      `Không có quyền (403). Hãy chia sẻ Google Sheet cho email service account (quyền Editor), ` +
        `và kiểm tra đã bật Google Sheets API. Chi tiết: ${msg}`,
      { cause: e },
    );
  }
  if (status === 404) {
    return new SyncError(
      `Không tìm thấy Google Sheet (404). Kiểm tra lại GSHEET_BANK_ID. Chi tiết: ${msg}`,
      { cause: e },
    );
  }
  return new SyncError(`Lỗi Sheets API: ${msg}`, { cause: e });
}
function sortKeyOf(v: unknown): string {
  const m = String(v).match(/^(\d{2})-(\d{2})-(\d{4}) (.*)$/);
  return m ? `${m[3]}-${m[2]}-${m[1]} ${m[4]}` : String(v);
}
export class SheetClient {
  private api: sheets_v4.Sheets | null = null;

  constructor(
    private readonly sheetId: string,
    private readonly tab: string,
    private readonly schema: TabSchema,
  ) {}

  // private async getApi(): Promise<sheets_v4.Sheets> {
  //   if (!this.api) {
  //     const auth = new google.auth.GoogleAuth({
  //       scopes: SCOPES,
  //     });

  //     const client = await auth.getClient();

  //     const { token } = await client.getAccessToken();

  //     log.info("[GOOGLE_AUTH_RESULT]", {
  //       authenticated: Boolean(token),
  //     });

  //     this.api = google.sheets({
  //       version: "v4",
  //       auth,
  //     });
  //   }

  //   return this.api;
  // }
  private async getApi(): Promise<sheets_v4.Sheets> {
    if (!this.api) {
      const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;

      const auth = new google.auth.GoogleAuth({
        scopes: SCOPES,

        ...(credentialsPath ? { keyFilename: credentialsPath } : {}),
      });

      const client = await auth.getClient();
      const credentials = await auth.getCredentials();
      const { token } = await client.getAccessToken();

      log.info("[GOOGLE_AUTH_RESULT]", {
        authenticated: Boolean(token),
        credentialsPath: credentialsPath ?? "ADC",
        serviceAccount: credentials.client_email,
        clientType: client.constructor.name,
        scopes: SCOPES,
        tab: this.tab,
      });

      this.api = google.sheets({
        version: "v4",
        auth,
      });
    }

    return this.api;
  }

  private async ensureTab(api: sheets_v4.Sheets): Promise<number> {
    const meta = await api.spreadsheets.get({
      spreadsheetId: this.sheetId,
      fields: "sheets.properties(sheetId,title)",
    });

    const found = meta.data.sheets?.find(
      (s) => s.properties?.title === this.tab,
    );
    const existingId = found?.properties?.sheetId;
    if (existingId != null) return existingId;
    const res = await api.spreadsheets.batchUpdate({
      spreadsheetId: this.sheetId,
      requestBody: {
        requests: [{ addSheet: { properties: { title: this.tab } } }],
      },
    });
    const createdId = res.data.replies?.[0]?.addSheet?.properties?.sheetId;
    if (createdId == null)
      throw new SyncError("Created new tab  but do not get sheet id ");
    log.info("created new tab", { tab: this.tab });
    return createdId;
  }

  private async applyNumberFormats(
    api: sheets_v4.Sheets,
    tabId: number,
  ): Promise<void> {
    const requests: sheets_v4.Schema$Request[] = [];

    for (const [idx, c] of this.schema.columns.entries()) {
      let numberFormat: sheets_v4.Schema$NumberFormat;

      switch (c.type) {
        case "number":
          numberFormat = {
            type: "NUMBER",
            pattern: c.numberFormat ?? NUMBER_PATTERN,
          };
          break;

        case "text":
          numberFormat = {
            type: "TEXT",
            pattern: "@",
          };
          break;

        default:
          continue;
      }

      requests.push({
        repeatCell: {
          range: {
            sheetId: tabId,
            startRowIndex: 1,
            startColumnIndex: idx,
            endColumnIndex: idx + 1,
          },
          cell: {
            userEnteredFormat: {
              numberFormat,
            },
          },
          fields: "userEnteredFormat.numberFormat",
        },
      });
    }

    if (requests.length === 0) return;

    await api.spreadsheets.batchUpdate({
      spreadsheetId: this.sheetId,
      requestBody: { requests },
    });
  }

  async upsert(matrix: Cell[][]): Promise<UpsertStats> {
    const headers = this.schema.columns.map((c) => c.header);
    if (matrix.length === 0) return { inserted: 0, updated: 0, unchanged: 0 };
    const last = colLetter(headers.length);
    const q = `${this.tab}`;
    const idPos = this.schema.columns.findIndex(
      (c) => c.key === this.schema.idKey,
    );
    const createdPos = this.schema.columns.findIndex(
      (c) => c.key === this.schema.sortKey,
    );
    try {
      const api = await this.getApi();
      const tabId = await this.ensureTab(api);
      await this.applyNumberFormats(api, tabId);
      const res = await api.spreadsheets.values.get({
        spreadsheetId: this.sheetId,
        range: `${q}!A:${last}`,
        valueRenderOption: "UNFORMATTED_VALUE",
      });
      const values: unknown[][] = res.data.values ?? [];

      if (values.length === 0) {
        await api.spreadsheets.values.update({
          spreadsheetId: this.sheetId,
          range: `${q}!A1`,
          valueInputOption: "RAW",
          requestBody: { values: [headers] },
        });
        values.push([...headers]);
        log.info("Wrote headers of sheets");
      }
      if (JSON.stringify(values[0]) !== JSON.stringify(headers)) {
        throw new SyncError(
          `Headers on sheet is not match with config: ${JSON.stringify(values[0])}`,
        );
      }
      //         const norm = (s: unknown) =>
      //   String(s ?? '').normalize('NFC').replace(/\u00a0/g, ' ').trim();
      // const sheetHeaders: unknown[] = values[0] ?? [];
      // const diffs: string[] = [];
      // for (let i = 0; i < Math.max(headers.length, sheetHeaders.length); i++) {
      //   const a = headers[i] ?? '';
      //   const b = String(sheetHeaders[i] ?? '');
      //   if (a !== b) {
      //     const kind = norm(a) === norm(b) ? 'chỉ khác Unicode/khoảng trắng' : 'khác nội dung';
      //     diffs.push(
      //       `cột ${i + 1}: schema=${JSON.stringify(a)} (${[...a].length} ký tự) | sheet=${JSON.stringify(b)} (${[...b].length} ký tự) → ${kind}`,
      //     );
      //   }
      // }
      // if (diffs.length > 0) {
      //   const real = diffs.some((d) => d.endsWith('khác nội dung'));
      //   if (real) throw new SyncError(`Tiêu đề trên Sheet không khớp schema:\n${diffs.join('\n')}`);
      //   log.info('Tiêu đề chỉ khác Unicode/khoảng trắng, bỏ qua', { diffs });
      // }

      const existing = new Map<string, { rowNo: number; row: unknown[] }>();
      values.slice(1).forEach((row, i) => {
        const id = String(row[idPos] ?? "");
        if (id) existing.set(id, { rowNo: i + 2, row });
      });
      const newRows: Cell[][] = [];
      const updates: { range: string; values: Cell[][] }[] = [];
      let unchanged = 0;

      // for(const rec of matrix){
      //     const found = existing.get(String(rec[idPos]));
      //     if(!found){
      //         newRows.push(rec);
      //         continue;
      //     }
      //     const same = rec.every((v,k)=> String(found.row[k] ?? '') === String(v ?? ''));
      //     if(same){
      //         unchanged++
      //     }else{
      //         updates.push({range:`${q}!A${found.rowNo}:${last}${found.rowNo}`, values:[rec]})
      //     }
      // }

      for (const rec of matrix) {
        const found = existing.get(String(rec[idPos]));

        if (!found) {
          newRows.push(rec);
          continue;
        }

        const effectiveRow: Cell[] = rec.map((value, index) => {
          const column = this.schema.columns[index];

          if (column.writeOnce) {
            const previousValue = found.row[index];

            if (
              typeof previousValue === "string" ||
              typeof previousValue === "number"
            ) {
              return previousValue;
            }

            return "";
          }

          return value;
        });

        const same = effectiveRow.every(
          (value, index) =>
            String(found.row[index] ?? "") === String(value ?? ""),
        );

        if (same) {
          unchanged++;
          continue;
        }

        updates.push({
          range: `${q}!A${found.rowNo}:${last}${found.rowNo}`,
          values: [effectiveRow],
        });
      }

      for (const data of chunk(updates, 500)) {
        await api.spreadsheets.values.batchUpdate({
          spreadsheetId: this.sheetId,
          requestBody: { valueInputOption: "RAW", data },
        });
      }

      if (newRows.length > 0) {
        newRows.sort((a, b) =>
          sortKeyOf(b[createdPos]).localeCompare(sortKeyOf(a[createdPos])),
        );
        await api.spreadsheets.batchUpdate({
          spreadsheetId: this.sheetId,
          requestBody: {
            requests: [
              {
                insertDimension: {
                  range: {
                    sheetId: tabId,
                    dimension: "ROWS",
                    startIndex: 1,
                    endIndex: 1 + newRows.length,
                  },
                  inheritFromBefore: false,
                },
              },
            ],
          },
        });
        await api.spreadsheets.values.update({
          spreadsheetId: this.sheetId,
          range: `${q}!A2`,
          valueInputOption: "RAW",
          requestBody: { values: newRows },
        });
      }
      const stats: UpsertStats = {
        inserted: newRows.length,
        updated: updates.length,
        unchanged,
      };
      log.info("Sync to Gg sheet", { ...stats });
      return stats;
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw wrapError(e);
    }
  }

  async readRows(): Promise<unknown[][]> {
    try {
      const api = await this.getApi();

      const last = colLetter(this.schema.columns.length);
      const q = `'${this.tab.replace(/'/g, "''")}'`;

      const res = await api.spreadsheets.values.get({
        spreadsheetId: this.sheetId,
        range: `${q}!A:${last}`,
        valueRenderOption: "UNFORMATTED_VALUE",
      });

      return res.data.values ?? [];
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw wrapError(e);
    }
  }
  async deleteRows(rowNumbers: number[]): Promise<number> {
    const rows = [...new Set(rowNumbers)];

    if (rows.some((row) => !Number.isInteger(row) || row < 2)) {
      throw new SyncError("Invalid row numbers");
    }

    if (rows.length === 0) return 0;

    // Xóa từ dưới lên để tránh lệch vị trí dòng
    rows.sort((a, b) => b - a);

    try {
      const api = await this.getApi();

      const meta = await api.spreadsheets.get({
        spreadsheetId: this.sheetId,
        fields: "sheets.properties(sheetId,title)",
      });

      const tabId = meta.data.sheets?.find(
        (s) => s.properties?.title === this.tab,
      )?.properties?.sheetId;

      if (tabId == null) {
        throw new SyncError(`Tab not found: ${this.tab}`);
      }

      const requests: sheets_v4.Schema$Request[] = rows.map((rowNo) => ({
        deleteDimension: {
          range: {
            sheetId: tabId,
            dimension: "ROWS",
            startIndex: rowNo - 1,
            endIndex: rowNo,
          },
        },
      }));

      await api.spreadsheets.batchUpdate({
        spreadsheetId: this.sheetId,
        requestBody: { requests },
      });

      return rows.length;
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw wrapError(e);
    }
  }
}
