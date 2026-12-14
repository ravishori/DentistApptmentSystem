import { OnQueueError, OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { Inject, Logger, Optional } from '@nestjs/common';
import { Job } from 'bull';
import { NotificationChannel, NotificationStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { NOTIFICATION_QUEUE, NotificationJob } from '../notifications.service';
import { BackgroundFailureReporter } from '../../../common/observability/background-failures';

@Processor(NOTIFICATION_QUEUE)
export class NotificationsProcessor {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(BackgroundFailureReporter) private readonly failures?: BackgroundFailureReporter,
  ) {}

  @Process()
  async handle(job: Job<NotificationJob>) {
    const { clinicId, userId, type, title, body, data } = job.data;
    this.logger.debug(`Processing notification: ${type} → ${userId ?? 'clinic-wide'}`);

    // Failures propagate to Bull (retry/backoff) and are reported ONCE per attempt by onFailed (log + metric; alert only when exhausted).
    if (userId) {
      // Targeted notification
      // In-app staff notifications use the 'push' channel of the Notification model
      await this.prisma.notification.create({
        data: {
          clinicId, userId, type, subject: title, body, params: data ?? {},
          channel: NotificationChannel.push, status: NotificationStatus.sent, sentAt: new Date(),
        },
      });
    } else {
      // Broadcast to all active staff in clinic
      const staff = await this.prisma.user.findMany({
        where:  { clinicId, isActive: true },
        select: { id: true },
      });

      await this.prisma.notification.createMany({
        data: staff.map((u) => ({
          clinicId, userId: u.id, type, subject: title, body, params: data ?? {},
          channel: NotificationChannel.push, status: NotificationStatus.sent, sentAt: new Date(),
        })),
      });
    }
  }

  /** Bull `failed`: every failed attempt (retry pending) and the final one (exhausted → critical alert). */
  @OnQueueFailed()
  onFailed(job: Job<NotificationJob>, err: unknown) {
    this.failures?.jobFailed(NOTIFICATION_QUEUE, job, err);
  }

  /** Bull `error`: queue/Redis level problem with no job attached. */
  @OnQueueError()
  onError(err: unknown) {
    this.failures?.queueError(NOTIFICATION_QUEUE, err);
  }
}
