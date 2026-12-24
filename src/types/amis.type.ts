export interface AmisAuthState {
  accessToken: string;
  sessionId: string;
  amisSessionId: string;
  tokenExpired: string;
}
export interface AmisRefreshTokenResponse {
  Success: boolean;
  Code: number;
  SubCode: number;
  Data?: {
    AccessToken: {
      Token: string;
      TokenExpired: string;
    };
    SessionId: string;
    AmisSessionId: string;
    AidEncode: string;
  };
}
export interface AmisPurchaseDetailsResponse {
purchase_ledger_id:string;
  posted_date:string;
  detail_id: number;
  reftype: number;
  refdate: string;
  refno: string;
  inv_date: string;
  inv_no: string;
  inventory_item_code: string;
  inventory_item_name: string;
  account_object_name:string;
  purchase_quantity: number;
  unit_price: number;
  purchase_amount: number;
  discount_amount: number;
  unit_name:string;
}

export interface AmisResponse {
  Success: boolean;
  Code: number;
  ErrorMessage: string;
  Data: {
    SessionId: string;
    PageData: AmisPurchaseDetailsResponse[];
    Total: number;
  };
}

export interface AmisInventoryDetailResponse{
  inventory_item_code:string;
  closing_quantity:number;
}
export interface AmisInventoryRespone{
  Success:string;
  Data:{
    PageData:AmisInventoryDetailResponse[]
  }
}
