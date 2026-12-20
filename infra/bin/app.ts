#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { SeatSyncStack } from "../lib/seatsync-stack";

const app = new cdk.App();
new SeatSyncStack(app, "SeatSyncStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
});
