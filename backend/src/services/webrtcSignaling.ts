export type WebRtcRole = 'broadcaster' | 'viewer';

export interface WebRtcParticipant {
  connectionId: string;
  userId: string;
  role: WebRtcRole;
  joinedAt: number;
  lastSeenAt: number;
}

export class WebRtcRoomRegistry {
  private rooms = new Map<string, Map<string, WebRtcParticipant>>();
  private maxParticipants: number;
  private staleTimeoutMs: number;

  constructor(maxParticipants = Number(process.env.WEBRTC_MAX_PARTICIPANTS ?? 8), staleTimeoutMs = 60_000) {
    this.maxParticipants = Math.max(2, maxParticipants);
    this.staleTimeoutMs = staleTimeoutMs;
  }

  public joinRoom(
    broadcastId: string,
    participant: Omit<WebRtcParticipant, 'joinedAt' | 'lastSeenAt'>,
    ownerId: string,
    now = Date.now()
  ): { allowed: boolean; reason?: string; participants: WebRtcParticipant[] } {
    this.cleanupStale(broadcastId, now);

    if (participant.role === 'broadcaster' && participant.userId !== ownerId) {
      return { allowed: false, reason: 'Forbidden: only the broadcast owner can join as broadcaster', participants: [] };
    }

    let room = this.rooms.get(broadcastId);
    if (!room) {
      room = new Map();
      this.rooms.set(broadcastId, room);
    }

    if (!room.has(participant.connectionId) && room.size >= this.maxParticipants) {
      return {
        allowed: false,
        reason: `P2P room limit reached (${this.maxParticipants} participants max)`,
        participants: Array.from(room.values()),
      };
    }

    room.set(participant.connectionId, {
      ...participant,
      joinedAt: now,
      lastSeenAt: now,
    });

    return { allowed: true, participants: Array.from(room.values()) };
  }

  public leaveRoom(broadcastId: string, connectionId: string): void {
    const room = this.rooms.get(broadcastId);
    if (!room) return;
    room.delete(connectionId);
    if (room.size === 0) this.rooms.delete(broadcastId);
  }

  public cleanupStale(broadcastId: string, now = Date.now()): number {
    const room = this.rooms.get(broadcastId);
    if (!room) return 0;
    let removed = 0;
    for (const [connId, p] of room.entries()) {
      if (now - p.lastSeenAt > this.staleTimeoutMs) {
        room.delete(connId);
        removed++;
      }
    }
    if (room.size === 0) this.rooms.delete(broadcastId);
    return removed;
  }

  public getParticipants(broadcastId: string): WebRtcParticipant[] {
    return Array.from(this.rooms.get(broadcastId)?.values() ?? []);
  }
}

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

/**
 * Persistent DynamoDB-backed room state using the existing RealtimeConnections table
 * (partitionKey: connectionId, GSI: broadcastId-index, TTL: expiresAt).
 */
export class DynamoWebRtcRoomStore {
  private doc: DynamoDBDocumentClient;
  private tableName: string;
  private maxParticipants: number;

  constructor(
    tableName = process.env.CONNECTIONS_TABLE ?? 'streamx-connections',
    maxParticipants = Number(process.env.WEBRTC_MAX_PARTICIPANTS ?? 8)
  ) {
    this.doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    });
    this.tableName = tableName;
    this.maxParticipants = Math.max(2, maxParticipants);
  }

  async joinRoom(
    broadcastId: string,
    participant: Omit<WebRtcParticipant, 'joinedAt' | 'lastSeenAt'>,
    ownerId: string,
    now = Date.now()
  ): Promise<{ allowed: boolean; idempotent?: boolean; reason?: string }> {
    if (participant.role === 'broadcaster' && participant.userId !== ownerId) {
      return { allowed: false, reason: 'Forbidden: only the broadcast owner can join as broadcaster' };
    }

    const counterKey = { connectionId: `ROOM#${broadcastId}` };
    const nowSec = Math.floor(now / 1000);
    const maxAttempts = 3;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        await this.doc.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: this.tableName,
                  Key: counterKey,
                  // Do not set `broadcastId` on the counter item so it is excluded from `broadcastId-index` GSI queries
                  UpdateExpression:
                    'SET activeCount = if_not_exists(activeCount, :zero) + :one, roomCounterFor = :b, updatedAt = :now',
                  ConditionExpression:
                    'attribute_not_exists(activeCount) OR activeCount < :max',
                  ExpressionAttributeValues: {
                    ':zero': 0,
                    ':one': 1,
                    ':max': this.maxParticipants,
                    ':b': broadcastId,
                    ':now': now,
                  },
                },
              },
              {
                Put: {
                  TableName: this.tableName,
                  Item: {
                    connectionId: participant.connectionId,
                    broadcastId,
                    userId: participant.userId,
                    role: participant.role,
                    joinedAt: now,
                    lastSeenAt: now,
                    expiresAt: nowSec + 2 * 3600,
                  },
                  ConditionExpression: 'attribute_not_exists(connectionId)',
                },
              },
            ],
          })
        );
        return { allowed: true };
      } catch (err: unknown) {
        const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : '';
        if (name !== 'TransactionCanceledException') throw err;

        const reasons =
          (err as { CancellationReasons?: Array<{ Code?: string }> }).CancellationReasons ?? [];
        const hasConflict = reasons.some((r) => r.Code === 'TransactionConflict');
        if (hasConflict && attempt < maxAttempts - 1) {
          await new Promise((r) => setTimeout(r, 25 * 2 ** attempt));
          continue;
        }

        const existing = await this.doc.send(
          new GetCommand({
            TableName: this.tableName,
            Key: { connectionId: participant.connectionId },
          })
        );
        const item = existing.Item as
          | { broadcastId?: string; userId?: string; role?: string; expiresAt?: number }
          | undefined;
        if (item) {
          if (
            item.broadcastId === broadcastId &&
            item.userId === participant.userId &&
            item.role === participant.role &&
            typeof item.expiresAt === 'number' &&
            item.expiresAt > nowSec
          ) {
            return { allowed: true, idempotent: true };
          }
          return { allowed: false, reason: 'Connection record mismatch or expired' };
        }
        return {
          allowed: false,
          reason: `P2P room limit reached (${this.maxParticipants} participants max)`,
        };
      }
    }
    return { allowed: false, reason: 'Transaction conflict retry limit exceeded' };
  }

  async leaveRoom(connectionId: string, broadcastId?: string): Promise<void> {
    if (!broadcastId) return;
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        await this.doc.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Delete: {
                  TableName: this.tableName,
                  Key: { connectionId },
                  ConditionExpression: 'attribute_exists(connectionId)',
                },
              },
              {
                Update: {
                  TableName: this.tableName,
                  Key: { connectionId: `ROOM#${broadcastId}` },
                  UpdateExpression: 'SET activeCount = activeCount - :one, updatedAt = :now',
                  ConditionExpression: 'activeCount > :zero',
                  ExpressionAttributeValues: {
                    ':one': 1,
                    ':zero': 0,
                    ':now': Date.now(),
                  },
                },
              },
            ],
          })
        );
        return;
      } catch (err: unknown) {
        const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : '';
        if (name !== 'TransactionCanceledException') throw err;

        const reasons =
          (err as { CancellationReasons?: Array<{ Code?: string }> }).CancellationReasons ?? [];
        if (reasons.some((r) => r.Code === 'TransactionConflict') && attempt < maxAttempts - 1) {
          await new Promise((r) => setTimeout(r, 25 * 2 ** attempt));
          continue;
        }
        if (reasons[0]?.Code === 'ConditionalCheckFailed') {
          return; // Connection already absent (duplicate leave or TTL-deleted)
        }
        if (reasons[1]?.Code === 'ConditionalCheckFailed') {
          await this.reconcileRoomCount(broadcastId);
          return;
        }
        throw new Error(`leaveRoom transaction failed: ${JSON.stringify(reasons)}`);
      }
    }
    throw new Error('leaveRoom exceeded TransactionConflict retry limit');
  }

  /**
   * Reconciles activeCount from non-expired GSI records (used for TTL drift recovery).
   * Note: broadcastId-index is eventually consistent.
   */
  async reconcileRoomCount(broadcastId: string, now = Date.now()): Promise<number> {
    const counterKey = { connectionId: `ROOM#${broadcastId}` };
    const existingCounter = await this.doc.send(
      new GetCommand({ TableName: this.tableName, Key: counterKey })
    );
    const expectedUpdatedAt = (existingCounter.Item as { updatedAt?: number } | undefined)?.updatedAt;

    const res = await this.doc.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: 'broadcastId-index',
        KeyConditionExpression: 'broadcastId = :b',
        ExpressionAttributeValues: { ':b': broadcastId },
      })
    );
    const nowSec = Math.floor(now / 1000);
    const count = (res.Items ?? []).filter((item) => {
      const exp = (item as { expiresAt?: number }).expiresAt;
      return typeof exp !== 'number' || exp > nowSec;
    }).length;
    await this.doc.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: counterKey,
        UpdateExpression: 'SET activeCount = :c, roomCounterFor = :b, updatedAt = :now',
        ConditionExpression:
          expectedUpdatedAt === undefined
            ? 'attribute_not_exists(updatedAt)'
            : 'updatedAt = :expected',
        ExpressionAttributeValues: {
          ':c': count,
          ':b': broadcastId,
          ':now': now,
          ...(expectedUpdatedAt !== undefined ? { ':expected': expectedUpdatedAt } : {}),
        },
      })
    );
    return count;
  }
}
