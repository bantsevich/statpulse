export type UptimeBucket = {
  bucketStart: Date;
  checkCount: number;
  availability: number | null;
};

export type StatusBarSegment = {
  start: string;
  availability: number | null;
};

const HOUR_MS = 60 * 60 * 1000;
const STATUS_BAR_HOURS = 24;

// Check-weighted share of successful checks, so a bucket with more checks counts for more.
export function computeUptime(buckets: UptimeBucket[]): number | null {
  let checks = 0;
  let upChecks = 0;

  for (const bucket of buckets) {
    if (bucket.checkCount > 0 && bucket.availability !== null) {
      checks += bucket.checkCount;
      upChecks += bucket.availability * bucket.checkCount;
    }
  }

  return checks === 0 ? null : Math.round((upChecks / checks) * 10_000) / 10_000;
}

export function buildStatusBar(buckets: UptimeBucket[], now: Date): StatusBarSegment[] {
  const currentHour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  const firstHour = currentHour - (STATUS_BAR_HOURS - 1) * HOUR_MS;

  return Array.from({ length: STATUS_BAR_HOURS }, (_, index) => {
    const start = firstHour + index * HOUR_MS;
    const hourBuckets = buckets.filter((bucket) => {
      const time = bucket.bucketStart.getTime();
      return time >= start && time < start + HOUR_MS;
    });

    return { start: new Date(start).toISOString(), availability: computeUptime(hourBuckets) };
  });
}
