import { assertSafeHttpUrl, UnsafeUrlError } from '@statpulse/url-safety';
import { AppError } from '../../shared/errors/app-error';
import { logger } from '../../shared/logger';
import { env } from '../../config/env';
import {
  countUserMonitors,
  createMonitor,
  findLatestMonitorResult,
  listFiveMinuteBuckets,
  deleteMonitor,
  findUserMonitorById,
  listActiveMonitorSchedulerData,
  listMonitorIncidents,
  listMonitorMetricsBuckets,
  listMonitorResults,
  listUserMonitorsWithLatestResult,
  updateMonitor,
  UpdateMonitorData,
} from './monitor.repository';
import {
  normalizeExpectedStatus,
  normalizeHttpMethod,
  normalizeIntervalSeconds,
  normalizeName,
  normalizeMetricsQuery,
  normalizeResultsLimit,
  normalizeTimeoutMs,
  normalizeUrl,
} from './monitor.validation';
import { buildStatusBar, computeUptime } from './uptime';
import { enqueueImmediateMonitorCheck, removeMonitorScheduler, scheduleMonitor } from './monitor-scheduler.service';

const DAY_MS = 24 * 60 * 60 * 1000;

export async function listMonitors(userId: string) {
  const now = new Date();
  const monitors = await listUserMonitorsWithLatestResult(userId);
  const buckets = await listFiveMinuteBuckets(
    monitors.map((monitor) => monitor.id),
    new Date(now.getTime() - DAY_MS),
  );

  return monitors.map((monitor) => {
    const monitorBuckets = buckets.filter((bucket) => bucket.monitorId === monitor.id);

    return {
      ...monitor,
      latestResult: monitor.results[0] ?? null,
      results: undefined,
      uptime24h: computeUptime(monitorBuckets),
      statusBar24h: buildStatusBar(monitorBuckets, now),
    };
  });
}

export async function getMonitorSummary(input: { userId: string; monitorId: string }) {
  await assertUserMonitor(input.userId, input.monitorId);

  const now = Date.now();
  const buckets = await listFiveMinuteBuckets([input.monitorId], new Date(now - 30 * DAY_MS));
  const since = (days: number) => buckets.filter((bucket) => bucket.bucketStart.getTime() >= now - days * DAY_MS);

  return {
    uptime: { h24: computeUptime(since(1)), d7: computeUptime(since(7)), d30: computeUptime(buckets) },
    lastResult: await findLatestMonitorResult(input.monitorId),
  };
}

export async function createHttpMonitor(input: {
  userId: string;
  name: unknown;
  url: unknown;
  method: unknown;
  expectedStatus: unknown;
  intervalSeconds: unknown;
  timeoutMs: unknown;
}) {
  if ((await countUserMonitors(input.userId)) >= env.maxMonitorsPerUser) {
    throw new AppError(`Monitor limit reached (${env.maxMonitorsPerUser})`, 403);
  }

  const url = await normalizeAndAssertSafeUrl(input.url);
  const monitor = await createMonitor({
    userId: input.userId,
    name: normalizeName(input.name),
    url,
    method: normalizeHttpMethod(input.method),
    expectedStatus: normalizeExpectedStatus(input.expectedStatus),
    intervalSeconds: normalizeIntervalSeconds(input.intervalSeconds),
    timeoutMs: normalizeTimeoutMs(input.timeoutMs),
  });

  await scheduleMonitor(monitor);
  await enqueueImmediateMonitorCheck(monitor);

  return monitor;
}

async function assertUserMonitor(userId: string, monitorId: string) {
  const monitor = await findUserMonitorById(userId, monitorId);

  if (!monitor) {
    throw new AppError('Monitor not found', 404);
  }

  return monitor;
}

async function normalizeAndAssertSafeUrl(value: unknown) {
  const url = normalizeUrl(value);

  try {
    return await assertSafeHttpUrl(url);
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      throw new AppError(error.message);
    }

    throw error;
  }
}

export async function getMonitorResults(input: { userId: string; monitorId: string; limit: unknown }) {
  await assertUserMonitor(input.userId, input.monitorId);

  return listMonitorResults(input.userId, input.monitorId, normalizeResultsLimit(input.limit));
}

export async function getMonitorIncidents(input: { userId: string; monitorId: string; limit: unknown }) {
  await assertUserMonitor(input.userId, input.monitorId);

  return listMonitorIncidents(input.userId, input.monitorId, normalizeResultsLimit(input.limit));
}

export async function getMonitorMetrics(input: {
  userId: string;
  monitorId: string;
  from: unknown;
  to: unknown;
  bucketSeconds: unknown;
}) {
  await assertUserMonitor(input.userId, input.monitorId);

  const metricsQuery = normalizeMetricsQuery({
    from: input.from,
    to: input.to,
    bucketSeconds: input.bucketSeconds,
  });

  return listMonitorMetricsBuckets({
    userId: input.userId,
    monitorId: input.monitorId,
    ...metricsQuery,
  });
}

export async function updateHttpMonitor(
  userId: string,
  monitorId: string,
  input: {
    name?: unknown;
    url?: unknown;
    method?: unknown;
    expectedStatus?: unknown;
    intervalSeconds?: unknown;
    timeoutMs?: unknown;
    isActive?: unknown;
  },
) {
  await assertUserMonitor(userId, monitorId);

  const data: UpdateMonitorData = {};

  if (input.name !== undefined) {
    data.name = normalizeName(input.name) ?? null;
  }

  if (input.url !== undefined) {
    data.url = await normalizeAndAssertSafeUrl(input.url);
  }

  if (input.method !== undefined) {
    data.method = normalizeHttpMethod(input.method);
  }

  if (input.expectedStatus !== undefined) {
    data.expectedStatus = normalizeExpectedStatus(input.expectedStatus);
  }

  if (input.intervalSeconds !== undefined) {
    data.intervalSeconds = normalizeIntervalSeconds(input.intervalSeconds);
  }

  if (input.timeoutMs !== undefined) {
    data.timeoutMs = normalizeTimeoutMs(input.timeoutMs);
  }

  if (input.isActive !== undefined) {
    data.isActive = Boolean(input.isActive);
  }

  const monitor = await updateMonitor(monitorId, data);

  await scheduleMonitor(monitor);

  if (monitor.isActive) {
    await enqueueImmediateMonitorCheck(monitor);
  }

  return monitor;
}

export async function removeHttpMonitor(userId: string, monitorId: string) {
  await assertUserMonitor(userId, monitorId);

  await removeMonitorScheduler(monitorId);
  await deleteMonitor(monitorId);
}

export async function syncActiveMonitorSchedulers() {
  const activeMonitors = await listActiveMonitorSchedulerData();

  await Promise.all(activeMonitors.map(scheduleMonitor));

  logger.info({ count: activeMonitors.length }, 'Synced active monitor schedulers');
}
