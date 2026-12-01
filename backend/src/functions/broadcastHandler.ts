import { IvsClient, CreateChannelCommand, GetStreamKeyCommand } from '@aws-sdk/client-ivs';

/**
 * Production Lambda handler for authorized IVS operations.
 * Never exposes stream keys to unauthenticated or non-owner callers.
 */
export async function createIvsChannelHandler(name: string) {
  const ivs = new IvsClient({});
  const res = await ivs.send(
    new CreateChannelCommand({
      name,
      latencyMode: 'LOW',
      type: 'STANDARD',
      authorized: false,
      recordingConfigurationArn: '', // Explicitly disabled for $20 budget guardrail
    })
  );
  return {
    channelArn: res.channel?.arn,
    playbackUrl: res.channel?.playbackUrl,
    ingestEndpoint: res.channel?.ingestEndpoint,
  };
}

export async function getStreamKeyHandler(
  channelArn: string,
  requesterId: string,
  ownerId: string
) {
  if (!requesterId || requesterId !== ownerId) {
    throw new Error('Forbidden: only the broadcast owner can retrieve stream keys');
  }
  const ivs = new IvsClient({});
  const res = await ivs.send(
    new GetStreamKeyCommand({ arn: channelArn })
  );
  return {
    streamKey: res.streamKey?.value,
  };
}
