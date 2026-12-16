import path from "node:path";
import { existsSync } from "node:fs";

export function configGoogleCredentials(taskName: string): void {
    if (process.env.CLOUD_RUN_JOB) {
    console.log("[GOOGLE_CREDENTIALS_CONFIGURED]", {
      taskName,
      mode: "cloud-run",
      auth: "ADC",
    });

    return;
  }

  let credentialsPath: string | undefined;
  switch (taskName) {
    case "zalopay":
    case "vnpay":
      credentialsPath = process.env.GOOGLE_BANK_CREDENTIALS;
      break;
      case "amis":
      credentialsPath =
        process.env.GOOGLE_AMIS_CREDENTIALS;
      break;
       default:
      throw new Error(`Unsupported task: ${taskName}`);
  }

  if (!credentialsPath) return;

  const absolutePath = path.resolve(credentialsPath);

  if (!existsSync(absolutePath)) {
    throw new Error(
      `Credentials file not found: ${absolutePath}`,
    );
  }

  process.env.GOOGLE_APPLICATION_CREDENTIALS =
    absolutePath;

  console.log("[GOOGLE_CREDENTIALS_CONFIGURED]", {
    taskName,
    mode: "local",
    credentialsPath: absolutePath,
  });
}
