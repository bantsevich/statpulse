-- Real-time aggregate: queries combine materialized buckets with not-yet-materialized raw rows,
-- so uptime and status bars include the latest checks without waiting for the refresh policy.
ALTER MATERIALIZED VIEW "MonitorResultFiveMinuteMetrics" SET (timescaledb.materialized_only = false);
