#!/bin/bash
# Deploy the scan Lambda (perishable-vision): the live zip with this repo's
# aws-lambda/*.js swapped in. There is no node_modules here, so the zip that
# is running supplies them. Profile `personal` (personal-deploy has no Lambda
# rights). Waits for the update to land and says so: an update sent while a
# configuration change is in progress is refused quietly.
set -euo pipefail
cd "$(dirname "$0")/.."
AWS="$HOME/aws-cli/aws"
FN=perishable-vision
ARGS="--profile personal --region us-east-1"
for f in aws-lambda/*.js; do node --check "$f"; done
node -e "require('./aws-lambda/pantry.js'); require('./aws-lambda/idea.js'); require('./aws-lambda/menu.js')"
WORK=$(mktemp -d)
curl -s "$($AWS lambda get-function --function-name $FN $ARGS --query Code.Location --output text)" -o "$WORK/live.zip"
mkdir "$WORK/x" && (cd "$WORK/x" && unzip -q ../live.zip)
cp aws-lambda/*.js "$WORK/x/"
(cd "$WORK/x" && zip -q -r ../new.zip .)
$AWS lambda update-function-code --function-name $FN --zip-file "fileb://$WORK/new.zip" $ARGS --query LastUpdateStatus --output text
for _ in $(seq 1 30); do
  status=$($AWS lambda get-function-configuration --function-name $FN $ARGS --query LastUpdateStatus --output text)
  [ "$status" = "Successful" ] && { echo "✓ $FN updated"; exit 0; }
  [ "$status" = "Failed" ] && { echo "✗ update failed"; exit 1; }
  sleep 2
done
echo "✗ still not finished"; exit 1
