#!/usr/bin/env bash
#
# One-command deploy of RukPay, all in ap-south-1 (Mumbai): the DynamoDB table,
# the Go Lambda function on ARM64, its public Function URL and the least IAM it
# needs (infra/template.yaml), plus the React front end on AWS Amplify Hosting.
# RukPay simulates payment decisions and makes, holds or cancels no real payment.
#
#   infra/deploy.sh                 build, deploy, publish the front end, smoke-test
#   infra/deploy.sh destroy         delete the stack (and the table) and the Amplify app
#   infra/deploy.sh -y              do not ask before changing anything
#
# It needs: the AWS CLI with credentials, Go, Node.js with npm, zip, curl and openssl.
#
# The front end is published to Amplify as a manual deployment (a zip of
# frontend/dist), so no GitHub connection is needed. The script creates the app
# first, so it knows the front end's address before it sets the backend's CORS.
#
# Settings, all optional, read from the environment. The region is fixed at
# ap-south-1: the script stops if AWS_REGION or AWS_DEFAULT_REGION names another.
#   STACK_NAME       CloudFormation stack name       (default rukpay)
#   AMPLIFY_APP      name of the Amplify app         (default rukpay)
#   AMPLIFY_BRANCH   branch of the Amplify app       (default main)
#   ALLOWED_ORIGIN   the front end's origin, no trailing slash
#                                                    (default: the Amplify address)
#   DEMO_MODE        "true" keeps the fast-forward route (default true)
#   TABLE_NAME       DynamoDB table name             (default RukPayVaults)
#   DEPLOY_BUCKET    S3 bucket for the packaged code (default rukpay-deploy-<account>-<region>)
#   HMAC_PARAM       SSM parameter that keeps the token key (default /rukpay/hmac-secret-key)
#   SKIP_SMOKE=1     skip the test calls at the end
#   SKIP_FRONTEND=1  deploy the backend only
#
# The token key is made once and kept in SSM Parameter Store, so a redeploy does
# not change it and open guardian tokens keep working. It is also set as an
# environment variable of the function, where anyone who may read the function's
# configuration can see it. That is fine for a demo. Use Secrets Manager for more.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INFRA="$ROOT/infra"
BUILD="$INFRA/build"

REGION="ap-south-1"
for given in "${AWS_REGION:-}" "${AWS_DEFAULT_REGION:-}"; do
  if [ -n "$given" ] && [ "$given" != "$REGION" ]; then
    printf 'error: this project deploys only to %s, but the region is set to %s.\n' "$REGION" "$given" >&2
    exit 1
  fi
done
STACK_NAME="${STACK_NAME:-rukpay}"
AMPLIFY_APP="${AMPLIFY_APP:-rukpay}"
AMPLIFY_BRANCH="${AMPLIFY_BRANCH:-main}"
ALLOWED_ORIGIN="${ALLOWED_ORIGIN:-}"
DEMO_MODE="${DEMO_MODE:-true}"
TABLE_NAME="${TABLE_NAME:-RukPayVaults}"
HMAC_PARAM="${HMAC_PARAM:-/rukpay/hmac-secret-key}"
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"
export AWS_PAGER=""

ASSUME_YES=0
COMMAND="deploy"

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '2,/^set -euo/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    deploy | destroy) COMMAND="$arg" ;;
    -y | --yes) ASSUME_YES=1 ;;
    -h | --help | help) usage; exit 0 ;;
    *) die "unknown argument '$arg'. Try --help." ;;
  esac
done

need() {
  command -v "$1" >/dev/null 2>&1 || die "'$1' is not installed or not on PATH."
}

case "$DEMO_MODE" in true | false) ;; *) die "DEMO_MODE must be true or false, not '$DEMO_MODE'." ;; esac
case "$ALLOWED_ORIGIN" in */) die "ALLOWED_ORIGIN must have no trailing slash: '$ALLOWED_ORIGIN'." ;; esac

confirm() {
  [ "$ASSUME_YES" = 1 ] && return 0
  local answer
  read -r -p "Continue? [y/N] " answer || answer=""
  case "$answer" in y | Y | yes | YES) return 0 ;; *) die "stopped, nothing was changed." ;; esac
}

need aws
ACCOUNT="$(aws sts get-caller-identity --query Account --output text 2>/dev/null)" ||
  die "the AWS CLI has no working credentials. Run 'aws configure' or set AWS_PROFILE."
BUCKET="${DEPLOY_BUCKET:-rukpay-deploy-$ACCOUNT-$REGION}"

# ---------------------------------------------------------------------------
destroy() {
  step "Delete the stack"
  say "Account $ACCOUNT, region $REGION, stack $STACK_NAME."
  say "This deletes the DynamoDB table $TABLE_NAME and every vault, payment event and saved recipient in it,"
  say "and the Amplify app $AMPLIFY_APP with the published front end."
  confirm
  aws cloudformation delete-stack --stack-name "$STACK_NAME"
  aws cloudformation wait stack-delete-complete --stack-name "$STACK_NAME"
  local app_id
  app_id="$(find_amplify_app)"
  if [ -n "$app_id" ]; then
    aws amplify delete-app --app-id "$app_id" >/dev/null
  fi
  say "Deleted."
  say "Left in place, delete them yourself if you want them gone:"
  say "  aws ssm delete-parameter --name $HMAC_PARAM"
  say "  aws s3 rb s3://$BUCKET --force"
}

# ---------------------------------------------------------------------------
build() {
  step "Build the Lambda binary (linux/arm64)"
  need go
  need zip
  mkdir -p "$BUILD"
  rm -f "$BUILD/bootstrap" "$BUILD/function.zip" "$BUILD/packaged.yaml"
  (cd "$ROOT/backend" &&
    CGO_ENABLED=0 GOOS=linux GOARCH=arm64 \
      go build -trimpath -ldflags "-s -w" -tags lambda.norpc -o "$BUILD/bootstrap" ./cmd/lambda)
  chmod 755 "$BUILD/bootstrap"
  (cd "$BUILD" && zip -q -X function.zip bootstrap)
  say "Built $(du -h "$BUILD/function.zip" | cut -f1) $BUILD/function.zip"
}

ensure_bucket() {
  step "S3 bucket for the packaged code: $BUCKET"
  if aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
    say "Already there."
    return
  fi
  if [ "$REGION" = "us-east-1" ]; then
    aws s3api create-bucket --bucket "$BUCKET" >/dev/null
  else
    aws s3api create-bucket --bucket "$BUCKET" \
      --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null
  fi
  aws s3api put-public-access-block --bucket "$BUCKET" \
    --public-access-block-configuration \
    "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"
  say "Created, with all public access blocked."
}

# Prints the token key. It is made once and reused on every later deploy.
token_key() {
  local key
  if key="$(aws ssm get-parameter --name "$HMAC_PARAM" --with-decryption \
    --query Parameter.Value --output text 2>/dev/null)" && [ -n "$key" ]; then
    printf '%s' "$key"
    return
  fi
  need openssl
  key="$(openssl rand -hex 32)"
  aws ssm put-parameter --name "$HMAC_PARAM" --type SecureString --value "$key" \
    --description "RukPay guardian token signing key" >/dev/null
  printf '%s' "$key"
}

# Prints the id of the Amplify app named $AMPLIFY_APP, or nothing.
find_amplify_app() {
  local id
  id="$(aws amplify list-apps --query "apps[?name=='$AMPLIFY_APP'].appId | [0]" --output text 2>/dev/null || true)"
  if [ "$id" = "None" ]; then id=""; fi
  printf '%s' "$id"
}

# Makes the Amplify app and its branch if they are missing. Sets AMPLIFY_APP_ID
# and AMPLIFY_ORIGIN, the address the front end will have.
ensure_amplify() {
  step "Amplify app: $AMPLIFY_APP"
  AMPLIFY_APP_ID="$(find_amplify_app)"
  if [ -n "$AMPLIFY_APP_ID" ]; then
    say "Already there ($AMPLIFY_APP_ID)."
  else
    AMPLIFY_APP_ID="$(aws amplify create-app --name "$AMPLIFY_APP" --platform WEB \
      --query app.appId --output text)"
    say "Created $AMPLIFY_APP_ID."
  fi
  [ -n "$AMPLIFY_APP_ID" ] && [ "$AMPLIFY_APP_ID" != "None" ] || die "Amplify returned no app id."
  if ! aws amplify get-branch --app-id "$AMPLIFY_APP_ID" --branch-name "$AMPLIFY_BRANCH" >/dev/null 2>&1; then
    aws amplify create-branch --app-id "$AMPLIFY_APP_ID" --branch-name "$AMPLIFY_BRANCH" \
      --stage PRODUCTION >/dev/null
    say "Created branch $AMPLIFY_BRANCH."
  fi
  local domain
  domain="$(aws amplify get-app --app-id "$AMPLIFY_APP_ID" --query app.defaultDomain --output text)"
  [ -n "$domain" ] && [ "$domain" != "None" ] || die "Amplify returned no default domain."
  AMPLIFY_ORIGIN="https://$AMPLIFY_BRANCH.$domain"
  say "Front end address: $AMPLIFY_ORIGIN"
}

# Builds frontend/dist against the backend URL and publishes it as a manual
# Amplify deployment.
publish_frontend() {
  local url="$1" job upload status tries
  step "Build the front end"
  need node
  need npm
  (cd "$ROOT/frontend" &&
    { [ -d node_modules ] || npm ci; } &&
    VITE_API_BASE_URL="$url" npm run build)
  rm -f "$BUILD/frontend.zip"
  (cd "$ROOT/frontend/dist" && zip -q -r -X "$BUILD/frontend.zip" .)

  step "Publish to Amplify"
  read -r job upload < <(aws amplify create-deployment --app-id "$AMPLIFY_APP_ID" \
    --branch-name "$AMPLIFY_BRANCH" --query '[jobId, zipUploadUrl]' --output text)
  [ -n "${job:-}" ] && [ -n "${upload:-}" ] || die "Amplify gave no upload address."
  curl -sS -f -m 120 -T "$BUILD/frontend.zip" "$upload" >/dev/null || die "uploading the front end failed."
  aws amplify start-deployment --app-id "$AMPLIFY_APP_ID" --branch-name "$AMPLIFY_BRANCH" \
    --job-id "$job" >/dev/null
  for tries in $(seq 1 60); do
    status="$(aws amplify get-job --app-id "$AMPLIFY_APP_ID" --branch-name "$AMPLIFY_BRANCH" \
      --job-id "$job" --query job.summary.status --output text)"
    case "$status" in
      SUCCEED) say "Published."; return ;;
      FAILED | CANCELLED) die "the Amplify deployment ended as $status. See the app in the Amplify console." ;;
    esac
    say "  Amplify says $status..."
    sleep 5
  done
  die "the Amplify deployment did not finish in 5 minutes."
}

deploy() {
  step "Plan"
  say "Account:        $ACCOUNT"
  say "Region:         $REGION"
  say "Stack:          $STACK_NAME"
  say "Table:          $TABLE_NAME"
  say "Amplify app:    $AMPLIFY_APP (branch $AMPLIFY_BRANCH)"
  say "Allowed origin: ${ALLOWED_ORIGIN:-the Amplify address}"
  say "Demo mode:      $DEMO_MODE"
  say "It creates or updates a DynamoDB table, a Lambda function, a public Function URL,"
  say "an IAM role, a log group, an S3 bucket for the code, an SSM parameter and an Amplify app."
  confirm

  need curl
  if [ "${SKIP_FRONTEND:-0}" != 1 ]; then
    ensure_amplify
  fi
  if [ -z "$ALLOWED_ORIGIN" ]; then
    ALLOWED_ORIGIN="${AMPLIFY_ORIGIN:-http://localhost:5173}"
  fi
  build
  ensure_bucket

  step "Token key ($HMAC_PARAM)"
  local key
  key="$(token_key)"
  say "Ready. It is not printed."

  step "Package"
  aws cloudformation package \
    --template-file "$INFRA/template.yaml" \
    --s3-bucket "$BUCKET" --s3-prefix rukpay \
    --output-template-file "$BUILD/packaged.yaml" >/dev/null

  step "Deploy stack $STACK_NAME"
  aws cloudformation deploy \
    --template-file "$BUILD/packaged.yaml" \
    --stack-name "$STACK_NAME" \
    --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND \
    --no-fail-on-empty-changeset \
    --parameter-overrides \
    "TableName=$TABLE_NAME" \
    "AllowedOrigin=$ALLOWED_ORIGIN" \
    "DemoMode=$DEMO_MODE" \
    "HmacSecretKey=$key"

  local url
  url="$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" \
    --query "Stacks[0].Outputs[?OutputKey=='FunctionUrl'].OutputValue" --output text)"
  url="${url%/}"
  [ -n "$url" ] && [ "$url" != "None" ] || die "the stack has no FunctionUrl output."

  if [ "${SKIP_SMOKE:-0}" != 1 ]; then
    smoke "$url"
  fi

  if [ "${SKIP_FRONTEND:-0}" != 1 ]; then
    publish_frontend "$url"
    if [ "${SKIP_SMOKE:-0}" != 1 ]; then
      step "Check the front end"
      local code
      code="$(curl -sS -m 20 -o /dev/null -w '%{http_code}' "$AMPLIFY_ORIGIN/" 2>/dev/null || true)"
      [ "$code" = 200 ] || die "$AMPLIFY_ORIGIN/ gave '${code:-no answer}', want 200."
      say "  $AMPLIFY_ORIGIN/  200"
    fi
  fi

  step "Done"
  say "Backend URL:   $url"
  if [ "${SKIP_FRONTEND:-0}" != 1 ]; then
    say "Front end URL: $AMPLIFY_ORIGIN"
  else
    say "Front end skipped. Build it with VITE_API_BASE_URL=$url and allow its address with ALLOWED_ORIGIN."
  fi
  say
  say "The demo has one shared payer, so every visitor of this deployment shares one history and one list of recipients."
}

# Test calls against the real URL. They read and write the real table, so they
# check the IAM policy too. The evaluate call adds one payment event for the demo
# payer, which expires in 7 days and is far below any behavioural threshold.
smoke() {
  local url="$1" body code tries
  step "Smoke test $url"

  # A new URL needs a few seconds before it answers.
  for tries in 1 2 3 4 5 6; do
    code="$(curl -sS -m 20 -o /dev/null -w '%{http_code}' "$url/api/v1/beneficiaries" 2>/dev/null || true)"
    [ "$code" = 200 ] && break
    say "  waiting for the URL (got '${code:-no answer}')..."
    sleep 5
  done
  [ "$code" = 200 ] || die "GET /api/v1/beneficiaries gave '${code:-no answer}', want 200. If it is 403, the function URL permissions are missing. See the logs in CloudWatch under /aws/lambda/."
  say "  list recipients (DynamoDB Query)  200"

  body="$(curl -sS -m 20 -X POST "$url/api/v1/transactions/evaluate" \
    -d '{"amount_inr":450,"beneficiary_age_hours":720,"is_late_night":false,"active_unknown_call":false,"rapid_retry_count":0}' 2>/dev/null || true)"
  case "$body" in
    *'"state":"INSTANT_PASS"'*) say "  evaluate a safe payment (DynamoDB PutItem)  INSTANT_PASS" ;;
    *) die "evaluate did not return INSTANT_PASS: $body" ;;
  esac

  local id
  id="$(printf '%s' "$body" | sed -n 's/.*"vault_id":"\([0-9a-f]\{32\}\)".*/\1/p')"
  [ -n "$id" ] || die "evaluate returned no vault_id: $body"
  code="$(curl -sS -m 20 -o /dev/null -w '%{http_code}' "$url/api/v1/vault/$id" 2>/dev/null || true)"
  [ "$code" = 200 ] || die "reading the new vault gave '$code', want 200."
  say "  read it back (DynamoDB GetItem)  200"

  local header
  header="$(curl -sS -m 20 -i -X OPTIONS "$url/api/v1/transactions/evaluate" \
    -H "Origin: $ALLOWED_ORIGIN" -H 'Access-Control-Request-Method: POST' 2>/dev/null |
    tr -d '\r' | grep -i '^access-control-allow-origin:' || true)"
  case "$header" in
    *"$ALLOWED_ORIGIN"*) say "  CORS allows $ALLOWED_ORIGIN" ;;
    *) die "CORS did not allow $ALLOWED_ORIGIN (header: '${header:-none}')." ;;
  esac
}

case "$COMMAND" in
  deploy) deploy ;;
  destroy) destroy ;;
esac
