# SeatSync

Thoughtful wedding seating, made simple. SeatSync helps a host manage a guest list, collect RSVPs, honor group and keep-apart preferences, generate a capacity-aware table plan, and publish it for guests.

## What works

- Create an event with a date, number of tables, and seats per table.
- Add and remove guests, organize people into groups that should sit together, and set guests who should sit at separate tables.
- Share a link for guests to update their RSVP.
- Generate a seating draft. Declined guests are excluded; pending guests are included so the host can plan ahead.
- Publish a plan, review table assignments, and export the plan as CSV.
- Local mode saves a demo event in browser storage. Configure AppSync to use the deployed AWS backend and live subscriptions.

The solver uses a bounded constraint search. It reports when seating rules cannot be satisfied instead of quietly creating an invalid arrangement.

## Stack

- React + TypeScript + Vite
- AWS Amplify Hosting for the web app
- AWS AppSync GraphQL API and subscriptions
- Amazon DynamoDB on-demand table with 90-day item expiry
- AWS Lambda (Python 3.12) for API operations and seating generation
- AWS Step Functions Express workflow to run the solver

## Run locally

Requirements: Node.js 20+ and npm.

```sh
npm ci
npm run dev
```

Without AWS environment variables the app runs in local demo mode and stores its data in this browser. Use **Explore with sample wedding data** to try guest management, preferences, seating, publishing, and CSV export.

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

The deployment outputs `GraphqlUrl`, `GraphqlApiKey`, and `AwsRegion`. Keep the API key out of source control. It is intended for a public demo client and can be extracted from the deployed site; never treat it as user authentication or use this API for sensitive information.

## Deploy the web app

1. In AWS Amplify, create a **Basic** hosting app and connect this GitHub repository's `main` branch.
2. Set these environment variables in the Amplify app's build settings, using the backend stack outputs:
   - `VITE_APPSYNC_URL` = `GraphqlUrl`
   - `VITE_APPSYNC_API_KEY` = `GraphqlApiKey`
   - `VITE_AWS_REGION` = `AwsRegion`
3. Keep the default `amplify.yml` build settings and deploy. Amplify provides the HTTPS `amplifyapp.com` link for the hackathon submission.

Build locally with the same backend config by setting those `VITE_...` variables before `npm run build`.

## Budget and cleanup

The app avoids always-on compute and uses DynamoDB on-demand billing. AWS usage is not guaranteed to fit within any particular credit balance; check credit eligibility, expiration, and spend in AWS Billing. Configure a billing budget alert before deploying. Alerts notify you but do not stop resources.

When the demo is over, remove the backend stack:

```sh
cd infra
npm run destroy
```

Delete or disconnect the Amplify hosting app separately in the Amplify console. The DynamoDB table is configured for stack removal; deleting the stack permanently deletes event data.

## Privacy note

Use demo data or guest names only. Do not enter phone numbers, email addresses, addresses, accessibility or health information, or other sensitive details. The current hackathon MVP uses an AppSync API key in the browser and is not an authentication system; anyone who has the event link may be able to access and change event information. Share event links only with people you trust. DynamoDB item expiry is asynchronous, so it is not an exact deletion deadline.
