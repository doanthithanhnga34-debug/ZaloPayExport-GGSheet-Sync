import { Firestore, FieldValue } from "@google-cloud/firestore";
import { AmisAuthState } from "../../../types/amis.type.js";
import { GoogleAuth } from "google-auth-library";

const db = new Firestore({
  projectId: "solar-catfish-508808-p7",
});

const authRef = db.collection("auth_sessions").doc("amis");

export async function loadAuth(): Promise<AmisAuthState | null> {
  const auth = new GoogleAuth();

  const credentials = await auth.getCredentials();

  console.log("[FIRESTORE_AUTH_DEBUG]", {
    credentialPath: process.env.GOOGLE_APPLICATION_CREDENTIALS,
    clientEmail: credentials.client_email,
    projectId: await auth.getProjectId(),
  });

  const snapshot = await authRef.get();

  if (!snapshot.exists) {
    return null;
  }

  const data = snapshot.data();

  if (
    !data?.accessToken ||
    !data.sessionId ||
    !data.amisSessionId
  ) {
    throw new Error("[AMIS_AUTH_STORE] Invalid auth state");
  }

  return {
    accessToken: data.accessToken,
    tokenExpired: data.tokenExpired,
    sessionId: data.sessionId,
    amisSessionId: data.amisSessionId,
  };
}

export async function saveAuth(
  auth: AmisAuthState,
): Promise<void> {
  await authRef.set({
    ...auth,
    updatedAt: FieldValue.serverTimestamp(),
  });

  console.log("[AMIS_AUTH_STORE] Auth state saved");
}