import axios from "axios";

import type {
  AxiosRequestConfig,
  AxiosResponse,
} from "axios";
import { getAuth } from "../../../auth/amis/refreshToken.service.js";


export async function amisRequest<T = unknown>(
  req: AxiosRequestConfig,
): Promise<AxiosResponse<T>> {
  const call = async (force: boolean) => {
    const auth = await getAuth(force);

    return axios.request<T>({
      timeout: 30000,
      ...req,
      headers: {
        ...(req.headers ?? {}),
        Authorization: `Bearer ${auth.accessToken}`,
      },
    });
  };

  try {
    return await call(false);
  } catch (error) {
    if (
      axios.isAxiosError(error) &&
      error.response?.status === 401
    ) {
      console.warn("[AMIS_AUTH] Unauthorized, refreshing auth");

      return call(true);
    }

    throw error;
  }
}