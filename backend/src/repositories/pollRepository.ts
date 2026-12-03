import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { Poll } from '@streamx/shared';

export interface VoteResult {
  success: boolean;
  duplicate: boolean;
  message: string;
}

/**
 * Enforces one vote per user per poll using DynamoDB conditional writes:
 * attribute_not_exists(pollId) AND attribute_not_exists(userId)
 */
export class DynamoPollRepository {
  private doc: DynamoDBDocumentClient;
  private votesTable: string;
  private pollsTable: string;

  constructor(
    pollsTable = process.env.POLLS_TABLE ?? 'streamx-polls',
    votesTable = process.env.VOTES_TABLE ?? 'streamx-votes'
  ) {
    const client = new DynamoDBClient({});
    this.doc = DynamoDBDocumentClient.from(client);
    this.pollsTable = pollsTable;
    this.votesTable = votesTable;
  }

  async castVote(
    pollId: string,
    userId: string,
    selectedOption: string
  ): Promise<VoteResult> {
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.votesTable,
          Item: {
            pollId,
            userId,
            selectedOption,
            timestamp: new Date().toISOString(),
          },
          ConditionExpression:
            'attribute_not_exists(pollId) AND attribute_not_exists(userId)',
        })
      );
      return { success: true, duplicate: false, message: 'Vote recorded' };
    } catch (err: unknown) {
      if (
        err &&
        typeof err === 'object' &&
        'name' in err &&
        err.name === 'ConditionalCheckFailedException'
      ) {
        return {
          success: false,
          duplicate: true,
          message: 'Duplicate vote rejected',
        };
      }
      throw err;
    }
  }

  async closePoll(pollId: string): Promise<void> {
    await this.doc.send(
      new UpdateCommand({
        TableName: this.pollsTable,
        Key: { pollId },
        UpdateExpression: 'SET #s = :closed, closedAt = :now',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: {
          ':closed': 'CLOSED',
          ':now': new Date().toISOString(),
        },
      })
    );
  }
}

/**
 * In-memory equivalent for local unit tests and mock mode.
 */
export class InMemoryPollRepository {
  private votes = new Set<string>();
  private polls = new Map<string, Poll>();

  createPoll(poll: Poll): Poll {
    this.polls.set(poll.pollId, poll);
    return poll;
  }

  castVote(pollId: string, userId: string, optionId: string): VoteResult {
    const poll = this.polls.get(pollId);
    if (!poll) throw new Error('Poll not found');
    if (poll.status !== 'ACTIVE') {
      return { success: false, duplicate: false, message: 'Poll is closed' };
    }
    if (!poll.options.some((option) => option.id === optionId)) {
      return { success: false, duplicate: false, message: 'Invalid poll option' };
    }
    const key = `${pollId}#${userId}`;
    if (this.votes.has(key)) {
      return { success: false, duplicate: true, message: 'Duplicate vote rejected' };
    }
    this.votes.add(key);
    poll.totalVotes += 1;
    poll.options = poll.options.map((o) =>
      o.id === optionId ? { ...o, votes: o.votes + 1 } : o
    );
    return { success: true, duplicate: false, message: 'Vote recorded' };
  }

  closePoll(pollId: string): Poll {
    const poll = this.polls.get(pollId);
    if (!poll) throw new Error('Poll not found');
    poll.status = 'CLOSED';
    poll.closedAt = new Date().toISOString();
    return poll;
  }
}
