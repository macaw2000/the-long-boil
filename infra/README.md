# Infrastructure

The AWS CDK app for The Long Boil (GDD section 11, rollout phase 0). TypeScript, CDK v2, us-west-2. It is its own npm package, not one of the engine workspaces.

```
cd infra
npm install
npx cdk synth          # works with no context and no AWS credentials
npx tsc --noEmit
```

## Stacks

One environment per synth, chosen with `-c env=dev`. Only `dev` exists, and since 26 November 2026 it **is production**: real players on thelongboil.com, live Stripe, retained data (deletion protection on RDS and the user pool, 7-day backups), no dev clock. The stacks kept the name `dev` because a new env name makes a new user pool, and every player's login is their `sub` in this one. The pre-cutover snapshot is `longboil-pre-prod-2026-11-26`.

| Stack | Region | Holds |
| --- | --- | --- |
| `LongBoil-dev-Foundation` | us-west-2 | ECR repository, monthly budget, daily spend email, GitHub OIDC provider and deploy role |
| `LongBoil-dev-Certificate` | us-east-1 | The ACM certificate for CloudFront. Only with a custom domain |
| `LongBoil-dev-App` | us-west-2 | VPC (no NAT), RDS PostgreSQL (t4g.micro), ECS on Fargate (arm64) behind an ALB, S3 and CloudFront, Cognito |

The repository is in its own stack so an image can be pushed before the service that runs it exists.

## Context

Pass with `-c key=value`. An empty value counts as not given.

| Key | Default | What it does |
| --- | --- | --- |
| `env` | `dev` | Environment name. Prefixes stacks and resource names |
| `account` | `CDK_DEFAULT_ACCOUNT` (from your credentials) | Target account. Needed for a custom domain, because of the cross-region certificate |
| `imageTag` | `latest` | Server image tag in ECR. The workflow passes the commit SHA, so a hand deploy should pass the running one too |
| `domainName` | none (CloudFront's own domain) | The site's domain, e.g. `play.example.com`. Needs `hostedZoneId` |
| `hostedZoneId` | none | Route 53 zone holding `domainName` |
| `hostedZoneName` | `domainName` | The zone's name, when the site is a subdomain of it |
| `cognitoDomainPrefix` | `long-boil-<env>` | Hosted sign-in at `<prefix>.auth.us-west-2.amazoncognito.com`. Must be unused across all of AWS |
| `googleClientId` | none (no Google sign-in) | Google OAuth client id. Its secret is read from Secrets Manager (below) |
| `adminEmails` | none | Google accounts, comma-separated, that get the dev tools (skipping the dev clock, story controls) and skip the trading gate. The same email through Discord is not an admin |
| `discordClientId` | none (no Discord sign-in) | Discord application id. Its secret is read from Secrets Manager (below) |
| `alertEmail` | none (no budget, with a synth warning) | Who gets the budget alarms ($100 a month: at 80% actual and 100% forecast) and a spend email every morning (yesterday's spend by service and the month so far, from Cost Explorer) |
| `githubRepo` | none (no deploy role) | `owner/name` allowed to deploy from `main` |
| `githubRepoIds` | none; required with `githubRepo` | `<owner id>/<repository id>`, for GitHub's immutable OIDC subject (`repo:<owner>@<owner id>/<name>@<repo id>:ref:refs/heads/main`). `gh api repos/<owner>/<name> -q '.owner.id, .id'` prints both |
| `cloudFrontPrefixListId` | `pl-82a045eb` | CloudFront's origin-facing prefix list in us-west-2, the only source the ALB admits |
| `desiredCount` | per environment (dev 1) | Server task count. `0` parks dev |

Whatever context was used for a deploy must be used for every later one, or the missing pieces are removed. The workflow reads it from repository variables for that reason.

## Server environment

The task definition sets the contract with `engine/packages/server`:

- `HOST=0.0.0.0`, `PORT=3000`, `API_PREFIX=/api`
- `PGHOST`, `PGPORT`, `PGDATABASE=long_boil`, `PGSSLMODE=require`; `PGUSER` and `PGPASSWORD` as ECS secrets from the database secret (`long-boil/<env>/postgres`)
- `SESSION_SECRET` as an ECS secret from `long-boil/<env>/session`, which the stack generates: the key the server signs its own session tokens with (work order 050), for stores that cannot sign in through Cognito. Nobody types it. Replacing its value signs every such player out
- `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `CORS_ORIGINS=https://<site domain>`, and `ADMIN_EMAILS` from the context

Until the prod cutover, dev set `LONG_BOIL_DEV=1`: the dev clock, kept in the database and skippable by admins only. It is off now; the server keeps the offset it had built up in `dev_clock`, fixed, so players kept their game time. With `stripe=1` the task also gets `STRIPE_ALLOW_LIVE=1`. `LONG_BOIL_OPEN_TRADING` is never set. The ALB health check is `GET /api/health`; it must not query Postgres.

## Outputs

`LongBoil-dev-App`: `SiteUrl`, `ExpoPublicApiUrl`, `ExpoPublicCognitoDomain`, `ExpoPublicCognitoClientId`, `CognitoUserPoolId`, `SiteBucketName`, `DistributionId`, `EcrRepositoryUri`, `ClusterName`, `ServiceName`, `DatabaseEndpoint`, `DatabaseSecretArn`.

`LongBoil-dev-Foundation`: `EcrRepositoryUri`, and `GitHubDeployRoleArn` when `githubRepo` is given.

## One-time steps

In this order, once the accounts exist (GDD section 11, "Accounts and environments").

1. **Credentials.** Sign in to the non-production account through IAM Identity Center and check `aws sts get-caller-identity`.
2. **Bootstrap** both regions, the second for the certificate stack:
   `npx cdk bootstrap aws://<account>/us-west-2 aws://<account>/us-east-1`
3. **Google sign-in** (optional). Create an OAuth client in Google Cloud with the redirect URI `https://<cognitoDomainPrefix>.auth.us-west-2.amazoncognito.com/oauth2/idpresponse`, then store its secret:
   `aws secretsmanager create-secret --region us-west-2 --name long-boil/dev/google-oauth --secret-string '{"clientSecret":"..."}'`
   **Discord sign-in** (optional), the same way: in the Discord Developer Portal create an application, add the same `.../oauth2/idpresponse` redirect under OAuth2, then store its client secret as `long-boil/dev/discord-oauth`, field `clientSecret`. Discord publishes an OpenID Connect discovery document, so Cognito federates with it directly.
   **Stripe Checkout** (optional; sells Cog Crates). In a Stripe sandbox, create a restricted key (`rk_test_...`) whose only permissions are Checkout Sessions: Write and Customers: Read, and a webhook endpoint at `https://<domain>/api/stripe/webhook` for the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded` and `charge.dispute.created` (a full refund or a dispute revokes crates still locked; after delivery it takes back unopened crates, then unspent Cogs, never below zero, and the account's second one pauses its buying until an admin has looked: work order 050). Store both:
   `aws secretsmanager create-secret --region us-west-2 --name long-boil/dev/stripe --secret-string '{"apiKey":"rk_test_...","webhookSecret":"whsec_..."}'`
   then deploy with `-c stripe=1` (the repository variable `STRIPE=1`). Without the secret, a deploy with `stripe=1` cannot start the server. A live key is refused unless the server also has `STRIPE_ALLOW_LIVE=1` (set from `allowLiveStripe` in `lib/config.ts`).
   **Going live:** activate the Stripe account, then in live mode make the same restricted key (`rk_live_...`) and the same webhook with the same four events. Put both in the same secret (`aws secretsmanager put-secret-value --region us-west-2 --secret-id long-boil/dev/stripe --secret-string '{"apiKey":"rk_live_...","webhookSecret":"whsec_..."}'`), then restart the service (`aws ecs update-service --region us-west-2 --cluster long-boil-dev --service server --force-new-deployment`). The server log says `payments: Stripe Checkout, LIVE`. Customer ids saved in test mode are unknown to live mode; checkout then starts a new customer.
4. **Domain** (optional). The hosted zone must already exist in Route 53 in this account.
   With a domain, sign-in also gets its own address, `auth.<domain>`, on a us-east-1 certificate of its own, made alongside the `<cognitoDomainPrefix>.auth...amazoncognito.com` one so Google and Discord show the game's address instead of Amazon's. To switch to it: add `https://auth.<domain>/oauth2/idpresponse` as a redirect URI on the Google OAuth client and on the Discord application (keep the old one until the switch is live), then set the repository variable `USE_AUTH_DOMAIN=1` (or `-c useAuthDomain=1`) and deploy, which rebuilds the client against the new address and removes the prefix domain. Remove the old `amazoncognito.com` redirect from Google and Discord afterwards. (Dev switched on 27 October 2026.)
5. **Foundation and first image.**
   ```
   npx cdk deploy LongBoil-dev-Foundation -c githubRepo=<owner>/the-long-boil -c githubRepoIds=<owner id>/<repo id> -c alertEmail=<you>
   aws ecr get-login-password --region us-west-2 | docker login --username AWS --password-stdin <account>.dkr.ecr.us-west-2.amazonaws.com
   docker build --platform linux/arm64 -t <EcrRepositoryUri>:latest .   # from the repository root
   docker push <EcrRepositoryUri>:latest
   ```
   Confirm the budget's subscription email and the daily spend email's SNS subscription.
6. **Everything else**, with the same context: `npx cdk deploy --all -c githubRepo=... -c githubRepoIds=... -c alertEmail=...`
7. **Switch the workflow on.** In GitHub's repository variables set `AWS_DEPLOY_ROLE_ARN` to the `GitHubDeployRoleArn` output, and set any of `ALERT_EMAIL`, `DOMAIN_NAME`, `HOSTED_ZONE_ID`, `HOSTED_ZONE_NAME`, `GOOGLE_CLIENT_ID`, `DISCORD_CLIENT_ID`, `STRIPE`, `ADMIN_EMAILS`, `COGNITO_DOMAIN_PREFIX` that step 6 used. From then on each push to `main` deploys (`.github/workflows/deploy.yml`).
8. **CloudFront plan.** Dev stays on the free plan. Prod's flat-rate Pro plan (decision 2) is chosen in the console; CloudFormation does not set it.

## Not here yet

- **Decision 6's Discord shim.** Discord federates through OIDC today; past 50 monthly Discord players each costs $0.015, and the shim that signs them in as native Cognito users becomes the cheaper path.
- **Valkey, Scheduler/SQS jobs, Lambda, DynamoDB, AppConfig, SES, Bedrock, Step Functions.** Each arrives with the feature that needs it.
- **WAF, GuardDuty, CloudTrail, KMS keys, Cost Anomaly Detection.** Account-level security, set up with the accounts.
- **Separate accounts.** One environment per account is assumed; the GitHub OIDC provider is created per account.
