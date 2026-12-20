# AWS deployment and verification

On 20 December 2026, the release was built and tested locally. AWS CLI found no configured profile and STS could not authenticate. No stack or budget was created in this session. No cloud or console evidence is claimed.

## Reproduce the local SAM run

Use the repository root and a clean checkout. With Node.js, npm, Chrome and AWS SAM CLI installed, run the following.

```sh
unset WARMROUTE_TABLE WARMROUTE_LEDGER_TABLE DYNAMODB_ENDPOINT WARMROUTE_STORAGE WARMROUTE_DATABASE_LABEL
export AWS_REGION=ap-south-1 SAM_CLI_TELEMETRY=0
npm ci && npm run package:aws
sam validate --lint --region ap-south-1
sam build && node scripts/package-checks.mjs
PORT=8787 node scripts/preview-sam.mjs
```

Open [the local story](http://127.0.0.1:8787/?new=story). The preview runs the SAM artifact through a loopback HTTP bridge. It passes API Gateway event fields to the packaged Lambda handler and uses in-memory ExtendDB. It cannot test cloud IAM, API Gateway limits or service latency. The footer shows the Git revision captured at package time. Stop the preview with Control-C.

## Deploy to Mumbai

Use the existing account with a working non-root profile. Confirm the account privately and review any existing stack before proceeding. A missing stack is normal for a first deployment. Stop on authentication or permissions errors.

```sh
export AWS_PROFILE=warmroute AWS_REGION=ap-south-1 SAM_CLI_TELEMETRY=0
aws sts get-caller-identity --query Account --output text >/dev/null
aws cloudformation describe-stacks --stack-name warmroute-winter --query 'Stacks[0].StackStatus' --output text
```

Build from the clean release commit with the package, validate, build and package-check commands above. In AWS Budgets, create one monthly recurring cost budget of USD 5 for the account. Set an actual cost email alert at 80% to the existing billing contact. Check for an existing equivalent budget first. Confirm the recipient privately. [Budget data can lag spending](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html). The notification does not cap charges.

```sh
sam deploy --stack-name warmroute-winter --region ap-south-1 --profile "$AWS_PROFILE" \
  --capabilities CAPABILITY_IAM --resolve-s3 --confirm-changeset \
  --no-fail-on-empty-changeset --parameter-overrides DemoOnly=true
```

Read the [SAM change set](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-cli-command-reference-sam-deploy.html) before confirming. Expect additions on the first deploy and in-place code updates on a redeploy. Reject deletions or replacements. Do not publish account numbers, resource identifiers, raw logs, workspace links or keys.

## Verify the deployed revision

```sh
APP_URL=$(aws cloudformation describe-stacks --stack-name warmroute-winter \
  --query 'Stacks[0].Outputs[?OutputKey==`AppUrl`].OutputValue | [0]' --output text)
node scripts/live-checks.mjs --url "$APP_URL" --region ap-south-1
npm run check:story -- --url "$APP_URL"
node scripts/screen-checks.mjs "$APP_URL"
node scripts/poster-checks.mjs "$APP_URL"
aws logs filter-log-events --log-group-name /aws/lambda/warmroute-winter-app \
  --filter-pattern ERROR --query 'length(events)' --output text
```

The live check requires Amazon DynamoDB and the current Git revision at health and in the browser. It verifies compression, reads, claims, the final receipts, passbook and refresh. Inspect the dated JSON in `docs/evidence/` before publishing. In a signed-out window, play the story at phone and laptop sizes and check the dare. Review logs around that time and inspect the drive and corresponding ledger entries privately. Redact account details, resource names, identifiers and links from any console images. Repackage and repeat verification after a new commit.

## Resources and cost controls

The [template](../../template.yaml) uses an HTTP API with throttling, one on-demand arm64 Lambda and two pay-per-request DynamoDB tables. The demo role can read and write drives, append and query passbook lines, and write its own logs. The expiry schedule is disabled for demo-only use. Enabling private drives also enables scans. The function uses its role, without embedded AWS credentials.

Public traffic, Lambda execution, transactions, recovery, retained storage, packaging artifacts, data transfer and logs can incur charges. Both tables have [point-in-time recovery](https://aws.amazon.com/dynamodb/pricing/on-demand/) enabled. Confirm account coverage before exposure and monitor billing through judging.

After judging, the owner may run `sam delete --stack-name warmroute-winter --region ap-south-1` with the same profile. Both tables are retained. Delete either table by hand only if its data is no longer wanted. Check the artifact bucket, budget and billing separately. Leave shared SAM resources intact.
