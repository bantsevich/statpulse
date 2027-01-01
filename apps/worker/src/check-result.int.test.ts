import { prisma } from '@statpulse/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deliverAlertEvent } from './alert-delivery';
import { saveCheckResult } from './check-result';

const deliveredEventTypes = () => vi.mocked(deliverAlertEvent).mock.calls.map(([event]) => event.type);

vi.mock('./alert-delivery', () => ({ deliverAlertEvent: vi.fn() }));

async function createMonitor(status: 'UNKNOWN' | 'UP' | 'DOWN') {
  const user = await prisma.user.create({
    data: { email: `worker-${Date.now()}@example.com`, passwordHash: 'x', status: 'ACTIVE' },
  });
  return prisma.monitor.create({ data: { userId: user.id, url: 'https://example.com', status } });
}

describe('saveCheckResult', () => {
  beforeEach(async () => {
    vi.mocked(deliverAlertEvent).mockClear();
    await prisma.$executeRawUnsafe(
      'TRUNCATE "AlertDeliveryLog", "AlertChannel", "Incident", "MonitorResult", "Monitor", "User" CASCADE',
    );
  });

  it('marks an UNKNOWN monitor DOWN and opens one incident with the error as reason', async () => {
    const monitor = await createMonitor('UNKNOWN');

    await saveCheckResult({ monitorId: monitor.id, responseTimeMs: 10000, isUp: false, errorMessage: 'Timeout' });

    expect((await prisma.monitor.findUniqueOrThrow({ where: { id: monitor.id } })).status).toBe('DOWN');
    const incidents = await prisma.incident.findMany({ where: { monitorId: monitor.id } });
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ reason: 'Timeout', resolvedAt: null });
    expect(deliveredEventTypes()).toEqual(['INCIDENT_OPENED']);
  });

  it('does not open a second incident on a second down result', async () => {
    const monitor = await createMonitor('UNKNOWN');

    await saveCheckResult({ monitorId: monitor.id, responseTimeMs: 10000, isUp: false, errorMessage: 'Timeout' });
    await saveCheckResult({ monitorId: monitor.id, responseTimeMs: 10000, isUp: false, errorMessage: 'Timeout' });

    expect(await prisma.incident.count({ where: { monitorId: monitor.id } })).toBe(1);
    expect(await prisma.monitorResult.count({ where: { monitorId: monitor.id } })).toBe(2);
  });

  it('marks a DOWN monitor UP, resolves the incident and delivers INCIDENT_RESOLVED', async () => {
    const monitor = await createMonitor('UNKNOWN');
    await saveCheckResult({ monitorId: monitor.id, responseTimeMs: 10000, isUp: false, errorMessage: 'Timeout' });

    await saveCheckResult({ monitorId: monitor.id, responseTimeMs: 120, statusCode: 200, isUp: true });

    expect((await prisma.monitor.findUniqueOrThrow({ where: { id: monitor.id } })).status).toBe('UP');
    const incident = await prisma.incident.findFirstOrThrow({ where: { monitorId: monitor.id } });
    expect(incident.resolvedAt).not.toBeNull();
    expect(deliveredEventTypes()).toEqual(['INCIDENT_OPENED', 'INCIDENT_RESOLVED']);
  });
});
