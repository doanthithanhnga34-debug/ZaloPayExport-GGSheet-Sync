import { loadConfig } from "../../../config/config.js";
import { Buffer } from "node:buffer";
import { getCurrentMonthRange } from "../../../utils/date.helper.js";
import {
  AmisInventoryDetailResponse,
  AmisInventoryRespone,
  AmisPurchaseDetailsResponse,
  AmisResponse,
} from "../../../types/amis.type.js";
import { getAuth } from "../../../auth/amis/refreshToken.service.js";
import { AmisAuthError } from "../../../error.js";
export interface AMISConfig {
  url: string;
  token: string;
}

interface BuildParametersOptions {
  branchId: string;
  sessionKey: string;
}
const config = loadConfig();

export function decodeMisaParameters(encoded: string): Record<string, unknown> {
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  return JSON.parse(decoded);
}

function buildParameters({
  branchId,
  sessionKey,
}: BuildParametersOptions): string {
  const { fromDate, toDate } = getCurrentMonthRange();
  const params = {
    p_branch_id: `${branchId.replace(/,+$/, "")},`,
    p_session_key: sessionKey,
    p_include_dependent_branch: false,
    p_from_date: new Date(`${fromDate}T00:00:00+07:00`).toISOString(),
    p_to_date: new Date(`${toDate}T00:00:00+07:00`).toISOString(),
    p_is_management_book: false,
    p_employee_id: "00000000-0000-0000-0000-000000000000",
    p_aog_misa_code_id: "",
    p_list_account_object_id: "99999999-9999-9999-9999-999999999999,",
    p_account_object_filter: "",
    p_iic_misa_code_id: "",
    p_inventory_item_filter: "",
    p_list_inventory_item_id: "99999999-9999-9999-9999-999999999999,",
    p_is_refresh: false,
  };
  return Buffer.from(JSON.stringify(params)).toString("base64");
}

export class AMISApiClient {
  constructor(private readonly cfg: AMISConfig) {}

  // fetch api report
  async fetchPage(pageIndex: number, pageSize: number): Promise<AmisResponse> {
    const auth = await getAuth();
    const xMisaContext = {
      TenantId: config.AMIS_TENANT_ID,
      TenantCode: config.AMIS_TENANT_CODE,
      DatabaseId: config.AMIS_DATABASE_ID,
      BranchId: config.AMIS_BRANCH_ID,
      Language: config.AMIS_LANGUAGE,
      SessionId: config.AMIS_SESSIONID,
      DBType: config.AMIS_DB_TYPE,
      AuthType: config.AMIS_AUTH_TYPE,
      AmisSessionId: config.AMIS_AMIS_SESSION_ID,
      UserId: config.AMIS_USER_ID,
    };

    const body = {
      isOnlyData: true,
      report_id: `${config.AMIS_REPORT_ID}`,
      parameters: buildParameters({
        branchId: config.AMIS_BRANCH_ID,
        sessionKey: config.AMIS_SESSION_KEY,
      }),
      group_key: null,
      actionLoadReport: 1,
      reportList: {
        group_id: 6,
        sort_order: 60110,
        accounting_system: 0,
        report_type: 5,
        report_style: 3,
        inv_method: 2,
        is_beta: false,
        is_invoice: false,
        is_system: true,
        is_show: true,
        is_print_line_number: false,
        report_id: "PUDetailPurchaseByInventoryItemDynamic",
        function_report_name:
          "func_rpt_pu_get_detail_purchase_by_inventory_item",
        procedure_name: "Proc_PUR_GetPUDetailPurchaseByInventoryItem",
        parameter_form_name:
          "/PU/PUDetailPurchaseByInventoryItemDynamicParam.vue",
        parameter_user_control:
          "/PU/PUDetailPurchaseByInventoryItemDynamicViewer.vue",
        report_name: "Sổ chi tiết mua hàng",
        reftype_list: "/",
        table_name: "pu_detail_purchase_by_inventory_item",
        report_detail_id: "601",
        is_favorite: true,
        is_disabled: false,
        favorite_date: "2020-05-13T00:00:00.000+07:00",
        summary_type: 1,
        default_sort: ";posted_date;",
        format_print_type: 0,
        group_summary_type: 1,
        is_pure: true,
        preview_image: "SỔ CHI TIẾT MUA HÀNG.png",
        is_tree: false,
        sub_accounting_system: 0,
        org_report_type: 0,
        current_report_type: 0,
        version: 2,
        rp_function_name_async:
          "func_rpt_pu_get_detail_purchase_by_inventory_item_v3",
        state: 0,
        is_created_from_old_db: false,
      },
      isViewMCP: false,
      pageIndex: pageIndex,
      pageSize: pageSize,
      useSp: false,
      columns:
        '[{\"field\":\"posted_date\",\"dataformat\":14},{\"field\":\"reftype\",\"dataformat\":12},{\"field\":\"refdate\",\"dataformat\":14},{\"field\":\"refno\",\"dataformat\":12},{\"field\":\"inv_date\",\"dataformat\":14},{\"field\":\"inv_no\",\"dataformat\":12},{\"field\":\"inventory_item_code\",\"dataformat\":12},{\"field\":\"inventory_item_name\",\"dataformat\":12},{\"field\":\"unit_name\",\"dataformat\":12},{\"field\":\"purchase_quantity\",\"dataformat\":11},{\"field\":\"unit_price\",\"dataformat\":1},{\"field\":\"purchase_amount\",\"dataformat\":2},{\"field\":\"discount_amount\",\"dataformat\":2},{\"field\":\"return_quantity\",\"dataformat\":11},{\"field\":\"return_amount\",\"dataformat\":2},{\"field\":\"reduce_amount\",\"dataformat\":2}]',
    };

    const res = await fetch(this.cfg.url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${auth.accessToken}`,
        "X-MISA-Context": JSON.stringify(xMisaContext),
      },
      body: JSON.stringify(body),
    });

    const responseText = await res.text();

    if (res.status === 403) {
      throw new Error(
        `[AMIS_AUTH_ERROR] HTTP ${res.status} - Kiểm tra quyền truy cập và phiên đăng nhập`,
      );
    }

    if (res.status === 401) {
      throw new AmisAuthError(res.status);
    }

    if (!res.ok) {
      throw new Error(
        `[AMIS_API_ERROR] HTTP ${res.status} - ${responseText.slice(0, 1000)}`,
      );
    }

    const data = JSON.parse(responseText) as AmisResponse;

    return data;
  }

  async fetchAll(
  pageSize = 100,
): Promise<AmisPurchaseDetailsResponse[]> {
  const firstPage = await this.fetchPageWithRetry(
    1,
    pageSize,
  );

  const total = firstPage.Data.Total;
  const totalPages = Math.ceil(total / pageSize);

  const all: AmisPurchaseDetailsResponse[] = [
    ...firstPage.Data.PageData,
  ];

  console.log("[AMIS_FETCH_START]", {
    total,
    pageSize,
    totalPages,
  });

  for (let page = 2; page <= totalPages; page++) {
    const response = await this.fetchPageWithRetry(
      page,
      pageSize,
    );

    if (response.Data.Total !== total) {
      throw new Error(
        "[AMIS_FETCH_ERROR] Total changed during pagination",
      );
    }

    const pageData = response.Data.PageData;

    all.push(...pageData);

    console.log("[AMIS_FETCH_PAGE]", {
      page,
      totalPages,
      fetched: pageData.length,
      totalFetched: all.length,
    });
  }

  if (all.length !== total) {
    throw new Error(
      `[AMIS_FETCH_ERROR] Expected ${total}, received ${all.length}`,
    );
  }

  console.log("[AMIS_FETCH_COMPLETED]", {
    totalFetched: all.length,
  });

  return all;
}

  // fetch api inventory

  async fetchInvPage(
    pageIndex: number,
    pageSize: number,
  ): Promise<AmisInventoryRespone> {
    const auth = await getAuth();
    const body = JSON.stringify({
      stockItemState: -1,
      isPostToManagementBook: 0,
      isIncludeDependentBranch: true,
      isFilter: false,
      isOnlyData: true,
      sort: '[{"property":"inventory_item_code","desc":false}]',
      pageIndex: pageIndex,
      pageSize: pageSize,
      useSp: false,
      view: "view_di_inventory_item",
      summaryColumns: ",closing_amount",
      dataType: "di_inventory_item",
      isGetTotal: true,
      is_filter_branch: false,
      current_branch: config.AMIS_BRANCH_ID,
      is_multi_branch: false,
      is_dependent: true,
      loadMode: 2,
    });

    const url = config.AMIS_BASE_URL + "/g2/api/db/v1/list/get_data";
    const xContext = JSON.stringify({
      TenantId: config.AMIS_TENANT_ID,
      TenantCode: config.AMIS_TENANT_CODE,
      DatabaseId: config.AMIS_DATABASE_ID,
      BranchId: config.AMIS_BRANCH_ID,
      WorkingBook: 0,
      Language: "vi",
      IncludeDependentBranch: "true",
      SessionId: auth.sessionId,
      DBType: 1,
      AuthType: 0,
      AmisSessionId: auth.amisSessionId,
      HasAgent: false,
      UserType: 1,
      art: 1,
      UserId: config.AMIS_USER_ID,
      isc: false,
      IsCorpV2: false,
      WorkMode: 0,
    });
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/json, text/plain, */*",
        Authorization: `Bearer ${auth.accessToken}`,
        "Content-Type": "application/json",
        "X-Device": config.AMIS_X_DEVICE,
        "X-MISA-Context": xContext,
      },
      body: body,
    });
    const responseText = await res.text();

    if (res.status === 403) {
      throw new Error(
        `[AMIS_AUTH_ERROR] HTTP ${res.status} - Kiểm tra quyền truy cập và phiên đăng nhập`,
      );
    }

    if (res.status === 401) {
      throw new AmisAuthError(res.status);
    }

    if (!res.ok) {
      throw new Error(
        `[AMIS_API_ERROR] HTTP ${res.status} - ${responseText.slice(0, 1000)}`,
      );
    }

    const data = JSON.parse(responseText) as AmisInventoryRespone;

    return data;
  }

  async fetchInvAllPage(
    pageSize: number,
  ): Promise<AmisInventoryDetailResponse[]> {
    let pageIndex = 1;
    const all = [];
    while (true) {
      const data = await this.fetchInvPage(pageIndex, pageSize);

      if (data.Data.PageData.length === 0) {
        break;
      }
      all.push(...data.Data.PageData);
      pageIndex++;
    }
    return all;
  }

  private async fetchPageWithRetry(
  pageIndex: number,
  pageSize: number,
  maxAttempts = 3,
): Promise<AmisResponse> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const response = await this.fetchPage(pageIndex, pageSize);

    const total = response?.Data?.Total;
    const pageData = response?.Data?.PageData;

    const isValid =
      typeof total === "number" &&
      Number.isInteger(total) &&
      total >= 0 &&
      Array.isArray(pageData) &&
      pageData.length === Math.min(
        pageSize,
        Math.max(0, total - (pageIndex - 1) * pageSize),
      );

    if (isValid) {
      return response;
    }

    console.warn("[AMIS_PAGE_NOT_READY]", {
      pageIndex,
      attempt,
      maxAttempts,
      total,
      pageDataType: typeof pageData,
      isArray: Array.isArray(pageData),
    });

    if (attempt === maxAttempts) {
      throw new Error(
        `[AMIS_FETCH_ERROR] Invalid page ${pageIndex} ` +
        `after ${maxAttempts} attempts`,
      );
    }

    const delayMs = attempt * 2000;

    await new Promise<void>((resolve) =>
      setTimeout(resolve, delayMs),
    );
  }

  throw new Error("[AMIS_FETCH_ERROR] Unexpected retry state");
}
}
