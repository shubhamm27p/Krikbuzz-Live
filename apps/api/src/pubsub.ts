import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import type { WsMessage } from '@krikbuzz/shared';

export type MessageHandler = (matchId: string, message: WsMessage) => void;

export interface PubSubBus {
  readonly mode: 'redis' | 'local';
  publish(matchId: string, message: WsMessage): Promise<void>;
  subscribe(handler: MessageHandler): () => void;
  close(): Promise<void>;
}

const CHANNEL_PREFIX = 'krikbuzz:match:';

export class LocalPubSub implements PubSubBus {
  readonly mode = 'local' as const;
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  async publish(matchId: string, message: WsMessage): Promise<void> {
    this.emitter.emit('message', matchId, message);
  }

  subscribe(handler: MessageHandler): () => void {
    this.emitter.on('message', handler);
    return () => this.emitter.off('message', handler);
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

export class RedisPubSub implements PubSubBus {
  readonly mode = 'redis' as const;
  private pub: Redis;
  private sub: Redis;
  private handlers = new Set<MessageHandler>();

  constructor(redisUrl: string) {
    this.pub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
    this.sub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
    this.sub.psubscribe(`${CHANNEL_PREFIX}*`).catch((err) => {
      console.error('Redis psubscribe failed:', err);
    });
    this.sub.on('pmessage', (_pattern, channel, raw) => {
      const matchId = channel.slice(CHANNEL_PREFIX.length);
      try {
        const parsed = JSON.parse(raw) as WsMessage;
        for (const handler of this.handlers) {
          handler(matchId, parsed);
        }
      } catch (err) {
        console.error('Failed to parse pubsub message:', err);
      }
    });
  }

  async publish(matchId: string, message: WsMessage): Promise<void> {
    await this.pub.publish(`${CHANNEL_PREFIX}${matchId}`, JSON.stringify(message));
  }

  subscribe(handler: MessageHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  async close(): Promise<void> {
    this.handlers.clear();
    await Promise.allSettled([this.pub.quit(), this.sub.quit()]);
  }
}

export function createPubSub(redisUrl: string): PubSubBus {
  return redisUrl ? new RedisPubSub(redisUrl) : new LocalPubSub();
}
