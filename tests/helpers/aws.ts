import { vi } from 'vitest';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { IvsClient } from '@aws-sdk/client-ivs';

type Handler = (command: { input: Record<string, unknown> }) => unknown;

/**
 * Routes each DynamoDB document-client command to a handler by command class name
 * (GetCommand, PutCommand, ...) and records every command sent.
 */
export function mockDynamo(handlers: Record<string, Handler> = {}) {
  const sent: Array<{ name: string; input: Record<string, unknown> }> = [];
  vi.spyOn(DynamoDBDocumentClient.prototype, 'send').mockImplementation((async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
    const name = command.constructor.name;
    sent.push({ name, input: command.input });
    const handler = handlers[name];
    return handler ? handler(command) : {};
  }) as never);
  return {
    sent,
    of: (name: string) => sent.filter((command) => command.name === name).map((command) => command.input),
  };
}

/** Same idea for the Amazon IVS client. Unhandled commands throw so tests notice them. */
export function mockIvs(handlers: Record<string, Handler> = {}) {
  const sent: Array<{ name: string; input: Record<string, unknown> }> = [];
  vi.spyOn(IvsClient.prototype, 'send').mockImplementation((async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
    const name = command.constructor.name;
    sent.push({ name, input: command.input });
    const handler = handlers[name];
    if (!handler) throw new Error(`Unexpected IVS command ${name}`);
    return handler(command);
  }) as never);
  return { sent, of: (name: string) => sent.filter((command) => command.name === name).map((command) => command.input) };
}

export function awsError(name: string, message = name) {
  return Object.assign(new Error(message), { name });
}

/** A minimal HTTP API (payload v2) event. Pass `user` to simulate the Cognito authorizer. */
export function httpEvent(method: string, path: string, options: { body?: unknown; user?: Record<string, unknown>; pathParameters?: Record<string, string> } = {}) {
  return {
    rawPath: path,
    pathParameters: options.pathParameters ?? {},
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    isBase64Encoded: false,
    requestContext: { http: { method }, ...(options.user ? { authorizer: { jwt: { claims: options.user } } } : {}) },
  } as unknown as APIGatewayProxyEventV2;
}

export const parse = (result: { body?: string }) => JSON.parse(String(result.body));
