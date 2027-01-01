export type ReadinessResult = {
  ready: boolean;
  checks: Record<string, 'ok' | 'fail'>;
};

export async function checkReadiness(checks: Record<string, () => Promise<unknown>>): Promise<ReadinessResult> {
  const names = Object.keys(checks);
  const results = await Promise.allSettled(names.map((name) => checks[name]()));
  const statuses = Object.fromEntries(
    names.map((name, index) => [name, results[index].status === 'fulfilled' ? 'ok' : 'fail'] as const),
  );

  return {
    ready: results.every((result) => result.status === 'fulfilled'),
    checks: statuses,
  };
}
