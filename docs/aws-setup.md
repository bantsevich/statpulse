# AWS setup (manual, in the console)

The backend runs on one EC2 instance as a Docker Compose stack: Caddy, API, worker, Postgres (TimescaleDB), Redis and a backup job. Around it sit a few AWS services, each set up by hand so you can see how they fit together:

```text
laptop ──docker buildx --push──► ECR (images)
                                   │ pull
GitHub repo ──git clone──► EC2 t4g.small ──► CloudWatch Logs (/statpulse/prod)
                             │  ▲
          instance IAM role  │  └── SSM Parameter Store (/statpulse/prod/*) → .env
                             └────► S3 (daily pg_dump)
Shell: SSM Session Manager (no SSH, no port 22)
```

Work through the sections in order. Placeholders: `<REGION>` (e.g. `eu-north-1`), `<ACCOUNT_ID>` (12 digits, top-right menu of the console), `<BACKUP_BUCKET>` (a globally unique bucket name, e.g. `statpulse-backups-<random>`).

## 1. Region

Choose one region close to you (top-right region picker) and create everything there. The only exception is IAM, which is global. Use the same region for every step.

A new account starts on the **Free plan**. It pins the account to one region (`eu-north-1` at the time of writing; other regions show "Region unavailable"), hides IAM Identity Center and the root user's Security credentials page (so root MFA cannot be set), and closes the account 6 months after sign-up unless you upgrade. Everything this guide needs (EC2 `t4g.small`, Elastic IP, ECR, S3, Parameter Store, Session Manager, IAM roles and policies, CloudWatch Logs) works on it. **Activate advanced features** lifts the limits, but it requires upgrading to the Paid plan first and cannot be undone.

## 2. AWS CLI on your laptop

You need the CLI to push images. Prefer IAM Identity Center, which gives short-lived credentials, over an access key:

1. **IAM Identity Center → Enable**.
2. Create a user for yourself.
3. Assign it to your account with the `AdministratorAccess` permission set.
4. On the laptop, run `aws configure sso --profile statpulse` and pick that account and role. Check with `aws sts get-caller-identity --profile statpulse`.

**On the Free plan** Identity Center is unavailable; use an IAM user for programmatic access instead:

1. **IAM → Users → Create user** `statpulse-cli`. Leave "Provide user access to the AWS Management Console" unchecked.
2. **Attach policies directly → `AdministratorAccess`** → Create user.
3. Open the user → **Security credentials → Create access key → Command Line Interface (CLI)**. The secret is shown once.
4. On the laptop, run `aws configure --profile statpulse` (region from section 1, output `json`) and check with `aws sts get-caller-identity --profile statpulse`.

The key is long-lived and has full rights: keep it only in `~/.aws`, and narrow or deactivate it once the first deploy is done.

## 3. ECR repositories

**ECR → Private registry → Repositories → Create repository**, four times: `statpulse-api`, `statpulse-worker`, `statpulse-migrate`, `statpulse-backup`. Keep the defaults (mutable tags, AES-256 encryption).

For each repository, add **Lifecycle policy → Create rule**: "Image count more than 10", any tag status, action Expire. Old images would otherwise pile up forever.

## 4. S3 bucket for backups

**S3 → Create bucket** named `<BACKUP_BUCKET>`:

- Bucket type: General purpose. Bucket namespace: **Global namespace** (the ARN in the instance policy assumes a plain bucket name). Adding the account id to the name, e.g. `statpulse-backups-<ACCOUNT_ID>`, keeps it unique.
- Block all public access: on (the default). Versioning: off. Encryption: SSE-S3 (the default).
- **Management → Create lifecycle rule** `expire-daily-backups`: prefix `daily/`, action "Expire current versions of objects" after 30 days.

## 5. CloudWatch log group

**CloudWatch → Log groups → Create log group** `/statpulse/prod`, retention 14 days. Docker's `awslogs` driver writes into it. The instance may create streams but not groups, so the group must exist first.

## 6. IAM role for the instance

1. **IAM → Policies → Create policy → JSON**. Paste `infra/iam/instance-policy.json` with `<REGION>`, `<ACCOUNT_ID>` and `<BACKUP_BUCKET>` replaced. Name it `statpulse-instance`.
2. **IAM → Roles → Create role → AWS service → EC2**. Attach `statpulse-instance` and the AWS managed `AmazonSSMManagedInstanceCore` (needed for Session Manager). Name the role `statpulse-instance`.
3. Check the **Trust relationships** tab: it should match `infra/iam/instance-trust.json`.
4. Check the **Permissions** tab lists both policies. Searching for the second policy can clear the checkbox on the first; if one is missing, **Add permissions → Attach policies**.

Why a role: the instance gets short-lived credentials from the metadata service, so no access keys ever live on the box. The policy allows only pulling the four images, writing under `daily/` in the bucket, reading `/statpulse/prod/*`, and writing to one log group. SecureString parameters use the AWS managed key `aws/ssm`, which SSM is allowed to use on the role's behalf, so the role needs no `kms:` permissions.

## 7. Parameters (secrets and settings)

**Systems Manager → Parameter Store → Create parameter**, tier Standard. `deploy.sh` turns every parameter under `/statpulse/prod/` into a line of `.env`. Values may contain only letters, digits and `. _ : / @ , + = -` (`deploy.sh` loads `.env` as shell and refuses anything else), so write `CORS_ORIGIN` lists without spaces. Generate secrets on the laptop with `openssl rand -hex 32`.

| Name                                       | Type         | Value                                                                                   |
| ------------------------------------------ | ------------ | --------------------------------------------------------------------------------------- |
| `/statpulse/prod/POSTGRES_PASSWORD`        | SecureString | `openssl rand -hex 32`                                                                  |
| `/statpulse/prod/JWT_SECRET`               | SecureString | `openssl rand -hex 32`                                                                  |
| `/statpulse/prod/PROXY_SECRET`             | SecureString | `openssl rand -hex 32` (the Netlify proxy gets the same value in step 4 of the roadmap) |
| `/statpulse/prod/ADMIN_TELEGRAM_BOT_TOKEN` | SecureString | optional: bot token; skip it to only log access requests                                |
| `/statpulse/prod/ADMIN_TELEGRAM_CHAT_ID`   | SecureString | optional: chat id                                                                       |
| `/statpulse/prod/AWS_REGION`               | String       | `<REGION>`                                                                              |
| `/statpulse/prod/API_DOMAIN`               | String       | see section 10                                                                          |
| `/statpulse/prod/CORS_ORIGIN`              | String       | the Netlify site URL, e.g. `https://stat-pulse.netlify.app`                             |
| `/statpulse/prod/BACKUP_S3_URI`            | String       | `s3://<BACKUP_BUCKET>/daily`                                                            |
| `/statpulse/prod/API_IMAGE`                | String       | `<ACCOUNT_ID>.dkr.ecr.<REGION>.amazonaws.com/statpulse-api:latest`                      |
| `/statpulse/prod/WORKER_IMAGE`             | String       | same registry, `statpulse-worker:latest`                                                |
| `/statpulse/prod/MIGRATE_IMAGE`            | String       | same registry, `statpulse-migrate:latest`                                               |
| `/statpulse/prod/BACKUP_IMAGE`             | String       | same registry, `statpulse-backup:latest`                                                |

Step 3 (CI/CD) replaces `:latest` with the commit hash.

## 8. Security group

**EC2 → Security groups → Create** `statpulse-web`:

- Inbound: HTTP 80 and HTTPS 443 from `0.0.0.0/0` (and `::/0` if you enable IPv6).
- Outbound: all.
- No port 22: Session Manager reaches the instance through an outbound connection to SSM.

## 9. EC2 instance

**EC2 → Launch instance**:

- Name `statpulse`, AMI **Amazon Linux 2023**. Switch **Architecture** under the AMI to **64-bit (Arm)**; the type list shows only x86 types until you do. Type `t4g.small`.
- Key pair: **Proceed without a key pair** (Session Manager replaces SSH).
- Leave **Default AWS service access** unchecked: the instance uses the `statpulse-instance` role instead.
- Network: default VPC, public subnet, auto-assign public IP on. **Select existing security group** → `statpulse-web` (the default "Create security group" opens SSH to the world).
- Storage: change the default 8 to 20 GiB gp3.
- **Advanced details → IAM instance profile**: `statpulse-instance`.

Within a minute or two the instance should show as **Online** in **Systems Manager → Fleet Manager**; if it does not, the role is missing `AmazonSSMManagedInstanceCore`.

Then **Elastic IPs → Allocate → Associate** it with the instance, so the address survives stop/start. An Elastic IP that is not attached to a running instance is billed, so release it in teardown.

## 10. DNS

- **Own domain:** create an `A` record `api.<domain>` pointing at the Elastic IP (Route 53 or your registrar). `API_DOMAIN` = `api.<domain>`.
- **No domain:** use sslip.io, which resolves any name containing an IP back to that IP. For Elastic IP `3.120.45.67`, `API_DOMAIN` = `3-120-45-67.sslip.io`. Let's Encrypt issues certificates for it.

Caddy requests the certificate on first start. Ports 80 and 443 must be open and DNS must already point at the instance.

## 11. Bootstrap the instance

**EC2 → the instance → Connect → Session Manager → Connect**, then:

```bash
sudo -i
dnf install -y docker git jq
systemctl enable --now docker

# Docker Compose v2 plugin (not packaged for Amazon Linux 2023)
mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL https://github.com/docker/compose/releases/latest/download/docker-compose-linux-aarch64 \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
docker compose version

# 2 GB swap: 2 GB RAM is tight for Postgres + two Node processes
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab

# Region for the AWS CLI and deploy.sh
echo 'AWS_REGION=<REGION>' >> /etc/environment
export AWS_REGION=<REGION>

git clone https://github.com/bantsevich/statpulse.git /opt/statpulse
aws ssm get-parameters-by-path --path /statpulse/prod --query 'Parameters[].Name'   # role works?
```

## 12. Push images from the laptop

From the repo root (on Apple Silicon, arm64 builds run natively):

```bash
REG=<ACCOUNT_ID>.dkr.ecr.<REGION>.amazonaws.com
aws ecr get-login-password --region <REGION> | docker login --username AWS --password-stdin "$REG"
for t in api worker migrate backup; do
  docker buildx build --platform linux/arm64 --target "${t}" -t "$REG/statpulse-${t}:latest" --push .
done
```

## 13. Deploy

On the instance, as root:

```bash
cd /opt/statpulse && git fetch --quiet origin && git checkout --quiet --detach origin/main && bash infra/deploy.sh
```

Expected last line: `deploy: https://<API_DOMAIN>/ready is 200`. Migrations run first; if they fail, api and worker do not start and `deploy.sh` exits non-zero. Data lives in named Docker volumes and survives every deploy.

## 14. Admin and demo

```bash
cd /opt/statpulse
dc() { docker compose -p statpulse -f docker-compose.prod.yml -f docker-compose.aws.yml "$@"; }
dc run --rm api node dist/scripts/seed-demo.js
# register yourself through the API first (POST /auth/register), then:
dc run --rm api node dist/scripts/make-admin.js <your-email>
```

From the laptop: `curl -s -X POST https://<API_DOMAIN>/auth/demo` returns a token.

## 15. Backups and a restore drill

Run one backup now instead of waiting a day:

```bash
dc run --rm backup --once        # prints: backup: uploaded s3://.../statpulse-<time>.dump (N bytes)
```

Restore it into a scratch database to prove the dump is usable. TimescaleDB needs its pre/post-restore calls around `pg_restore`:

```bash
# the key from the "uploaded" line above: the instance role may read and write
# under daily/ but not list the bucket, so `aws s3 ls` fails here by design
KEY=s3://<BACKUP_BUCKET>/daily/statpulse-<time>.dump
aws s3 cp "$KEY" /tmp/check.dump
dc exec -T postgres createdb -U statpulse restore_check
dc exec -T postgres psql -U statpulse -d restore_check -c 'CREATE EXTENSION timescaledb; SELECT timescaledb_pre_restore();'
dc exec -T postgres pg_restore -U statpulse -d restore_check --no-owner < /tmp/check.dump
dc exec -T postgres psql -U statpulse -d restore_check -c 'SELECT timescaledb_post_restore(); SELECT count(*) FROM "User";'
dc exec -T postgres dropdb -U statpulse --force restore_check && rm /tmp/check.dump
```

A real restore uses the same commands against a fresh `statpulse` database, with api and worker stopped (`dc stop api worker`).

## 16. Logs

**CloudWatch → Log groups → /statpulse/prod** has one stream per container (`statpulse-api-1`, ...). On the instance, `docker logs` still works for recent output (Docker keeps a local copy next to the `awslogs` driver); CloudWatch keeps 14 days and survives container restarts.

## 17. Automatic deploys from GitHub

After this section, every push to `main` that passes CI builds the images, pushes them to ECR tagged with the commit SHA (and `latest`), and runs `IMAGE_TAG=<sha> bash infra/deploy.sh` for that commit on the instance. GitHub gets short-lived AWS credentials through OpenID Connect; no AWS keys are stored in GitHub.

1. **IAM → Identity providers → Add provider**: OpenID Connect, provider URL `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.
   On the Free plan this console page shows "Feature unavailable", but the API accepts the same request; from the laptop (older AWS CLI versions also require `--thumbprint-list`; AWS no longer checks it for GitHub):

   ```bash
   aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com \
     --client-id-list sts.amazonaws.com --thumbprint-list 6938fd4d98bab03faadb97b34396831e3780aea1
   ```

2. **IAM → Policies → Create policy → JSON**: paste `infra/iam/github-deploy-policy.json` with `<REGION>`, `<ACCOUNT_ID>` and `<INSTANCE_ID>` (the `i-...` id of the instance) replaced. Name it `statpulse-github-deploy`.
3. **IAM → Roles → Create role → Web identity** (on the Free plan only **Custom trust policy** is offered: paste `infra/iam/github-deploy-trust.json` with `<ACCOUNT_ID>` filled in there and skip step 4): identity provider `token.actions.githubusercontent.com`, audience `sts.amazonaws.com`, GitHub organization `bantsevich`, repository `statpulse`, branch `main`. Attach `statpulse-github-deploy`, name the role `statpulse-github-deploy`.
4. On the role, **Trust relationships → Edit trust policy**: replace it with `infra/iam/github-deploy-trust.json` (with `<ACCOUNT_ID>` filled in). The console wizard may write the branch condition as `StringLike`; the file pins `sub` with an exact `StringEquals`, so forks, pull requests and tags cannot assume the role.
   The file uses GitHub's immutable subject, `repo:<owner>@<owner-id>/<repo>@<repo-id>:ref:refs/heads/main`, which stays tied to this account and repository even if a name is reused. Check the prefix your repository sends with `gh api repos/<owner>/<repo>/actions/oidc/customization/sub` (`sub_claim_prefix`); a mismatch fails the job with "Not authorized to perform sts:AssumeRoleWithWebIdentity".
5. **GitHub → repository Settings → Secrets and variables → Actions → Variables → New repository variable**, four times. They are identifiers, not secrets:

   | Variable              | Value                                                    |
   | --------------------- | -------------------------------------------------------- |
   | `AWS_REGION`          | `<REGION>`                                               |
   | `AWS_DEPLOY_ROLE_ARN` | `arn:aws:iam::<ACCOUNT_ID>:role/statpulse-github-deploy` |
   | `AWS_INSTANCE_ID`     | `<INSTANCE_ID>`                                          |
   | `AWS_ECR_REGISTRY`    | `<ACCOUNT_ID>.dkr.ecr.<REGION>.amazonaws.com`            |

A deploy's output shows in the `deploy` job of the Actions run, and in **Systems Manager → Run Command → Command history** (the comment is `deploy <sha>`). The job fails when the instance does not reach `/ready` = 200.

**Rollback:** **Systems Manager → Run Command → Run command → AWS-RunShellScript**, target the instance, commands:

```bash
export AWS_REGION=<REGION>
cd /opt/statpulse && git fetch --quiet origin && git checkout --quiet --detach <older-sha>
IMAGE_TAG=<older-sha> bash infra/deploy.sh
```

ECR keeps the last 10 images per repository, so the older SHA must be among them. Migrations only move forward: rolling back past a migration leaves the newer schema in place.

Once automatic deploys work, the laptop no longer needs to push images: deactivate the `statpulse-cli` access key (**IAM → Users → statpulse-cli → Security credentials**) or narrow its rights.

## Teardown checklist

Delete in this order, so nothing keeps running or billing:

- [ ] EC2 instance `statpulse`: terminate (its 20 GiB root volume is deleted with it).
- [ ] Elastic IP: release.
- [ ] Security group `statpulse-web`.
- [ ] IAM role `statpulse-instance` and policy `statpulse-instance`.
- [ ] ECR repositories `statpulse-api`, `statpulse-worker`, `statpulse-migrate`, `statpulse-backup` (deleting removes their images).
- [ ] S3 bucket `<BACKUP_BUCKET>`: empty, then delete.
- [ ] Parameter Store: every parameter under `/statpulse/prod/`.
- [ ] CloudWatch log group `/statpulse/prod`.
- [ ] DNS record `api.<domain>`, if you created one.
- [ ] IAM Identity Center user, if it was created only for this, or the IAM user `statpulse-cli` and its access key.
- [ ] IAM role and policy `statpulse-github-deploy`, and the identity provider `token.actions.githubusercontent.com`.
- [ ] GitHub repository variables `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `AWS_INSTANCE_ID`, `AWS_ECR_REGISTRY`.
