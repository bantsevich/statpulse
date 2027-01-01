import { prisma } from '@statpulse/database';
import { deliverAlertEvent } from './alert-delivery';
import { AlertEvent } from './alert-events';
import { logger } from './logger';
import { getMonitorStateTransition } from './monitor-state-transition';

export type CheckResult = {
  monitorId: string;
  statusCode?: number;
  responseTimeMs: number;
  isUp: boolean;
  errorMessage?: string;
};

export async function saveCheckResult(result: CheckResult) {
  const checkedAt = new Date();
  const alertEvents: AlertEvent[] = [];

  await prisma.$transaction(async (tx) => {
    const monitor = await tx.monitor.findUnique({
      where: { id: result.monitorId },
      select: {
        status: true,
        userId: true,
        name: true,
        url: true,
      },
    });

    if (!monitor) {
      logger.warn({ monitorId: result.monitorId }, 'Skipping result: monitor was deleted');
      return;
    }

    const transition = getMonitorStateTransition(monitor.status, result.isUp);

    await tx.monitorResult.create({
      data: {
        monitorId: result.monitorId,
        responseTimeMs: result.responseTimeMs,
        statusCode: result.statusCode,
        isUp: result.isUp,
        errorMessage: result.errorMessage,
        createdAt: checkedAt,
      },
    });

    await tx.monitor.update({
      where: { id: result.monitorId },
      data: {
        status: transition.nextStatus,
        lastCheckedAt: checkedAt,
      },
    });

    if (transition.shouldOpenIncident) {
      const openIncident = await tx.incident.findFirst({
        where: {
          monitorId: result.monitorId,
          resolvedAt: null,
        },
        select: { id: true },
      });

      if (!openIncident) {
        const incident = await tx.incident.create({
          data: {
            monitorId: result.monitorId,
            startedAt: checkedAt,
            reason: result.errorMessage || `HTTP status ${result.statusCode ?? 'unknown'}`,
          },
        });

        alertEvents.push({
          type: 'INCIDENT_OPENED',
          userId: monitor.userId,
          monitorId: result.monitorId,
          monitorName: monitor.name,
          monitorUrl: monitor.url,
          incidentId: incident.id,
          reason: incident.reason,
          occurredAt: checkedAt,
        });
      }
    }

    if (transition.shouldCloseIncidents) {
      const openIncident = await tx.incident.findFirst({
        where: {
          monitorId: result.monitorId,
          resolvedAt: null,
        },
        orderBy: { startedAt: 'desc' },
      });

      await tx.incident.updateMany({
        where: {
          monitorId: result.monitorId,
          resolvedAt: null,
        },
        data: {
          resolvedAt: checkedAt,
        },
      });

      if (openIncident) {
        alertEvents.push({
          type: 'INCIDENT_RESOLVED',
          userId: monitor.userId,
          monitorId: result.monitorId,
          monitorName: monitor.name,
          monitorUrl: monitor.url,
          incidentId: openIncident.id,
          reason: openIncident.reason,
          occurredAt: checkedAt,
        });
      }
    }
  });

  await Promise.all(alertEvents.map(deliverAlertEvent));
}
