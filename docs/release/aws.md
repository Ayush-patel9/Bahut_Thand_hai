# WarmRoute AWS deployment review

**Status on 20 December 2026 IST.** Still not deployed: no deployment was approved and the build machine has no AWS or SAM CLI. The exact commands are in the [release branch's progress notes](../engineering-notes.md#deployment). Earlier, on 19 December: prepared locally. The AWS SDK profile list was empty and read-only STS returned `NoCredentialsError`. An authenticated account, its free-tier eligibility, any available credits, and the final provisioning approval remain pending. There is no deployed URL yet.

## Proposed judging environment

| Setting | Proposal |
| --- | --- |
| Account and access | Dedicated account and temporary non-root deployment identity, verified by STS before any cloud mutation |
| Region and stack | Mumbai, `ap-south-1`, `warmroute-hackathon-demo` |
| Public entry point | API Gateway HTTP API with TLS and a default proxy route to Lambda. No custom domain. Stage target 50 requests/s, burst 100, so 25 people tapping at once reach the database. The default throttles are best effort. |
| Compute | One on-demand Node.js 22 Lambda on arm64 at 1024 MB (more memory also means more CPU, so cold starts are shorter) and a 15-second timeout. The function serves static UI and API responses. No provisioned concurrency or VPC/NAT resources. |
| State | Two on-demand encrypted DynamoDB tables with no secondary indexes: the drives, and the passbook (one line per saved change, written in the same transaction, kept for 90 days). Both are retained if the stack is deleted. Strongly consistent reads and conditional writes. Demo creation only on this stack. New demo TTL is 14 days from the latest successful write. Expired items are hidden from reads and stale writes cannot renew them. DynamoDB physical deletion is asynchronous. |
| Reservation expiry | The EventBridge rule is disabled for this demo-only configuration. Enabling private drives activates a one-minute sweep and adds table Scan permission. Budget for the recurring reads before using that configuration. |
| IAM | Lambda can get and put items on the workspace table and put and query items on the passbook table (a transaction is authorised item by item), and write log streams only in its stack-owned log group. API Gateway receives permission to invoke the Lambda. The application uses no static keys. |
| Logs and packaging | One seven-day CloudWatch log group. SAM ZIP files go to the account's approved private S3 artifact bucket or the SAM-managed bucket explicitly approved with the stack. |
| Exposure and limits | Anyone can create a demo. Anyone with its editable URL can read and write it. Use synthetic records only. JSON requests are required for mutations, with a 12,000-byte body cap, bounded records and a 350,000-byte application snapshot cap below DynamoDB's 400 KB item limit. Service throttles and budget alerts leave residual public-traffic cost exposure. |
| Lifetime | Keep available through judging. Cleanup requires an explicit owner decision and has no automatic schedule. |

API and IAM details use the checked-in [SAM template](../../template.yaml). [DynamoDB limits](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html), [TTL behavior](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TTL.html), [HTTP API throttling](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-throttling.html)

## Estimated usage charges

Illustrative Mumbai on-demand subtotal, worked out for the earlier 256 MB, single-table design: **about US$0.04 before credits, data transfer, S3 artifacts, storage and tax**. Model one judging window with 10,000 HTTP requests of at most 512 KB each, 100 ms per Lambda invocation at 256 MB, 5,000 strongly consistent reads and 1,000 writes including retries at 8 KB each, and 0.02 GB log ingestion.

Since then the function has four times the memory (arm64 is cheaper per GB-second) and every change is a transaction that also writes a passbook line, and transactions use two write units per KB. Expect a few times this subtotal, still cents for a judging window.

| Meter | Approximate USD |
| --- | ---: |
| API Gateway at $1.05 per million requests | $0.0105 |
| Lambda requests and 250 GB-seconds | $0.0062 |
| 10,000 DynamoDB read units and 8,000 write units | $0.0071 |
| CloudWatch ingestion at $0.67/GB | $0.0134 |

These are workload assumptions, not measured cloud usage or a spending ceiling. Larger items and retries raise DynamoDB units. Public traffic and continuous visible-tab polling raise usage. Artifact storage, log storage and transfer depend on actual volume. Both tables have point-in-time recovery turned on, which is charged by table size; at demo sizes this is a few kilobytes. Check credits and Free Tier status in the account before proceeding, and agree on a billing alert and who can take the API offline if costs rise. AWS regional rates were checked against the Mumbai AWS Price List on 19 December 2026 IST. [API Gateway](https://aws.amazon.com/api-gateway/pricing/), [Lambda](https://aws.amazon.com/lambda/pricing/), [DynamoDB](https://aws.amazon.com/dynamodb/pricing/on-demand/), [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/)

## Authenticate and approve

Install AWS CLI v2. Use a non-root IAM Identity Center role and follow the browser sign-in. Use your organization's SSO directory region for the **SSO region** prompt. The workload's **default client region** is `ap-south-1`.

```sh
aws configure sso --profile warmroute-hackathon
aws sso login --profile warmroute-hackathon
aws sts get-caller-identity --profile warmroute-hackathon
```

A standalone AWS account can use CLI v2.32+ with `aws login --profile warmroute-hackathon --region ap-south-1` and a non-root console identity that has `SignInLocalDevelopmentAccess`. Keep credentials and device codes out of the repository and chat. Share the profile name so the deployment operator can confirm the account privately. [AWS CLI installation](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html), [AWS CLI with SSO](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html), [AWS CLI console sign-in](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html)

Grant the deployment identity or designated CloudFormation service role permission to create, inspect, execute and roll back change sets for the named stack, stage and access ZIPs in the approved bucket, manage the stack's API Gateway, Lambda, DynamoDB, EventBridge and CloudWatch Logs resources, and create/pass the narrowly scoped Lambda role. If a CloudFormation service role is used, the deployment caller needs permission to pass that role to CloudFormation. A read-only identity is enough for account identification. The deployer also needs read-only stack outputs and resource/metric inspection for verification. IAM permission boundaries, service-control policies and artifact-bucket policies must permit the resources shown in the change set.

Approve the verified account, proposed resources including the artifact bucket, billing exposure and the judging lifetime before creating a change set. The commands below upload an artifact and make a CloudFormation change set before execution.

## Deploy and verify after approval

```sh
npm ci
npm run package:aws
sam validate --lint --region ap-south-1
sam build
sam deploy --profile warmroute-hackathon --region ap-south-1 \
  --stack-name warmroute-hackathon-demo --resolve-s3 \
  --s3-prefix warmroute-hackathon-demo --capabilities CAPABILITY_IAM \
  --parameter-overrides DemoOnly=true --no-execute-changeset
```

Use `--s3-bucket` with the approved existing bucket instead of `--resolve-s3` when specified. Verify the change set has only the approved resources and creates the dedicated stack. Execute the inspected set with `aws cloudformation execute-change-set`. Wait for stack completion and get the output privately.

```sh
aws cloudformation describe-stacks --profile warmroute-hackathon --region ap-south-1 \
  --stack-name warmroute-hackathon-demo \
  --query 'Stacks[0].Outputs[?OutputKey==`AppUrl`].OutputValue | [0]' --output text
```

Run the [browser instructions](../guide.md#verify-locally) with the stack root URL appended to `node scripts/browser-checks.mjs`. This creates a synthetic demo and checks the hosted storage label, immutable preview, genuine 200/409 race from independent browsers, next-task offer, stale receipt, the 6/8 reallocation, 6/8/10 recorded deliveries, retained CSV and two-sweater draft. Capture the signed-out root page, result counts, API Gateway/Lambda invocation evidence and a consistent DynamoDB read of the test item's version and aggregate counts with an authorized read-only role. Keep request URLs, raw item records, ARNs, account numbers and workspace IDs out of shared evidence. Only the root demo URL should go in release documents.

## After judging

Wait for the owner to approve deletion. Verify the profile, account, region and stack name again. Export synthetic evidence the team wants to retain. Delete the dedicated stack with `aws cloudformation delete-stack --stack-name warmroute-hackathon-demo --profile warmroute-hackathon --region ap-south-1` and wait with `aws cloudformation wait stack-delete-complete` using the same flags. Stack deletion removes the table, its contents, public endpoint, function, execution role and stack-owned logs. Check for failed deletions and remove only the approved artifact prefix after any rollback window. A shared SAM artifact bucket or managed SAM bootstrap stack may serve other projects. Review later billing for delayed charges. [SAM deploy reference](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-cli-command-reference-sam-deploy.html)
