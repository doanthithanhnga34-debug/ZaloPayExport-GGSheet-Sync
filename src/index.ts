
import { keyof } from "zod";
import { loadConfig } from "./config/config.js";
import { log, setupLogger } from "./logger.js";
import { buildAmisSync } from "./pipeline/amis/sync.pipeline.js";
import { buildVNPAYSync, buildZalopaySync} from "./pipeline/sync.pipeline.js";
import { AMISApiClient, decodeMisaParameters } from "./services/api/amis/amis.service.js";
import { getAccessToken } from "./auth/amis/refreshToken.service.js";



const cfg = loadConfig();

setupLogger({level:cfg.LOG_LEVEL, fmt:cfg.LOG_FORMAT});

const tasks = {
  zalopay: () => buildZalopaySync(cfg),
  vnpay: () => buildVNPAYSync(cfg),
  amis: () => buildAmisSync(cfg),
};

type TaskName = keyof typeof tasks;
function isTaskName(value:string) :value is TaskName{
  return Object.hasOwn(tasks, value)
}
async function main(): Promise<void> {
  const taskName = process.env.SYNC_TASK?.trim().toLowerCase();

  if (!taskName || !isTaskName(taskName)) {
    throw new Error(
      `Invalid SYNC_TASK: ${taskName}. ` +
      `Available tasks: ${Object.keys(tasks).join(", ")}`,
    );
  }

  log.info("[JOB_STARTED]", {
    job: taskName,
  });

  const startedAt = Date.now();

  await tasks[taskName]();

  log.info("[JOB_COMPLETED]", {
    job: taskName,
    durationMs: Date.now() - startedAt,
  });
}

main().catch((error: unknown) => {
  log.error("[JOB_FAILED]", {
    job: process.env.SYNC_TASK,
    err: String(error),
  });

  process.exitCode = 1;
});



// const token = await getAccessToken();

// console.log(token);