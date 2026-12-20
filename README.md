# SeatSync

**A seat for everyone.** SeatSync helps wedding hosts coordinate guest RSVPs and create seating plans that respect table capacity, social groups, and keep-apart preferences.

> Built for Winter Hacks in collaboration with AWS Builder Center.

## Project submission

Wedding seating is difficult to coordinate when guest responses change, groups need to stay together, and some guests need separate tables. SeatSync brings those details into one workspace and checks the seating constraints before a plan can be published.

- **Audience:** Wedding hosts and planners
- **Source code:** [Yashwitha-valmiki/seatsync](https://github.com/Yashwitha-valmiki/seatsync)
- **Live demo:** Pending AWS Amplify deployment

## What it does

- Create an event with a date, table count, and seats per table.
- Add and remove guests, track RSVPs, and share an individual private RSVP link with each guest.
- Group guests who should sit together and mark guests who must sit at separate tables.
- Generate a draft seating plan. Declined guests are excluded; pending guests are included so hosts can plan ahead.
- Move guests between tables while preserving group and keep-apart constraints.
- Validate the plan before publishing it. Guests see only their own table assignment, and only after publication.
- Export table assignments as CSV.
- Try the workflow with sample wedding data in the app.

The seating solver uses a bounded constraint search. If it cannot find an arrangement that satisfies all constraints and capacity limits, it reports the problem instead of publishing an invalid plan.

## AWS architecture

```mermaid
flowchart LR
    Host[Host browser] --> Web[React app on AWS Amplify]
    Guest[Guest RSVP link] --> Web
    Web --> API[AWS AppSync GraphQL API]
    API --> Resolver[Resolver AWS Lambda]
    Resolver --> Data[(Amazon DynamoDB)]
    Resolver --> Workflow[AWS Step Functions Express]
    Workflow --> Solver[Seating solver AWS Lambda]
    Solver --> Data
```

- **Frontend:** React, TypeScript, and Vite, hosted on AWS Amplify.
- **API:** AWS AppSync GraphQL, backed by AWS Lambda resolvers.
- **Persistence:** Amazon DynamoDB on-demand table with a guest-invite lookup index and 730-day item expiry.
- **Seating generation:** AWS Step Functions Express invokes a Python 3.12 Lambda solver.
- **Updates:** The host dashboard refreshes every 15 seconds; it does not use public guest-list subscriptions.

## Run locally

Requirements: Node.js 20 or later, npm, and Python 3.

```sh
git clone https://github.com/Yashwitha-valmiki/seatsync.git
cd seatsync
npm ci
npm run dev
```

Open the local URL printed by Vite. Without AWS environment variables, the app uses demo mode and stores data in the current browser's local storage. Select **Explore with sample wedding data** to try guest management, RSVPs, seating, publishing, and CSV export.

## Checks

Build the frontend:

```sh
npm ci
npm run build
```

Run the backend seating and access-control tests:

```sh
python -m pip install -r backend/requirements-dev.txt
npm run test:solver
```

Build and synthesize the AWS infrastructure:

```sh
cd infra
npm ci
npm run build
npx cdk synth --quiet
```

## Deploy to AWS

The deployment uses AWS CDK. Configure AWS credentials with permission to deploy the stack, choose a region that supports AppSync and Step Functions Express, and set that same region in the AWS CLI and CDK commands. Example below uses `ap-south-1` (Mumbai).

### Backend

From the repository root:

```sh
cd infra
npm ci
export AWS_DEFAULT_REGION=ap-south-1
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
npx cdk bootstrap "aws://${ACCOUNT_ID}/ap-south-1"
npm run deploy
```

Bootstrap is needed once for each AWS account and region. The deployment outputs `GraphqlUrl`, `GraphqlApiKey`, and `AwsRegion`.

### Frontend

In AWS Amplify, create a hosting app connected to this repository's `main` branch. Keep the existing `amplify.yml` build settings and set these Amplify environment variables using the backend stack outputs:

| Variable | Value |
| --- | --- |
| `VITE_APPSYNC_URL` | `GraphqlUrl` |
| `VITE_APPSYNC_API_KEY` | `GraphqlApiKey` |
| `VITE_APP_MODE` | `aws` |

Deploy the branch and use the Amplify-provided HTTPS URL as the live demo link. Re-deploy after changing build environment variables.

## Security and privacy

- Host and guest links are bearer secrets. Anyone who receives a host link can control that event; guest links are limited to the intended guest's RSVP and personal table view.
- Host and guest tokens are generated from cryptographically secure randomness. Only SHA-256 hashes are stored in DynamoDB; tokens are not stored there.
- The AppSync API key is included in the browser app and is not the event-access security boundary.
- Save the private host link securely. There is no account-based recovery if it is lost. Hosts can rotate a guest's invite to invalidate an old link.
- Do not enter phone numbers, email addresses, home addresses, payment details, or sensitive health/accessibility information. Use consenting participants and non-sensitive demo data.

SeatSync is a hackathon project, not an audited event-management service. DynamoDB TTL deletion is asynchronous. Removing the CDK stack permanently deletes its table; delete or disconnect the Amplify app separately.

## Cost and cleanup

The stack uses on-demand DynamoDB and serverless services, but AWS charges depend on usage, region, account plan, and credit eligibility. Credits are not a spending cap. Review the AWS Billing console and configure budget alerts before deployment; alerts do not stop resources.

To remove the backend stack:

```sh
cd infra
npm run destroy
```

Delete the Amplify hosting app separately in the AWS console. Stack removal permanently deletes event data.
