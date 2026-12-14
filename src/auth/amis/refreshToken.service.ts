import { loadConfig } from "../../config/config.js";
import { loadAuth, saveAuth } from "../../services/api/amis/amisAuthStore.js";
import type {
  AmisAuthState,
  AmisRefreshTokenResponse,
} from "../../types/amis.type.js";

interface JwtPayload {
  exp?: number;
  iat?: number;
}
export interface AmisRefreshConfig {
  baseUrl: string;
  deviceId: string;
  tenantId: string;
  databaseId: string;
  mid: string;
}

type RefreshRequest = (
  auth: AmisAuthState | null,
) => Promise<AmisRefreshTokenResponse>;

const TOKEN_BUFFER_SECONDS = 300;
const config = loadConfig();

let currentAuth: AmisAuthState | null = null;

let refreshing: Promise<AmisAuthState> | null = null;

let refreshRequest: RefreshRequest | null = null;

export function configureAuth(request: RefreshRequest): void {
  refreshRequest = request;
}

export function decodeJwt(token: string | null): JwtPayload | null {
  if (!token) return null;

  try {
    const parts = token.split(".");

    if (parts.length !== 3) {
      return null;
    }

    const payload = Buffer.from(parts[1], "base64url").toString("utf8");

    return JSON.parse(payload);
  } catch {
    return null;
  }
}

export function isTokenExpired(
  token: string | null,
  bufferSeconds = TOKEN_BUFFER_SECONDS,
): boolean {
  const payload = decodeJwt(token);

  if (
    !payload ||
    typeof payload.exp !== "number" ||
    !Number.isFinite(payload.exp)
  ) {
    return true;
  }

  const currentTime = Math.floor(Date.now() / 1000);

  return currentTime >= payload.exp - bufferSeconds;
}

function mapAuthResponse(response: AmisRefreshTokenResponse): AmisAuthState {
  const data = response.Data;

  if (
    !response.Success ||
    response.Code !== 0 ||
    !data?.AccessToken?.Token ||
    !data.SessionId ||
    !data.AmisSessionId
  ) {
    throw new Error(`AMIS authentication failed. Code: ${response.Code}`);
  }

  return {
    accessToken: data.AccessToken.Token,
    tokenExpired: data.AccessToken.TokenExpired,
    sessionId: data.SessionId,
    amisSessionId: data.AmisSessionId,
  };
}

export async function initializeAuth(): Promise<void> {
  currentAuth = await loadAuth();

  console.log("[AMIS_AUTH_INITIALIZED]", {
    exists: currentAuth !== null,
    expired: isTokenExpired(currentAuth?.accessToken ?? null),
  });
}

async function refreshTokenService(): Promise<AmisAuthState> {
  if (!refreshRequest) {
    throw new Error("AMIS refresh request is not configured");
  }

  const response = await refreshRequest(currentAuth);

  const auth = mapAuthResponse(response);

  if (isTokenExpired(auth.accessToken, 0)) {
    throw new Error("AMIS returned an expired or invalid token");
  }
  await saveAuth(auth);

  return auth;
}

export async function getAuth(force = false): Promise<AmisAuthState> {
  if (refreshing) {
    return refreshing;
  }

  if (!force && currentAuth && !isTokenExpired(currentAuth.accessToken)) {
    return currentAuth;
  }

  refreshing = refreshTokenService()
    .then((auth) => {
      currentAuth = auth;

      console.log("[AMIS_AUTH] Auth state refreshed");

      return auth;
    })
    .finally(() => {
      refreshing = null;
    });

  return refreshing;
}

export async function getAccessToken(force = false): Promise<string> {
  const auth = await getAuth(force);

  return auth.accessToken;
}

export function invalidateAuth(): void {
  currentAuth = null;
}

export function createRefreshToken(cfg: AmisRefreshConfig) {
  return async (
    auth: AmisAuthState | null,
  ): Promise<AmisRefreshTokenResponse> => {
    if (!auth?.amisSessionId) {
      throw new Error("[AMIS_REFRESH_ERROR] Missing AMIS session");
    }
    const body = {
      tid: cfg.tenantId,
      did: cfg.databaseId,
      mid: cfg.mid,
      sid: auth.amisSessionId,
    };
    console.log("[AMIS_REFRESH_STARTED]");
    const startedAt = Date.now();
    const url = cfg.baseUrl + "/g2/api/auth/v1/account/refresh_token";
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
       "Content-Type": "application/json",
        "X-Device": config.AMIS_X_DEVICE,
      },
      body: JSON.stringify(body),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error(`[AMIS_REFRESH_AUTH_ERROR] HTTP ${res.status}`);
    }
    if (!res.ok) {
      throw new Error(`[AMIS_REFRESH_HTTP_ERROR] HTTP ${res.status}`);
    }
    const data = (await res.json()) as AmisRefreshTokenResponse;
   if (
      !data.Success ||
      !data.Data?.AccessToken?.Token ||
      !data.Data?.SessionId ||
      !data.Data?.AmisSessionId
    ) {
      throw new Error(
        `[AMIS_REFRESH_FAILED] Code: ${data.Code}`,
      );
    }

    console.log("[AMIS_REFRESH_COMPLETED]", {
      durationMs: Date.now() - startedAt,
      tokenExpired: data.Data.AccessToken.TokenExpired,
    });

    return data;
  };
}
