import {
  Firestore,
  Timestamp,
} from "@google-cloud/firestore";

import { randomUUID } from "node:crypto";

const firestore = new Firestore();

export interface JobLock {
  key: string;
  owner: string;
  expiresAt: number;
}

export async function acquireLock(
  key: string,
  ttlMs = 15 * 60 * 1000,
): Promise<JobLock | null> {
  const owner = randomUUID();

  const ref = firestore
    .collection("job_locks")
    .doc(key);

  return firestore.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const data = snapshot.data();

    const now = Date.now();
    const expiresAt = now + ttlMs;

    const currentExpiry =
      data?.expiresAt?.toMillis?.() ?? 0;

    if (snapshot.exists && currentExpiry > now) {
      return null;
    }

    tx.set(ref, {
      owner,
      acquiredAt: Timestamp.fromMillis(now),
      expiresAt: Timestamp.fromMillis(expiresAt),
    });

    return {
      key,
      owner,
      expiresAt,
    };
  });
}

export async function releaseLock(
  lock: JobLock,
): Promise<void> {
  const ref = firestore
    .collection("job_locks")
    .doc(lock.key);

  await firestore.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);

    if (!snapshot.exists) return;

    if (snapshot.data()?.owner !== lock.owner) {
      return;
    }

    tx.delete(ref);
  });
}

export async function withJobLock<T>(
  key: string,
  task: () => Promise<T>,
): Promise<T | undefined> {
  const lock = await acquireLock(key);

  if (!lock) {
    console.warn("[JOB_LOCK_SKIPPED]", {
      key,
      reason: "Another execution is running",
    });

    return undefined;
  }

  console.log("[JOB_LOCK_ACQUIRED]", {
    key,
    owner: lock.owner,
    expiresAt: new Date(
      lock.expiresAt,
    ).toISOString(),
  });

  try {
    return await task();
  } finally {
    try {
      await releaseLock(lock);

      console.log("[JOB_LOCK_RELEASED]", {
        key,
        owner: lock.owner,
      });
    } catch (error) {
      console.error(
        "[JOB_LOCK_RELEASE_FAILED]",
        error,
      );
    }
  }
}