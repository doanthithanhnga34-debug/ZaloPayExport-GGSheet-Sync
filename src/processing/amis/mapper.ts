import { RecordByKey, TabSchema } from "../../schema/schema.js";
import {
  AmisInventoryDetailResponse,
  AmisPurchaseDetailsResponse,
} from "../../types/amis.type.js";
import { formatDateOrEmpty } from "../../utils/date.helper.js";

export const COLUMNS = [
  "Id",
  "Ngày hạch toán",
  "Loại chứng từ",
  "Ngày chứng từ",
  "Số chứng từ",
  "Ngày hóa đơn",
  "Số hóa đơn",
  "Nhà cung cấp",
  "Mã hàng",
  "Tên hàng",
  "ĐVT",
  "Số lượng mua",
  "Đơn giá",
  "Giá trị mua",
  "Chiết khấu",
  "Số lượng tồn",
] as const;

export type Column = (typeof COLUMNS)[number];
export type SheetRow = Record<Column, string | number>;
const REF_TYPE: Record<number, string> = {
  "302": "Mua hàng trong nước nhập kho chưa thanh toán",
  "307": "Mua hàng trong nước nhập kho - Tiền mặt",

  "330": "Chứng từ mua dịch vụ chưa thanh toán",
  "331": "Chứng từ mua dịch vụ - Tiền mặt",

  "3040": "Hàng mua giảm giá - Giảm trừ công nợ",
};
function normalizeInvoiceNo(value: string | number | null | undefined): string {
  return String(value ?? "")
    .trim()
    .replace(/^'+/, "");
}

function normalizeItemCode(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/^'+/, "");
}

export function buildInventoryMap(
  items: AmisInventoryDetailResponse[],
): Map<string, number> {
  const inventoryMap = new Map<string, number>();

  for (const item of items) {
    const code = normalizeItemCode(item.inventory_item_code);
    const quantity = item.closing_quantity;
    if (!code || !Number.isFinite(quantity)) {
      continue;
    }
    if (inventoryMap.has(code)) {
      throw new Error(`[Amis Inventory] duplicate code inventory:${code}`);
    }
    inventoryMap.set(code, quantity);
  }
  return inventoryMap;
}

export const AMIS_SCHEMA: TabSchema = {
  idKey: "purchase_ledger_id",
  sortKey: "posted_date",
  columns: [
    { header: "Id", key: "purchase_ledger_id", type: "number" },
    { header: "Ngày hạch toán", key: "posted_date", type: "datetime" },
    { header: "Loại chứng từ", key: "reftype", type: "text" },
    { header: "Ngày chứng từ", key: "refdate", type: "datetime" },
    { header: "Số chứng từ", key: "refno", type: "text" },
    { header: "Ngày hóa đơn", key: "inv_date", type: "datetime" },
    { header: "Số hóa đơn", key: "inv_no", type: "text" },
    { header: "Nhà cung cấp", key: "account_object_name", type: "text" },
    { header: "Mã hàng", key: "inventory_item_code", type: "text" },
    { header: "Tên hàng", key: "inventory_item_name", type: "text" },
    { header: "ĐVT", key: "unit_name", type: "text" },
    {
      header: "Số lượng mua",
      key: "purchase_quantity",
      type: "number",
      numberFormat: "General",
    },
    {
      header: "Đơn giá",
      key: "unit_price",
      type: "number",
      numberFormat: "General",
    },
    {
      header: "Giá trị mua",
      key: "purchase_amount",
      type: "number",
      numberFormat: "General",
    },
    {
      header: "Chiết khấu",
      key: "discount_amount",
      type: "number",
      numberFormat: "General",
    },
    {
      header: "Số lượng tồn",
      key: "closing_quantity",
      type: "number",
      numberFormat: "General",
      writeOnce: true,
    },
  ],
};

export function mapAmis(t: AmisPurchaseDetailsResponse,  inventoryMap?: ReadonlyMap<string, number>,): RecordByKey {
   const code = normalizeItemCode(
    t.inventory_item_code,
  );
    const closingQuantity = inventoryMap?.get(code);
  
    return {
    purchase_ledger_id: t.purchase_ledger_id,
    posted_date: formatDateOrEmpty(t.posted_date),
    reftype: REF_TYPE[t.reftype ?? ""] ?? t.reftype ?? "",
    refdate: formatDateOrEmpty(t.refdate),
    refno: t.refno,
    inv_date: formatDateOrEmpty(t.inv_date),
    inv_no: normalizeInvoiceNo(t.inv_no),
    account_object_name: normalizeInvoiceNo(t.account_object_name),
    inventory_item_code: t.inventory_item_code,
    inventory_item_name: t.inventory_item_name,
    unit_name: t.unit_name,
    purchase_quantity: t.purchase_quantity,
    unit_price: t.unit_price,
    purchase_amount: t.purchase_amount,
    discount_amount: t.discount_amount,
    closing_quantity:closingQuantity ?? ""
  };
}
