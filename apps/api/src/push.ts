import webpush from 'web-push';
import type { BallRecord } from '@krikbuzz/shared';
import { config } from './config.js';
import type { DatabaseStore } from './db/index.js';

export class PushService {
  readonly enabled: boolean;

  constructor(private readonly db: DatabaseStore) {
    if (config.vapidPublicKey && config.vapidPrivateKey) {
      webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);
      this.enabled = true;
    } else {
      this.enabled = false;
    }
  }

  getPublicKey(): string | null {
    return this.enabled ? config.vapidPublicKey : null;
  }

  async notifyWicket(ball: BallRecord): Promise<void> {
    if (!this.enabled || !ball.isWicket) return;
    const subs = await this.db.listPushSubscriptions();
    if (subs.length === 0) return;

    const payload = JSON.stringify({
      title: `WICKET! ${ball.battingTeam} ${ball.scoreAfter}`,
      body: `${ball.batter} is ${ball.wicketType ?? 'out'} b ${ball.bowler} (${ball.oversAfter} ov)`,
      tag: `wicket-${ball.matchId}-${ball.seq}`,
      data: { matchId: ball.matchId, seq: ball.seq },
    });

    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload,
          );
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await this.db.deletePushSubscriptionByEndpoint(sub.endpoint);
          }
        }
      }),
    );
  }
}
