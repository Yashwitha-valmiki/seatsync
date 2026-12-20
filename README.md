# SeatSync

Thoughtful wedding seating, made simple. SeatSync helps a host manage a guest list, collect RSVPs, honor group and keep-apart preferences, generate a capacity-aware table plan, and publish it for guests.

## What works

- Create an event with a date, number of tables, and seats per table.
- Add and remove guests, organize people into groups that should sit together, and set guests who should sit at separate tables.
- Share a link for guests to update their RSVP.
- Generate a seating draft. Declined guests are excluded; pending guests are included so the host can plan ahead.
- Publish a plan, review table assignments, and export the plan as CSV.
- Local mode saves a demo event in browser storage. Hosted mode uses AppSync, DynamoDB, Lambda, and Step Functions.

The solver uses a bounded constraint search. It reports when seating rules cannot be satisfied instead of quietly creating an invalid arrangement.

## Stack

- React + TypeScript + Vite
- AWS Amplify Hosting for the web app
- AWS AppSync GraphQL API
- Amazon DynamoDB on-demand table with 730-day item expiry
- AWS Lambda (Python 3.12) for API operations and seating generation
- AWS Step Functions Express workflow to run the solver

## Run locally

Requirements: Node.js 20+ and npm.

```sh
npm ci
npm run dev
```

Without AWS environment variables the app runs in local demo mode and stores its data in this browser. Use **Explore with sample wedding data** to try guest management, private RSVP links, seating, publishing, and CSV export.

Run the seating solver tests after installing the local test dependency:

```sh
python -m pip install -r backend/requirements-dev.txt
npm run test:solver
```

## Deploy the backend

Requirements: AWS CLI credentials for the account, Node.js 20+, and an AWS region that supports AppSync and Step Functions Express.

```sh
cd infra
npm ci
npm run deploy
```

On the first CDK deployment in an account/region, bootstrap CDK if prompted:

```sh
npx cdk bootstrap aws://ACCOUNT_ID/REGION
```

The deployment outputs `GraphqlUrl`, `GraphqlApiKey`, and `AwsRegion`. The AppSync API key is public in a browser app and is not the security boundary. Event operations require a separate random 256-bit host secret, stored only as a SHA-256 hash in DynamoDB. Each guest receives a separate random RSVP token; only its hash is stored, and it can access or update only that guest's response. Rotating an invite invalidates the old link.

## Deploy the web app

1. In AWS Amplify, create a **Basic** hosting app and connect this GitHub repository's `main` branch.
2. Set these environment variables in the Amplify app's build settings, using the backend stack outputs:
   - `VITE_APPSYNC_URL` = `GraphqlUrl`
   - `VITE_APPSYNC_API_KEY` = `GraphqlApiKey`
   - `VITE_APP_MODE` = `aws`
3. Keep the default `amplify.yml` build settings and deploy. Amplify provides the HTTPS `amplifyapp.com` link for the hackathon submission.

The private host URL contains its access token in the URL fragment (after `#`, so it is not sent in HTTP requests). Save that private link securely; there is no account-based recovery if it is lost. Copy each guest's individual RSVP URL from the link icon beside their name. Only share the guest link with its intended recipient. A published plan reveals only the recipient's own table through their link.

Host dashboards recheck data every 15 seconds while open. This avoids unauthenticated subscriptions that could expose guest-list changes to anyone who knows an event ID.

## Budget and cleanup

The app avoids always-on compute and uses DynamoDB on-demand billing. AWS usage is not guaranteed to fit within any particular credit balance; check credit eligibility, expiration, and spend in AWS Billing. Configure a billing budget alert before deploying. Alerts notify you but do not stop resources.

When the demo is over, remove the backend stack:

```sh
cd infra
npm run destroy
```

Delete or disconnect the Amplify hosting app separately in the Amplify console. The DynamoDB table is configured for stack removal; deleting the stack permanently deletes event data.

## Access and privacy

The host URL is a bearer secret: anyone who receives it has host control. Store it privately and use **Copy private host link** only for a trusted co-host. Guest RSVP links are individual bearer secrets and should be sent privately. If a link is forwarded, the host can rotate it. The API key alone does not grant event access.

This is a hackathon app, not an audited event-management service. Do not store phone numbers, email addresses, home addresses, payment data, or sensitive accessibility/health details. Use a dedicated AWS account, enable billing alerts, review the deployed IAM permissions, and test with consenting participants before using real guest names. DynamoDB TTL expiry is asynchronous; use stack teardown to delete the demo data. The host token cannot currently be recovered if its private link is lost.

## Automated checks

```sh
npm ci && npm run build
cd infra && npm ci && npm run build && npx cdk synth --quiet
cd .. && npm run test:solver
```
