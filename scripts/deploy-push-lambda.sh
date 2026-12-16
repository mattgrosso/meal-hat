#!/bin/bash
# Ships aws-lambda/push (the notifications Lambda, meal-hat-push): bundles
# index.mjs with plan.mjs, src/store/menu.js and web-push into one file and
# updates the function's code. Its settings (keys) are not touched; they
# were set once with scripts/push-setup.mjs.
set -e
cd "$(dirname "$0")/.."
AWS="$HOME/aws-cli/aws"
ARGS="--profile personal --region us-east-1"
npx vitest run tests/unit/pushPlan.spec.js tests/unit/menu.spec.js >/dev/null
(cd aws-lambda/push && [ -d node_modules ] || npm install --silent)
node_modules/.bin/esbuild aws-lambda/push/index.mjs --bundle --platform=node --target=node22 --format=cjs --outfile=aws-lambda/push/dist/index.js --log-level=warning
(cd aws-lambda/push/dist && rm -f push.zip && zip -q push.zip index.js)
$AWS lambda update-function-code --function-name meal-hat-push --zip-file fileb://aws-lambda/push/dist/push.zip $ARGS --query LastUpdateStatus --output text
$AWS lambda wait function-updated --function-name meal-hat-push $ARGS
echo "✓ meal-hat-push updated"
