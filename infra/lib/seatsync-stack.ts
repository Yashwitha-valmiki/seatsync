import * as path from "path";
import {
  aws_appsync as appsync,
  aws_dynamodb as dynamodb,
  aws_iam as iam,
  aws_lambda as lambda,
  aws_logs as logs,
  aws_stepfunctions as sfn,
  aws_stepfunctions_tasks as tasks,
  CfnOutput,
  Duration,
  Expiration,
  RemovalPolicy,
  Stack,
  StackProps,
} from "aws-cdk-lib";
import { Construct } from "constructs";

export class SeatSyncStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const table = new dynamodb.Table(this, "SeatSyncData", {
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "sk", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: "expiresAt",
      removalPolicy: RemovalPolicy.DESTROY,
    });
    table.addGlobalSecondaryIndex({
      indexName: "byInviteToken",
      partitionKey: { name: "inviteTokenHash", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "eventId", type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    const backendPath = path.join(__dirname, "../../backend");
    const solver = new lambda.Function(this, "SeatingSolver", {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: "handler.lambda_handler",
      code: lambda.Code.fromAsset(backendPath),
      memorySize: 512,
      timeout: Duration.seconds(45),
      environment: {
        TABLE_NAME: table.tableName,
        SOLVER_MODE: "true",
      },
    });
    table.grantReadWriteData(solver);

    const solveTask = new tasks.LambdaInvoke(this, "SolveSeating", {
      lambdaFunction: solver,
      payload: sfn.TaskInput.fromJsonPathAt("$"),
      payloadResponseOnly: true,
    });
    const stateMachine = new sfn.StateMachine(this, "SeatingWorkflow", {
      stateMachineType: sfn.StateMachineType.EXPRESS,
      definitionBody: sfn.DefinitionBody.fromChainable(solveTask),
      timeout: Duration.seconds(50),
      logs: {
        destination: new logs.LogGroup(this, "WorkflowLogs", {
          retention: logs.RetentionDays.ONE_WEEK,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
        level: sfn.LogLevel.ERROR,
        includeExecutionData: false,
      },
    });

    const resolver = new lambda.Function(this, "GraphqlResolver", {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: "handler.lambda_handler",
      code: lambda.Code.fromAsset(backendPath),
      memorySize: 256,
      timeout: Duration.seconds(25),
      environment: {
        TABLE_NAME: table.tableName,
        STATE_MACHINE_ARN: stateMachine.stateMachineArn,
      },
    });
    table.grantReadWriteData(resolver);
    resolver.addToRolePolicy(new iam.PolicyStatement({
      actions: ["states:StartSyncExecution"],
      resources: [stateMachine.stateMachineArn],
    }));

    const api = new appsync.GraphqlApi(this, "SeatSyncApi", {
      name: "seatsync-api",
      definition: appsync.Definition.fromFile(path.join(backendPath, "schema.graphql")),
      authorizationConfig: {
        defaultAuthorization: {
          authorizationType: appsync.AuthorizationType.API_KEY,
          apiKeyConfig: {
            name: "SeatSyncDemoKey",
            expires: Expiration.after(Duration.days(365)),
          },
        },
      },
      logConfig: {
        fieldLogLevel: appsync.FieldLogLevel.ERROR,
        excludeVerboseContent: true,
        retention: logs.RetentionDays.ONE_WEEK,
      },
      xrayEnabled: false,
    });
    const dataSource = api.addLambdaDataSource("SeatSyncResolverSource", resolver);
    for (const [typeName, fieldNames] of Object.entries({
      Query: ["getEvent", "getGuests", "getPlan", "getGuestPortal"],
      Mutation: [
        "createEvent",
        "addGuest",
        "rotateGuestInvite",
        "updateGuest",
        "removeGuest",
        "moveGuests",
        "generatePlan",
        "publishPlan",
        "submitGuestRsvp",
      ],
    })) {
      for (const fieldName of fieldNames) {
        dataSource.createResolver(`${fieldName}Resolver`, { typeName, fieldName });
      }
    }

    new CfnOutput(this, "GraphqlUrl", { value: api.graphqlUrl });
    new CfnOutput(this, "GraphqlApiKey", { value: api.apiKey ?? "" });
    new CfnOutput(this, "AwsRegion", { value: this.region });
    new CfnOutput(this, "DynamoTableName", { value: table.tableName });
  }
}
