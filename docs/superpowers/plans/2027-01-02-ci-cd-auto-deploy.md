# CI/CD Auto-Deploy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every push to `main` that passes CI builds arm64 images, pushes them to ECR tagged with the commit, and deploys that commit to the EC2 instance through SSM Run Command, failing the job if `/ready` is not 200.

**Architecture:** A `deploy` job in `.github/workflows/ci.yml` runs after `integrity-check` and `smoke`, only on push to `main`. It gets short-lived AWS credentials through GitHub OIDC (IAM role trusted only for this repo's `main`), builds the four images natively on a GitHub arm64 runner and pushes `:<sha>` and `:latest`. It then sends an SSM Run Command to the instance: check out that commit in `/opt/statpulse` and run `IMAGE_TAG=<sha> bash infra/deploy.sh`. `deploy.sh` pins every `*_IMAGE` to `IMAGE_TAG` when set, so the compose file and the images always come from the same commit.

**Tech Stack:** GitHub Actions (`ubuntu-24.04-arm`, `aws-actions/configure-aws-credentials@v4`, `docker/setup-buildx-action@v3`), AWS IAM OIDC, SSM Run Command (`AWS-RunShellScript`), Bash.

**Spec:** `docs/superpowers/specs/2026-12-30-production-readiness-technical-design.md`, section 2 "CI/CD" and "Order of work" step 3.

## Global Constraints

- No long-lived AWS keys in GitHub. The deploy role trusts `token.actions.githubusercontent.com` with `aud = sts.amazonaws.com` and `sub = repo:bantsevich/statpulse:ref:refs/heads/main` exactly (no wildcard).
- Deploy runs only on `push` to `main`, after `integrity-check` and `smoke` pass. Pull requests never get AWS credentials.
- Images are `linux/arm64`, tagged with the full commit SHA (and `:latest`, so a manual `deploy.sh` without `IMAGE_TAG` still gets the newest images).
- The job fails when the instance does not reach `/ready` = 200: `deploy.sh` already exits non-zero, and the job fails when the Run Command status is not `Success`.
- Deploys never overlap: `concurrency: deploy-production`, `cancel-in-progress: false`.
- AWS resources are created by hand in the console and written into `docs/aws-setup.md`, with teardown entries. IAM policies live as JSON in `infra/iam/`.
- Instance id, role ARN and region are GitHub repository **variables** (not secrets): they are identifiers, not credentials.
- Commits carry the author only: no `Co-Authored-By`, no "Generated with Claude". Small commits, short messages.

### Calls made in this plan (for review)

- **The spec's "move CI to Node 22" and "remove tracked `dist/`" are already done**: CI reads `.nvmrc` (24.16.0) since step 2, no `dist/` is tracked and `.gitignore` has `dist/`. Nothing to do.
- **Deploy job lives in `ci.yml`, not a separate workflow**, so `needs:` can gate it on the test jobs of the same run.
- **Native arm64 build on `ubuntu-24.04-arm`** (free for public repos) instead of QEMU emulation on x86: minutes instead of tens of minutes.
- **`IMAGE_TAG` overrides the tag of the `*_IMAGE` parameters** instead of CI rewriting the parameters in Parameter Store. The parameters stay the single list of repositories; the role needs no `ssm:PutParameter`; rollback is "run the command again with an older SHA".
- **The instance checks out the deployed commit** (`git checkout --detach <sha>`), closing the deferred minor "compose file and images can come from different commits".
- **No `workflow_dispatch` rollback button.** Rollback is documented as one Run Command from the console with an older SHA. Add a button later if it is used.

## Review Focus

1. A forked repo, a PR branch, or a tag must not be able to assume the deploy role: trust `sub` pinned to `ref:refs/heads/main` of this repo, `aud` pinned.
2. The deploy role must not reach anything beyond the four ECR repos and Run Command on the one instance with `AWS-RunShellScript` (no `ssm:SendCommand` on `*` documents).
3. A failed deploy on the instance (migration error, `/ready` timeout) must fail the GitHub job and print the instance output, not report green.
4. Run Command takes longer than 100 s (image pull + migrations): the job must wait long enough instead of using the 100 s `aws ssm wait` waiter.
5. `IMAGE_TAG` unset (manual deploy from the guide) must keep today's behaviour: the `:latest` tags from Parameter Store.

---

### Task 1: `deploy.sh` pins images to `IMAGE_TAG`

**Files:**

- Modify: `infra/deploy.sh`
- Create: `infra/deploy.test.sh`
- Modify: `.github/workflows/ci.yml` (smoke job runs the new test)

**Interfaces:**

- Produces: `IMAGE_TAG=<tag> bash infra/deploy.sh` runs compose with `API_IMAGE`, `WORKER_IMAGE`, `MIGRATE_IMAGE`, `BACKUP_IMAGE` re-tagged to `<tag>` (everything before the last `:` of each value kept). Without `IMAGE_TAG`, values unchanged.

- [ ] **Step 1: Write `infra/deploy.test.sh`**, in the style of `render-env.test.sh`: a temp dir with stub `aws` (for `ssm get-parameters-by-path` prints the tab-separated `Name Value` lines for `API_DOMAIN`, the four `*_IMAGE` = `123.dkr.ecr.eu-north-1.amazonaws.com/statpulse-<x>:latest`, `POSTGRES_PASSWORD`; for `ecr get-login-password` prints `pw`), stub `docker` (appends `$API_IMAGE $WORKER_IMAGE $MIGRATE_IMAGE $BACKUP_IMAGE` to a log, exits 0), stub `curl` (prints `200`). Run a copy of the repo's `infra/` (deploy.sh, render-env.sh, rollout.sh) in the temp dir so `.env` lands there, with `AWS_REGION=eu-north-1`. Cases:
  - `IMAGE_TAG=abc123`: every logged docker call shows the four images ending in `:abc123`, registry and repo kept.
  - `IMAGE_TAG` unset: every logged call shows `:latest`.
    Ends with `echo "deploy: 2 passed"`.
- [ ] **Step 2: Run** `bash infra/deploy.test.sh`. Expected: FAIL on the `abc123` case (images still `:latest`).
- [ ] **Step 3: In `deploy.sh`, after `source .env`**, when `IMAGE_TAG` is set, reassign each of the four variables to `${VAR%:*}:$IMAGE_TAG` and export them. Reject an `IMAGE_TAG` that is not `^[A-Za-z0-9._-]+$` with `deploy: invalid IMAGE_TAG` and exit 1 (it comes from outside the script).
- [ ] **Step 4: Run** `bash infra/deploy.test.sh`. Expected: `deploy: 2 passed`. Also `bash infra/smoke-test.sh` → `SMOKE OK` (it does not use deploy.sh, but confirms nothing shared broke).
- [ ] **Step 5: Add** a `Deploy script test` step running `bash infra/deploy.test.sh` to the `smoke` job, after `Env rendering test`.
- [ ] **Step 6: Commit** `feat(infra): pin deploy images to IMAGE_TAG` (script + test), then `ci: run deploy script test` (workflow).

### Task 2: IAM role for GitHub deploys

**Files:**

- Create: `infra/iam/github-deploy-trust.json`
- Create: `infra/iam/github-deploy-policy.json`
- Modify: `infra/config.test.sh`

**Interfaces:**

- Produces: role `statpulse-github-deploy` (created in Task 5), placeholders `<REGION>`, `<ACCOUNT_ID>`, `<INSTANCE_ID>`.

- [ ] **Step 1: Add three checks to `config.test.sh`** (and bump the final count to `config: 5 passed`):
  - trust: the only principal is `Federated: arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com`, action `sts:AssumeRoleWithWebIdentity`, `StringEquals` on `token.actions.githubusercontent.com:aud` = `sts.amazonaws.com` and `token.actions.githubusercontent.com:sub` = `repo:bantsevich/statpulse:ref:refs/heads/main`; no `StringLike` anywhere.
  - policy: every `ssm:SendCommand` resource is either `arn:aws:ssm:<REGION>::document/AWS-RunShellScript` or `arn:aws:ec2:<REGION>:<ACCOUNT_ID>:instance/<INSTANCE_ID>`.
  - policy: no statement has `"Resource": "*"` except the one whose only action is `ecr:GetAuthorizationToken`, and `ssm:GetCommandInvocation` (which does not support resource scoping).
- [ ] **Step 2: Run** `bash infra/config.test.sh`. Expected: FAIL (files missing).
- [ ] **Step 3: Write the two JSON files.** Policy statements: `EcrLogin` (`ecr:GetAuthorizationToken` on `*`); `EcrPush` on the four repo ARNs (`ecr:BatchCheckLayerAvailability`, `ecr:InitiateLayerUpload`, `ecr:UploadLayerPart`, `ecr:CompleteLayerUpload`, `ecr:PutImage`, `ecr:BatchGetImage`, `ecr:GetDownloadUrlForLayer`); `RunDeployOnInstance` (`ssm:SendCommand` on the document and instance ARNs); `ReadCommandResult` (`ssm:GetCommandInvocation` on `*`).
- [ ] **Step 4: Run** `bash infra/config.test.sh`. Expected: `config: 5 passed`. `jq . infra/iam/github-deploy-*.json` parses.
- [ ] **Step 5: Commit** `feat(iam): github oidc deploy role`.

### Task 3: Deploy job

**Files:**

- Modify: `.github/workflows/ci.yml`

**Interfaces:**

- Consumes: Task 1 (`IMAGE_TAG`), Task 2 (role), repo variables `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `AWS_INSTANCE_ID`, `AWS_ECR_REGISTRY` (`<ACCOUNT_ID>.dkr.ecr.<REGION>.amazonaws.com`).

- [ ] **Step 1: Add job `deploy`**: `needs: [integrity-check, smoke]`, `if: github.event_name == 'push' && github.ref == 'refs/heads/main'`, `runs-on: ubuntu-24.04-arm`, `permissions: { id-token: write, contents: read }`, `concurrency: { group: deploy-production, cancel-in-progress: false }`, `timeout-minutes: 30`. Steps:
  1. checkout; `aws-actions/configure-aws-credentials@v4` with `role-to-assume: ${{ vars.AWS_DEPLOY_ROLE_ARN }}`, `aws-region: ${{ vars.AWS_REGION }}`; `aws-actions/amazon-ecr-login@v2`; `docker/setup-buildx-action@v3`.
  2. For `t` in api worker migrate backup: `docker buildx build --platform linux/arm64 --target $t -t $REG/statpulse-$t:$SHA -t $REG/statpulse-$t:latest --push .`
  3. `aws ssm send-command --instance-ids $INSTANCE --document-name AWS-RunShellScript --comment "deploy $SHA" --parameters commands=[...]` with commands: `set -euo pipefail`, `export AWS_REGION=<region>`, `cd /opt/statpulse`, `git fetch --quiet origin`, `git checkout --quiet --detach $SHA`, `IMAGE_TAG=$SHA bash infra/deploy.sh`; `--timeout-seconds 900` for execution. Capture `CommandId`.
  4. Poll `aws ssm get-command-invocation` every 10 s up to 15 min until status is not `Pending`/`InProgress`/`Delayed`; print `StandardOutputContent` and `StandardErrorContent`; exit 1 unless status is `Success`.
- [ ] **Step 2: Validate** the workflow: `npx --yes @action-validator/cli .github/workflows/ci.yml` (or `actionlint` if installed). Expected: no errors. `npm run format:check` passes.
- [ ] **Step 3: Commit** `ci: deploy to ec2 on push to main`.

### Task 4: Guide

**Files:**

- Modify: `docs/aws-setup.md`
- Modify: `README.md` (Deployment section: one line that `main` deploys automatically)

- [ ] **Step 1: Add section 17 "Automatic deploys from GitHub"**:
  - **IAM → Identity providers → Add provider**: OpenID Connect, URL `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.
  - **IAM → Policies → Create** `statpulse-github-deploy` from `infra/iam/github-deploy-policy.json`; **Roles → Create role → Web identity** (that provider, audience, GitHub org `bantsevich`, repo `statpulse`, branch `main`), attach the policy, name `statpulse-github-deploy`; then replace the trust policy with `infra/iam/github-deploy-trust.json` (filled in) so `sub` is an exact `StringEquals`.
  - **GitHub → Settings → Secrets and variables → Actions → Variables**: `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `AWS_INSTANCE_ID`, `AWS_ECR_REGISTRY`.
  - How a deploy flows, where to see its output (Actions log; **Systems Manager → Run Command → Command history**).
  - Rollback: **Run Command → AWS-RunShellScript** on the instance with the same commands and an older SHA.
  - Once this works, deactivate the `statpulse-cli` access key or narrow its rights.
- [ ] **Step 2: Teardown checklist**: add the role and policy `statpulse-github-deploy`, the OIDC provider, the four GitHub variables.
- [ ] **Step 3: Run** `npm run format:check`. Expected: pass.
- [ ] **Step 4: Commit** `docs: automatic deploys from github in aws guide`.

### Task 5: First automatic deploy (author clicks, agent guides)

- [ ] **Step 1:** Author creates the OIDC provider, policy, role and the four repo variables by section 17. Agent checks from the CLI: `aws iam get-role --role-name statpulse-github-deploy` trust matches the JSON; attached policy matches; `gh variable list` shows the four names.
- [ ] **Step 2:** Push the branch, open the PR. Expected: `integrity-check` and `smoke` pass; `deploy` is skipped on the PR.
- [ ] **Step 3:** After the author merges: the `deploy` job on `main` goes green; ECR has images tagged with the merge SHA; on the instance `git -C /opt/statpulse rev-parse HEAD` equals that SHA; `https://<API_DOMAIN>/ready` is 200.
- [ ] **Step 4:** Fix anything the real run exposes in the guide, on a new branch.
