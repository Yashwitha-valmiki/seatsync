"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SeatSyncStack = void 0;
const path = require("path");
const aws_cdk_lib_1 = require("aws-cdk-lib");
class SeatSyncStack extends aws_cdk_lib_1.Stack {
    constructor(scope, id, props) {
        super(scope, id, props);
        const table = new aws_cdk_lib_1.aws_dynamodb.Table(this, "SeatSyncData", {
            partitionKey: { name: "pk", type: aws_cdk_lib_1.aws_dynamodb.AttributeType.STRING },
            sortKey: { name: "sk", type: aws_cdk_lib_1.aws_dynamodb.AttributeType.STRING },
            billingMode: aws_cdk_lib_1.aws_dynamodb.BillingMode.PAY_PER_REQUEST,
            timeToLiveAttribute: "expiresAt",
            removalPolicy: aws_cdk_lib_1.RemovalPolicy.DESTROY,
        });
        const backendPath = path.join(__dirname, "../../backend");
        const solver = new aws_cdk_lib_1.aws_lambda.Function(this, "SeatingSolver", {
            runtime: aws_cdk_lib_1.aws_lambda.Runtime.PYTHON_3_12,
            handler: "handler.lambda_handler",
            code: aws_cdk_lib_1.aws_lambda.Code.fromAsset(backendPath),
            memorySize: 512,
            timeout: aws_cdk_lib_1.Duration.seconds(45),
            environment: {
                TABLE_NAME: table.tableName,
                SOLVER_MODE: "true",
            },
        });
        table.grantReadWriteData(solver);
        const solveTask = new aws_cdk_lib_1.aws_stepfunctions_tasks.LambdaInvoke(this, "SolveSeating", {
            lambdaFunction: solver,
            payload: aws_cdk_lib_1.aws_stepfunctions.TaskInput.fromJsonPathAt("$"),
            payloadResponseOnly: true,
        });
        const stateMachine = new aws_cdk_lib_1.aws_stepfunctions.StateMachine(this, "SeatingWorkflow", {
            stateMachineType: aws_cdk_lib_1.aws_stepfunctions.StateMachineType.EXPRESS,
            definitionBody: aws_cdk_lib_1.aws_stepfunctions.DefinitionBody.fromChainable(solveTask),
            timeout: aws_cdk_lib_1.Duration.seconds(50),
            logs: {
                destination: new aws_cdk_lib_1.aws_logs.LogGroup(this, "WorkflowLogs", {
                    retention: aws_cdk_lib_1.aws_logs.RetentionDays.ONE_WEEK,
                    removalPolicy: aws_cdk_lib_1.RemovalPolicy.DESTROY,
                }),
                level: aws_cdk_lib_1.aws_stepfunctions.LogLevel.ERROR,
                includeExecutionData: false,
            },
        });
        const resolver = new aws_cdk_lib_1.aws_lambda.Function(this, "GraphqlResolver", {
            runtime: aws_cdk_lib_1.aws_lambda.Runtime.PYTHON_3_12,
            handler: "handler.lambda_handler",
            code: aws_cdk_lib_1.aws_lambda.Code.fromAsset(backendPath),
            memorySize: 256,
            timeout: aws_cdk_lib_1.Duration.seconds(25),
            environment: {
                TABLE_NAME: table.tableName,
                STATE_MACHINE_ARN: stateMachine.stateMachineArn,
            },
        });
        table.grantReadWriteData(resolver);
        resolver.addToRolePolicy(new aws_cdk_lib_1.aws_iam.PolicyStatement({
            actions: ["states:StartSyncExecution"],
            resources: [stateMachine.stateMachineArn],
        }));
        const api = new aws_cdk_lib_1.aws_appsync.GraphqlApi(this, "SeatSyncApi", {
            name: "seatsync-api",
            definition: aws_cdk_lib_1.aws_appsync.Definition.fromFile(path.join(backendPath, "schema.graphql")),
            authorizationConfig: {
                defaultAuthorization: {
                    authorizationType: aws_cdk_lib_1.aws_appsync.AuthorizationType.API_KEY,
                    apiKeyConfig: {
                        name: "SeatSyncDemoKey",
                        expires: aws_cdk_lib_1.Expiration.after(aws_cdk_lib_1.Duration.days(365)),
                    },
                },
            },
            logConfig: {
                fieldLogLevel: aws_cdk_lib_1.aws_appsync.FieldLogLevel.ERROR,
                excludeVerboseContent: true,
                retention: aws_cdk_lib_1.aws_logs.RetentionDays.ONE_WEEK,
            },
            xrayEnabled: false,
        });
        const dataSource = api.addLambdaDataSource("SeatSyncResolverSource", resolver);
        for (const [typeName, fieldNames] of Object.entries({
            Query: ["getEvent", "getGuests", "getPlan"],
            Mutation: ["createEvent", "addGuest", "updateGuest", "removeGuest", "generatePlan", "publishPlan"],
        })) {
            for (const fieldName of fieldNames) {
                dataSource.createResolver(`${fieldName}Resolver`, { typeName, fieldName });
            }
        }
        new aws_cdk_lib_1.CfnOutput(this, "GraphqlUrl", { value: api.graphqlUrl });
        new aws_cdk_lib_1.CfnOutput(this, "GraphqlApiKey", { value: api.apiKey ?? "" });
        new aws_cdk_lib_1.CfnOutput(this, "AwsRegion", { value: this.region });
        new aws_cdk_lib_1.CfnOutput(this, "DynamoTableName", { value: table.tableName });
    }
}
exports.SeatSyncStack = SeatSyncStack;
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoic2VhdHN5bmMtc3RhY2suanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyJzZWF0c3luYy1zdGFjay50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiOzs7QUFBQSw2QkFBNkI7QUFDN0IsNkNBY3FCO0FBR3JCLE1BQWEsYUFBYyxTQUFRLG1CQUFLO0lBQ3RDLFlBQVksS0FBZ0IsRUFBRSxFQUFVLEVBQUUsS0FBa0I7UUFDMUQsS0FBSyxDQUFDLEtBQUssRUFBRSxFQUFFLEVBQUUsS0FBSyxDQUFDLENBQUM7UUFFeEIsTUFBTSxLQUFLLEdBQUcsSUFBSSwwQkFBUSxDQUFDLEtBQUssQ0FBQyxJQUFJLEVBQUUsY0FBYyxFQUFFO1lBQ3JELFlBQVksRUFBRSxFQUFFLElBQUksRUFBRSxJQUFJLEVBQUUsSUFBSSxFQUFFLDBCQUFRLENBQUMsYUFBYSxDQUFDLE1BQU0sRUFBRTtZQUNqRSxPQUFPLEVBQUUsRUFBRSxJQUFJLEVBQUUsSUFBSSxFQUFFLElBQUksRUFBRSwwQkFBUSxDQUFDLGFBQWEsQ0FBQyxNQUFNLEVBQUU7WUFDNUQsV0FBVyxFQUFFLDBCQUFRLENBQUMsV0FBVyxDQUFDLGVBQWU7WUFDakQsbUJBQW1CLEVBQUUsV0FBVztZQUNoQyxhQUFhLEVBQUUsMkJBQWEsQ0FBQyxPQUFPO1NBQ3JDLENBQUMsQ0FBQztRQUVILE1BQU0sV0FBVyxHQUFHLElBQUksQ0FBQyxJQUFJLENBQUMsU0FBUyxFQUFFLGVBQWUsQ0FBQyxDQUFDO1FBQzFELE1BQU0sTUFBTSxHQUFHLElBQUksd0JBQU0sQ0FBQyxRQUFRLENBQUMsSUFBSSxFQUFFLGVBQWUsRUFBRTtZQUN4RCxPQUFPLEVBQUUsd0JBQU0sQ0FBQyxPQUFPLENBQUMsV0FBVztZQUNuQyxPQUFPLEVBQUUsd0JBQXdCO1lBQ2pDLElBQUksRUFBRSx3QkFBTSxDQUFDLElBQUksQ0FBQyxTQUFTLENBQUMsV0FBVyxDQUFDO1lBQ3hDLFVBQVUsRUFBRSxHQUFHO1lBQ2YsT0FBTyxFQUFFLHNCQUFRLENBQUMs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QUMsQ0FBQztJQUNyRSxDQUFDO0NBQ0Y7QUFoR0Qsc0NBZ0dDIiwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0ICogYXMgcGF0aCBmcm9tIFwicGF0aFwiO1xuaW1wb3J0IHtcbiAgYXdzX2FwcHN5bmMgYXMgYXBwc3luYyxcbiAgYXdzX2R5bmFtb2RiIGFzIGR5bmFtb2RiLFxuICBhd3NfaWFtIGFzIGlhbSxcbiAgYXdzX2xhbWJkYSBhcyBsYW1iZGEsXG4gIGF3c19sb2dzIGFzIGxvZ3MsXG4gIGF3c19zdGVwZnVuY3Rpb25zIGFzIHNmbixcbiAgYXdzX3N0ZXBmdW5jdGlvbnNfdGFza3MgYXMgdGFza3MsXG4gIENmbk91dHB1dCxcbiAgRHVyYXRpb24sXG4gIEV4cGlyYXRpb24sXG4gIFJlbW92YWxQb2xpY3ksXG4gIFN0YWNrLFxuICBTdGFja1Byb3BzLFxufSBmcm9tIFwiYXdzLWNkay1saWJcIjtcbmltcG9ydCB7IENvbnN0cnVjdCB9IGZyb20gXCJjb25zdHJ1Y3RzXCI7XG5cbmV4cG9ydCBjbGFzcyBTZWF0U3luY1N0YWNrIGV4dGVuZHMgU3RhY2sge1xuICBjb25zdHJ1Y3RvcihzY29wZTogQ29uc3RydWN0LCBpZDogc3RyaW5nLCBwcm9wcz86IFN0YWNrUHJvcHMpIHtcbiAgICBzdXBlcihzY29wZSwgaWQsIHByb3BzKTtcblxuICAgIGNvbnN0IHRhYmxlID0gbmV3IGR5bmFtb2RiLlRhYmxlKHRoaXMsIFwiU2VhdFN5bmNEYXRhXCIsIHtcbiAgICAgIHBhcnRpdGlvbktleTogeyBuYW1lOiBcInBrXCIsIHR5cGU6IGR5bmFtb2RiLkF0dHJpYnV0ZVR5cGUuU1RSSU5HIH0sXG4gICAgICBzb3J0S2V5OiB7IG5hbWU6IFwic2tcIiwgdHlwZTogZHluYW1vZGIuQXR0cmlidXRlVHlwZS5TVFJJTkcgfSxcbiAgICAgIGJpbGxpbmdNb2RlOiBkeW5hbW9kYi5CaWxsaW5nTW9kZS5QQVlfUEVSX1JFUVVFU1QsXG4gICAgICB0aW1lVG9MaXZlQXR0cmlidXRlOiBcImV4cGlyZXNBdFwiLFxuICAgICAgcmVtb3ZhbFBvbGljeTogUmVtb3ZhbFBvbGljeS5ERVNUUk9ZLFxuICAgIH0pO1xuXG4gICAgY29uc3QgYmFja2VuZFBhdGggPSBwYXRoLmpvaW4oX19kaXJuYW1lLCBcIi4uLy4uL2JhY2tlbmRcIik7XG4gICAgY29uc3Qgc29sdmVyID0gbmV3IGxhbWJkYS5GdW5jdGlvbih0aGlzLCBcIlNlYXRpbmdTb2x2ZXJcIiwge1xuICAgICAgcnVudGltZTogbGFtYmRhLlJ1bnRpbWUuUFlUSE9OXzNfMTIsXG4gICAgICBoYW5kbGVyOiBcImhhbmRsZXIubGFtYmRhX2hhbmRsZXJcIixcbiAgICAgIGNvZGU6IGxhbWJkYS5Db2RlLmZyb21Bc3NldChiYWNrZW5kUGF0aCksXG4gICAgICBtZW1vcnlTaXplOiA1MTIsXG4gICAgICB0aW1lb3V0OiBEdXJhdGlvbi5zZWNvbmRzKDQ1KSxcbiAgICAgIGVudmlyb25tZW50OiB7XG4gICAgICAgIFRBQkxFX05BTUU6IHRhYmxlLnRhYmxlTmFtZSxcbiAgICAgICAgU09MVkVSX01PREU6IFwidHJ1ZVwiLFxuICAgICAgfSxcbiAgICB9KTtcbiAgICB0YWJsZS5ncmFudFJlYWRXcml0ZURhdGEoc29sdmVyKTtcblxuICAgIGNvbnN0IHNvbHZlVGFzayA9IG5ldyB0YXNrcy5MYW1iZGFJbnZva2UodGhpcywgXCJTb2x2ZVNlYXRpbmdcIiwge1xuICAgICAgbGFtYmRhRnVuY3Rpb246IHNvbHZlcixcbiAgICAgIHBheWxvYWQ6IHNmbi5UYXNrSW5wdXQuZnJvbUpzb25QYXRoQXQoXCIkXCIpLFxuICAgICAgcGF5bG9hZFJlc3BvbnNlT25seTogdHJ1ZSxcbiAgICB9KTtcbiAgICBjb25zdCBzdGF0ZU1hY2hpbmUgPSBuZXcgc2ZuLlN0YXRlTWFjaGluZSh0aGlzLCBcIlNlYXRpbmdXb3JrZmxvd1wiLCB7XG4gICAgICBzdGF0ZU1hY2hpbmVUeXBlOiBzZm4uU3RhdGVNYWNoaW5lVHlwZS5FWFBSRVNTLFxuICAgICAgZGVmaW5pdGlvbkJvZHk6IHNmbi5EZWZpbml0aW9uQm9keS5mcm9tQ2hhaW5hYmxlKHNvbHZlVGFzayksXG4gICAgICB0aW1lb3V0OiBEdXJhdGlvbi5zZWNvbmRzKDUwKSxcbiAgICAgIGxvZ3M6IHtcbiAgICAgICAgZGVzdGluYXRpb246IG5ldyBsb2dzLkxvZ0dyb3VwKHRoaXMsIFwiV29ya2Zsb3dMb2dzXCIsIHtcbiAgICAgICAgICByZXRlbnRpb246IGxvZ3MuUmV0ZW50aW9uRGF5cy5PTkVfV0VFSyxcbiAgICAgICAgICByZW1vdmFsUG9saWN5OiBSZW1vdmFsUG9saWN5LkRFU1RST1ksXG4gICAgICAgIH0pLFxuICAgICAgICBsZXZlbDogc2ZuLkxvZ0xldmVsLkVSUk9SLFxuICAgICAgICBpbmNsdWRlRXhlY3V0aW9uRGF0YTogZmFsc2UsXG4gICAgICB9LFxuICAgIH0pO1xuXG4gICAgY29uc3QgcmVzb2x2ZXIgPSBuZXcgbGFtYmRhLkZ1bmN0aW9uKHRoaXMsIFwiR3JhcGhxbFJlc29sdmVyXCIsIHtcbiAgICAgIHJ1bnRpbWU6IGxhbWJkYS5SdW50aW1lLlBZVEhPTl8zXzEyLFxuICAgICAgaGFuZGxlcjogXCJoYW5kbGVyLmxhbWJkYV9oYW5kbGVyXCIsXG4gICAgICBjb2RlOiBsYW1iZGEuQ29kZS5mcm9tQXNzZXQoYmFja2VuZFBhdGgpLFxuICAgICAgbWVtb3J5U2l6ZTogMjU2LFxuICAgICAgdGltZW91dDogRHVyYXRpb24uc2Vjb25kcygyNSksXG4gICAgICBlbnZpcm9ubWVudDoge1xuICAgICAgICBUQUJMRV9OQU1FOiB0YWJsZS50YWJsZU5hbWUsXG4gICAgICAgIFNUQVRFX01BQ0hJTkVfQVJOOiBzdGF0ZU1hY2hpbmUuc3RhdGVNYWNoaW5lQXJuLFxuICAgICAgfSxcbiAgICB9KTtcbiAgICB0YWJsZS5ncmFudFJlYWRXcml0ZURhdGEocmVzb2x2ZXIpO1xuICAgIHJlc29sdmVyLmFkZFRvUm9sZVBvbGljeShuZXcgaWFtLlBvbGljeVN0YXRlbWVudCh7XG4gICAgICBhY3Rpb25zOiBbXCJzdGF0ZXM6U3RhcnRTeW5jRXhlY3V0aW9uXCJdLFxuICAgICAgcmVzb3VyY2VzOiBbc3RhdGVNYWNoaW5lLnN0YXRlTWFjaGluZUFybl0sXG4gICAgfSkpO1xuXG4gICAgY29uc3QgYXBpID0gbmV3IGFwcHN5bmMuR3JhcGhxbEFwaSh0aGlzLCBcIlNlYXRTeW5jQXBpXCIsIHtcbiAgICAgIG5hbWU6IFwic2VhdHN5bmMtYXBpXCIsXG4gICAgICBkZWZpbml0aW9uOiBhcHBzeW5jLkRlZmluaXRpb24uZnJvbUZpbGUocGF0aC5qb2luKGJhY2tlbmRQYXRoLCBcInNjaGVtYS5ncmFwaHFsXCIpKSxcbiAgICAgIGF1dGhvcml6YXRpb25Db25maWc6IHtcbiAgICAgICAgZGVmYXVsdEF1dGhvcml6YXRpb246IHtcbiAgICAgICAgICBhdXRob3JpemF0aW9uVHlwZTogYXBwc3luYy5BdXRob3JpemF0aW9uVHlwZS5BUElfS0VZLFxuICAgICAgICAgIGFwaUtleUNvbmZpZzoge1xuICAgICAgICAgICAgbmFtZTogXCJTZWF0U3luY0RlbW9LZXlcIixcbiAgICAgICAgICAgIGV4cGlyZXM6IEV4cGlyYXRpb24uYWZ0ZXIoRHVyYXRpb24uZGF5cygzNjUpKSxcbiAgICAgICAgICB9LFxuICAgICAgICB9LFxuICAgICAgfSxcbiAgICAgIGxvZ0NvbmZpZzoge1xuICAgICAgICBmaWVsZExvZ0xldmVsOiBhcHBzeW5jLkZpZWxkTG9nTGV2ZWwuRVJST1IsXG4gICAgICAgIGV4Y2x1ZGVWZXJib3NlQ29udGVudDogdHJ1ZSxcbiAgICAgICAgcmV0ZW50aW9uOiBsb2dzLlJldGVudGlvbkRheXMuT05FX1dFRUssXG4gICAgICB9LFxuICAgICAgeHJheUVuYWJsZWQ6IGZhbHNlLFxuICAgIH0pO1xuICAgIGNvbnN0IGRhdGFTb3VyY2UgPSBhcGkuYWRkTGFtYmRhRGF0YVNvdXJjZShcIlNlYXRTeW5jUmVzb2x2ZXJTb3VyY2VcIiwgcmVzb2x2ZXIpO1xuICAgIGZvciAoY29uc3QgW3R5cGVOYW1lLCBmaWVsZE5hbWVzXSBvZiBPYmplY3QuZW50cmllcyh7XG4gICAgICBRdWVyeTogW1wiZ2V0RXZlbnRcIiwgXCJnZXRHdWVzdHNcIiwgXCJnZXRQbGFuXCJdLFxuICAgICAgTXV0YXRpb246IFtcImNyZWF0ZUV2ZW50XCIsIFwiYWRkR3Vlc3RcIiwgXCJ1cGRhdGVHdWVzdFwiLCBcInJlbW92ZUd1ZXN0XCIsIFwiZ2VuZXJhdGVQbGFuXCIsIFwicHVibGlzaFBsYW5cIl0sXG4gICAgfSkpIHtcbiAgICAgIGZvciAoY29uc3QgZmllbGROYW1lIG9mIGZpZWxkTmFtZXMpIHtcbiAgICAgICAgZGF0YVNvdXJjZS5jcmVhdGVSZXNvbHZlcihgJHtmaWVsZE5hbWV9UmVzb2x2ZXJgLCB7IHR5cGVOYW1lLCBmaWVsZE5hbWUgfSk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgbmV3IENmbk91dHB1dCh0aGlzLCBcIkdyYXBocWxVcmxcIiwgeyB2YWx1ZTogYXBpLmdyYXBocWxVcmwgfSk7XG4gICAgbmV3IENmbk91dHB1dCh0aGlzLCBcIkdyYXBocWxBcGlLZXlcIiwgeyB2YWx1ZTogYXBpLmFwaUtleSA/PyBcIlwiIH0pO1xuICAgIG5ldyBDZm5PdXRwdXQodGhpcywgXCJBd3NSZWdpb25cIiwgeyB2YWx1ZTogdGhpcy5yZWdpb24gfSk7XG4gICAgbmV3IENmbk91dHB1dCh0aGlzLCBcIkR5bmFtb1RhYmxlTmFtZVwiLCB7IHZhbHVlOiB0YWJsZS50YWJsZU5hbWUgfSk7XG4gIH1cbn1cbiJdfQ==