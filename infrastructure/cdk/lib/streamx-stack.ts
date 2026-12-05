import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as auth from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';

export class StreamXStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const webOrigin = process.env.WEB_ORIGIN ?? 'http://localhost:5173';
    const retain = cdk.RemovalPolicy.RETAIN;
    const userPool = new cognito.UserPool(this, 'StreamXUsers', {
      userPoolName: 'streamx-users', selfSignUpEnabled: true, signInAliases: { email: true },
      standardAttributes: { email: { required: true, mutable: false }, fullname: { required: false, mutable: true } },
      autoVerify: { email: true }, passwordPolicy: { minLength: 12, requireDigits: true, requireLowercase: true, requireUppercase: true, requireSymbols: true },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY, removalPolicy: retain,
    });

    const assets = new s3.Bucket(this, 'StreamXMedia', {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      cors: [{ allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET, s3.HttpMethods.HEAD], allowedOrigins: [webOrigin, 'https://*.cloudfront.net'], allowedHeaders: ['content-type', 'x-amz-*'], exposedHeaders: ['ETag'], maxAge: 3600 }],
      lifecycleRules: [{ abortIncompleteMultipartUploadAfter: cdk.Duration.days(1) }],
      removalPolicy: retain,
    });

    const siteBucket = new s3.Bucket(this, 'StreamXWebAssets', {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: retain,
    });
    const distribution = new cloudfront.Distribution(this, 'StreamXWebDistribution', {
      defaultRootObject: 'index.html',
      defaultBehavior: { origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket), viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS, compress: true, cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED },
      additionalBehaviors: { 'media/*': { origin: origins.S3BucketOrigin.withOriginAccessControl(assets), viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS, cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED, allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD_OPTIONS } },
      errorResponses: [
        { httpStatus: 403, responseHttpStatus: 200, responsePagePath: '/index.html', ttl: cdk.Duration.seconds(0) },
        { httpStatus: 404, responseHttpStatus: 200, responsePagePath: '/index.html', ttl: cdk.Duration.seconds(0) },
      ],
      enableIpv6: true,
    });
    const appUrl = `https://${distribution.distributionDomainName}`;
    const hostedPrefix = process.env.COGNITO_DOMAIN_PREFIX ?? `streamx-${cdk.Names.uniqueResourceName(this, { allowedSpecialCharacters: '-', maxLength: 48 }).toLowerCase()}`;
    const userPoolDomain = userPool.addDomain('StreamXHostedLogin', { cognitoDomain: { domainPrefix: hostedPrefix } });
    const userPoolClient = userPool.addClient('StreamXWebClient', {
      authFlows: { userSrp: true },
      preventUserExistenceErrors: true,
      accessTokenValidity: cdk.Duration.hours(1), idTokenValidity: cdk.Duration.hours(1), refreshTokenValidity: cdk.Duration.days(30),
      oAuth: { flows: { authorizationCodeGrant: true }, scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE], callbackUrls: [`${appUrl}/auth/callback`, `${webOrigin}/auth/callback`], logoutUrls: [`${appUrl}/login`, `${webOrigin}/login`] },
    });

    const identityPool = new cognito.CfnIdentityPool(this, 'StreamXIdentityPool', {
      allowUnauthenticatedIdentities: false,
      cognitoIdentityProviders: [{ clientId: userPoolClient.userPoolClientId, providerName: `cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`, serverSideTokenCheck: true }],
    });
    const transcriptionEnabled = process.env.ENABLE_TRANSCRIBE === 'true';
    const authenticatedRole = new iam.Role(this, 'StreamXAuthenticatedIdentityRole', {
      assumedBy: new iam.FederatedPrincipal('cognito-identity.amazonaws.com', {
        StringEquals: { 'cognito-identity.amazonaws.com:aud': identityPool.ref },
        'ForAnyValue:StringLike': { 'cognito-identity.amazonaws.com:amr': 'authenticated' },
      }, 'sts:AssumeRoleWithWebIdentity'),
    });
    if (transcriptionEnabled) authenticatedRole.addToPolicy(new iam.PolicyStatement({ actions: ['transcribe:StartStreamTranscription', 'transcribe:StartStreamTranscriptionWebSocket'], resources: ['*'] }));
    new cognito.CfnIdentityPoolRoleAttachment(this, 'StreamXIdentityPoolRoles', { identityPoolId: identityPool.ref, roles: { authenticated: authenticatedRole.roleArn } });

    const tableProps = { billingMode: dynamodb.BillingMode.PAY_PER_REQUEST, encryption: dynamodb.TableEncryption.AWS_MANAGED, pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true }, removalPolicy: retain };
    const broadcasts = new dynamodb.Table(this, 'Broadcasts', { ...tableProps, partitionKey: { name: 'broadcastId', type: dynamodb.AttributeType.STRING } });
    broadcasts.addGlobalSecondaryIndex({ indexName: 'hostId-index', partitionKey: { name: 'hostId', type: dynamodb.AttributeType.STRING }, sortKey: { name: 'createdAt', type: dynamodb.AttributeType.STRING }, projectionType: dynamodb.ProjectionType.ALL });
    const polls = new dynamodb.Table(this, 'Polls', { ...tableProps, partitionKey: { name: 'pollId', type: dynamodb.AttributeType.STRING } });
    polls.addGlobalSecondaryIndex({ indexName: 'broadcastId-index', partitionKey: { name: 'broadcastId', type: dynamodb.AttributeType.STRING }, sortKey: { name: 'createdAt', type: dynamodb.AttributeType.STRING }, projectionType: dynamodb.ProjectionType.ALL });
    const votes = new dynamodb.Table(this, 'Votes', { ...tableProps, partitionKey: { name: 'pollId', type: dynamodb.AttributeType.STRING }, sortKey: { name: 'userId', type: dynamodb.AttributeType.STRING } });
    const sessions = new dynamodb.Table(this, 'ViewerSessions', { ...tableProps, partitionKey: { name: 'sessionId', type: dynamodb.AttributeType.STRING }, timeToLiveAttribute: 'expiresAt' });
    const metrics = new dynamodb.Table(this, 'StreamMetrics', { ...tableProps, partitionKey: { name: 'broadcastId', type: dynamodb.AttributeType.STRING }, sortKey: { name: 'timestamp', type: dynamodb.AttributeType.STRING } });
    const transcripts = new dynamodb.Table(this, 'Transcripts', { ...tableProps, partitionKey: { name: 'broadcastId', type: dynamodb.AttributeType.STRING }, sortKey: { name: 'timestamp', type: dynamodb.AttributeType.STRING } });
    const connections = new dynamodb.Table(this, 'RealtimeConnections', { ...tableProps, partitionKey: { name: 'connectionId', type: dynamodb.AttributeType.STRING }, timeToLiveAttribute: 'expiresAt' });
    connections.addGlobalSecondaryIndex({ indexName: 'broadcastId-index', partitionKey: { name: 'broadcastId', type: dynamodb.AttributeType.STRING }, sortKey: { name: 'connectionId', type: dynamodb.AttributeType.STRING }, projectionType: dynamodb.ProjectionType.ALL });

    const authorizer = new auth.HttpUserPoolAuthorizer('StreamXCognitoAuthorizer', userPool, { userPoolClients: [userPoolClient], identitySource: ['$request.header.Authorization'] });
    const wsApi = new apigwv2.WebSocketApi(this, 'StreamXRealtimeApi', { apiName: 'streamx-realtime', routeSelectionExpression: '$request.body.action' });
    const apiHandler = new nodejs.NodejsFunction(this, 'StreamXApiHandler', {
      entry: path.resolve(__dirname, '../../../backend/src/functions/apiHandler.ts'), handler: 'handler', runtime: lambda.Runtime.NODEJS_22_X,
      timeout: cdk.Duration.seconds(20), memorySize: 512, tracing: lambda.Tracing.ACTIVE,
      environment: { BROADCASTS_TABLE: broadcasts.tableName, POLLS_TABLE: polls.tableName, VOTES_TABLE: votes.tableName, METRICS_TABLE: metrics.tableName, CONNECTIONS_TABLE: connections.tableName, MEDIA_BUCKET: assets.bucketName, MEDIA_CDN_URL: appUrl, WS_PUBLISH_ENDPOINT: `https://${wsApi.apiId}.execute-api.${this.region}.amazonaws.com/prod` },
      bundling: { minify: true, sourceMap: true, target: 'node20', externalModules: [] },
    });
    broadcasts.grantReadWriteData(apiHandler); polls.grantReadWriteData(apiHandler); votes.grantReadWriteData(apiHandler); metrics.grantReadData(apiHandler); connections.grantReadWriteData(apiHandler); assets.grantPut(apiHandler, 'media/*');
    apiHandler.addToRolePolicy(new iam.PolicyStatement({ actions: ['ivs:CreateChannel', 'ivs:GetStreamKey', 'ivs:GetStream', 'ivs:StopStream'], resources: ['*'] }));
    apiHandler.addToRolePolicy(new iam.PolicyStatement({ actions: ['cloudwatch:GetMetricData'], resources: ['*'] }));
    // Lets the API push poll and status updates to connected WebSocket clients.
    wsApi.grantManageConnections(apiHandler);

    // Keeps broadcast status in step with IVS when a stream drops or reconnects.
    const ivsEventHandler = new nodejs.NodejsFunction(this, 'StreamXIvsEventHandler', {
      entry: path.resolve(__dirname, '../../../backend/src/functions/apiHandler.ts'), handler: 'ivsEventHandler', runtime: lambda.Runtime.NODEJS_22_X,
      timeout: cdk.Duration.seconds(20), memorySize: 256, tracing: lambda.Tracing.ACTIVE,
      environment: { BROADCASTS_TABLE: broadcasts.tableName, CONNECTIONS_TABLE: connections.tableName, WS_PUBLISH_ENDPOINT: `https://${wsApi.apiId}.execute-api.${this.region}.amazonaws.com/prod` },
      bundling: { minify: true, sourceMap: true, target: 'node20', externalModules: [] },
    });
    broadcasts.grantReadWriteData(ivsEventHandler); connections.grantReadWriteData(ivsEventHandler); wsApi.grantManageConnections(ivsEventHandler);
    ivsEventHandler.addToRolePolicy(new iam.PolicyStatement({ actions: ['ivs:ListTagsForResource'], resources: ['*'] }));
    new events.Rule(this, 'StreamXIvsStreamStateRule', {
      description: 'Updates StreamX broadcast status when an IVS stream starts, ends or fails.',
      eventPattern: { source: ['aws.ivs'], detailType: ['IVS Stream State Change'], detail: { event_name: ['Stream Start', 'Stream End', 'Stream Failure'] } },
      targets: [new targets.LambdaFunction(ivsEventHandler, { retryAttempts: 2 })],
    });

    const httpApi = new apigwv2.HttpApi(this, 'StreamXHttpApi', {
      apiName: 'streamx-api',
      corsPreflight: { allowOrigins: [webOrigin, appUrl], allowHeaders: ['authorization', 'content-type'], allowMethods: [apigwv2.CorsHttpMethod.ANY], maxAge: cdk.Duration.hours(1) },
    });
    const httpIntegration = new integrations.HttpLambdaIntegration('StreamXHttpIntegration', apiHandler);
    const protectedRoutes: Array<[string, apigwv2.HttpMethod]> = [
      ['/broadcasts', apigwv2.HttpMethod.GET], ['/broadcasts', apigwv2.HttpMethod.POST], ['/broadcasts/{broadcastId}/start', apigwv2.HttpMethod.POST], ['/broadcasts/{broadcastId}/stop', apigwv2.HttpMethod.POST], ['/ivs/stream-key', apigwv2.HttpMethod.POST], ['/ivs/channels', apigwv2.HttpMethod.POST], ['/polls', apigwv2.HttpMethod.POST], ['/polls/{pollId}/vote', apigwv2.HttpMethod.POST], ['/polls/{pollId}/close', apigwv2.HttpMethod.POST], ['/broadcasts/{broadcastId}/metrics', apigwv2.HttpMethod.GET],
      ['/media/upload-url', apigwv2.HttpMethod.POST],
    ];
    for (const [pathPattern, method] of protectedRoutes) httpApi.addRoutes({ path: pathPattern, methods: [method], integration: httpIntegration, authorizer });
    httpApi.addRoutes({ path: '/broadcasts/{broadcastId}', methods: [apigwv2.HttpMethod.GET], integration: httpIntegration });
    httpApi.addRoutes({ path: '/broadcasts/{broadcastId}/polls', methods: [apigwv2.HttpMethod.GET], integration: httpIntegration });
    httpApi.addRoutes({ path: '/broadcasts/{broadcastId}/health', methods: [apigwv2.HttpMethod.GET], integration: httpIntegration });

    const wsHandler = new nodejs.NodejsFunction(this, 'StreamXRealtimeHandler', {
      entry: path.resolve(__dirname, '../../../backend/src/functions/websocketHandler.ts'), handler: 'handler', runtime: lambda.Runtime.NODEJS_22_X, timeout: cdk.Duration.seconds(10), memorySize: 256, tracing: lambda.Tracing.ACTIVE,
      environment: { CONNECTIONS_TABLE: connections.tableName, BROADCASTS_TABLE: broadcasts.tableName, COGNITO_USER_POOL_ID: userPool.userPoolId, COGNITO_CLIENT_ID: userPoolClient.userPoolClientId },
      bundling: { minify: true, sourceMap: true, target: 'node20', externalModules: [] },
    });
    connections.grantReadWriteData(wsHandler); broadcasts.grantReadData(wsHandler); wsApi.grantManageConnections(wsHandler);
    for (const routeKey of ['$connect', '$disconnect', '$default']) wsApi.addRoute(routeKey, { integration: new integrations.WebSocketLambdaIntegration(`${routeKey}Integration`, wsHandler) });
    const wsStage = new apigwv2.WebSocketStage(this, 'StreamXRealtimeStage', { webSocketApi: wsApi, stageName: 'prod', autoDeploy: true });

    const distDir = path.resolve(__dirname, '../../../apps/web/dist');
    const runtimeConfig = `window.__STREAMX_CONFIG__=${cdk.Stack.of(this).toJsonString({ apiBaseUrl: httpApi.apiEndpoint, wsUrl: wsStage.url, cognitoClientId: userPoolClient.userPoolClientId, userPoolId: userPool.userPoolId, cognitoDomain: `https://${hostedPrefix}.auth.${this.region}.amazoncognito.com`, identityPoolId: identityPool.ref, transcribeEnabled: transcriptionEnabled, awsRegion: this.region, videoProvider: 'aws', appMode: 'production' })};`;
    new s3deploy.BucketDeployment(this, 'StreamXWebDeployment', {
      sources: [s3deploy.Source.asset(distDir, { exclude: ['runtime-config.js'] }), s3deploy.Source.data('runtime-config.js', runtimeConfig)],
      destinationBucket: siteBucket, distribution, distributionPaths: ['/*'], prune: true,
      cacheControl: [s3deploy.CacheControl.maxAge(cdk.Duration.minutes(5))],
    });

    const budgetEmail = process.env.BUDGET_ALERT_EMAIL;
    const budget = new budgets.CfnBudget(this, 'StreamXMonthlyBudget', {
      budget: { budgetName: 'StreamX-Monthly-Cost-Guardrail', budgetLimit: { amount: 20, unit: 'USD' }, timeUnit: 'MONTHLY', budgetType: 'COST', costTypes: { includeTax: true, includeSubscription: true, useBlended: false, includeRefund: false, includeCredit: false, includeUpfront: true, includeRecurring: true, includeOtherSubscription: true, includeSupport: false, includeDiscount: true, useAmortized: false } },
      notificationsWithSubscribers: budgetEmail ? [25, 50, 80, 100].map((percentage) => ({ notification: { notificationType: 'ACTUAL', comparisonOperator: 'GREATER_THAN', threshold: percentage, thresholdType: 'PERCENTAGE' }, subscribers: [{ address: budgetEmail, subscriptionType: 'EMAIL' }] })) : undefined,
    });
    void budget;

    new cdk.CfnOutput(this, 'HttpApiUrl', { value: httpApi.apiEndpoint });
    new cdk.CfnOutput(this, 'RealtimeWebSocketUrl', { value: wsStage.url });
    new cdk.CfnOutput(this, 'WebApplicationUrl', { value: appUrl });
    new cdk.CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new cdk.CfnOutput(this, 'UserPoolClientId', { value: userPoolClient.userPoolClientId });
    new cdk.CfnOutput(this, 'IdentityPoolId', { value: identityPool.ref });
    new cdk.CfnOutput(this, 'CognitoHostedUiUrl', { value: userPoolDomain.signInUrl(userPoolClient, { redirectUri: `${appUrl}/auth/callback` }) });
    new cdk.CfnOutput(this, 'AssetsBucketName', { value: assets.bucketName });
    new cdk.CfnOutput(this, 'WebDistributionId', { value: distribution.distributionId });
  }
}
