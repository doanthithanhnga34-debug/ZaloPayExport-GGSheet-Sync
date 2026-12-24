import "dotenv/config";
import { backupAmisToGCS } from
  "./services/storage/backup.service.js";

async function main() {
  const bucket = process.env.AMIS_BACKUP_BUCKET;

  if (!bucket) {
    throw new Error("Missing AMIS_BACKUP_BUCKET");
  }

  await backupAmisToGCS({
    bucket,
    data: {
      test: true,
      createdAt: new Date().toISOString(),
      message: "Test AMIS persistent backup",
    },
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});