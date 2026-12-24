import { Storage } from "@google-cloud/storage";
import { randomUUID } from "node:crypto";

const storage = new Storage();

interface BackupOptions {
  bucket: string;
  data: unknown;
}

export async function backupAmisToGCS({
  bucket,
  data,
}: BackupOptions): Promise<string> {
  const now = new Date();

  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(now);

  const objectName =
    `amis/${date.replace(/-/g, "/")}/` +
    `reconcile-${now.getTime()}-${randomUUID()}.json`;

  const file = storage.bucket(bucket).file(objectName);

  await file.save(JSON.stringify(data, null, 2), {
    contentType: "application/json",
    resumable: false,
    preconditionOpts: {
      ifGenerationMatch: 0,
    },
  });

  const uri = `gs://${bucket}/${objectName}`;

  console.log("[AMIS_BACKUP_COMPLETED]", {
    uri,
  });

  return uri;
}