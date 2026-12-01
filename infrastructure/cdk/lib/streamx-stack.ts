import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as ivs from 'aws-cdk-lib/aws-ivs';

export class StreamXStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // 1. Amazon Cognito User Pool
    const userPool = new cognito.UserPool(this, 'StreamXUserPool', {
      userPoolName: 'streamx-users',
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const userPoolClient = userPool.addClient('StreamXWebClient', {
      authFlows: { userSrp: true, userPassword: true },
    });

    // 2. Amazon S3 Bucket for thumbnails & static media
    const assetsBucket = new s3.Bucket(this, 'StreamXAssetsBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // 3. Amazon IVS Low-Latency Channel (Recording disabled for $20 budget)
    const ivsChannel = new ivs.CfnChannel(this, 'StreamXChannel', {
      name: 'streamx-mvp-channel',
      latencyMode: 'LOW',
      type: 'STANDARD',
      authorized: false,
    });

    // 4. DynamoDB Tables (PAY_PER_REQUEST = $0 idle cost)
    const tableProps = {
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    };

    new dynamodb.Table(this, 'UsersTable', {
      ...tableProps,
      tableName: 'streamx-users',
      partitionKey: { name: 'userId', type: dynamodb.AttributeType.STRING },
    });

    new dynamodb.Table(this, 'BroadcastsTable', {
      ...tableProps,
      tableName: 'streamx-broadcasts',
      partitionKey: { name: 'broadcastId', type: dynamodb.AttributeType.STRING },
    });

    new dynamodb.Table(this, 'PollsTable', {
      ...tableProps,
      tableName: 'streamx-polls',
      partitionKey: { name: 'pollId', type: dynamodb.AttributeType.STRING },
    });

    new dynamodb.Table(this, 'VotesTable', {
      ...tableProps,
      tableName: 'streamx-votes',
      partitionKey: { name: 'pollId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'userId', type: dynamodb.AttributeType.STRING },
    });

    new dynamodb.Table(this, 'ViewerSessionsTable', {
      ...tableProps,
      tableName: 'streamx-viewer-sessions',
      partitionKey: { name: 'sessionId', type: dynamodb.AttributeType.STRING },
    });

    new dynamodb.Table(this, 'StreamMetricsTable', {
      ...tableProps,
      tableName: 'streamx-stream-metrics',
      partitionKey: { name: 'broadcastId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'timestamp', type: dynamodb.AttributeType.STRING },
    });

    new dynamodb.Table(this, 'TranscriptsTable', {
      ...tableProps,
      tableName: 'streamx-transcripts',
      partitionKey: { name: 'broadcastId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'timestamp', type: dynamodb.AttributeType.STRING },
    });

    new cdk.CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new cdk.CfnOutput(this, 'UserPoolClientId', { value: userPoolClient.userPoolClientId });
    new cdk.CfnOutput(this, 'AssetsBucketName', { value: assetsBucket.bucketName });
    new cdk.CfnOutput(this, 'IvsChannelArn', { value: ivsChannel.attrArn });
    new cdk.CfnOutput(this, 'IvsPlaybackUrl', { value: ivsChannel.attrPlaybackUrl });
  }
}
