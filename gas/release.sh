#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
test "$GITHUB_REF" = refs/heads/main
test "$GITHUB_EVENT_NAME" = workflow_dispatch
test -n "$CLASP_CREDENTIALS"
umask 077
auth=$(mktemp)
trap 'rm -f "$auth"' EXIT
printf '%s' "$CLASP_CREDENTIALS" > "$auth"
unset CLASP_CREDENTIALS
gas_cli() { clasp -A "$auth" "$@"; }
node -e 'const d=require("./deployments.json"); if(d.scriptId!==require("./.clasp.json").scriptId || !d.apiDeploymentId || d.apiDeploymentId===d.loginDeploymentId || d.apiUrl!=="https://script.google.com/macros/s/"+d.apiDeploymentId+"/exec") process.exit(1)'
id=$(node -p 'require("./deployments.json").apiDeploymentId')
url=$(node -p 'require("./deployments.json").apiUrl')
previous=$(gas_cli list-deployments | awk -v id="$id" '$2==id {sub(/^@/,"",$3);print $3}')
[[ "$previous" =~ ^[0-9]+$ ]]
check_api() {
  curl -fsSL --max-time 25 -H 'Content-Type: text/plain' --data '{"action":"oku"}' "$url" |
    node -e 'try {const r=JSON.parse(require("fs").readFileSync(0,"utf8")); if(!r.ok || !Number.isFinite(r.data.total) || r.data.email || r.data.panel || r.data.iban) process.exit(1)} catch {process.exit(1)}'
}
check_api
gas_cli push --force
gas_cli update-deployment "$id" -d "GitHub $GITHUB_SHA"
for n in {1..4}; do
  sleep 5
  if check_api; then exit 0; fi
done
echo "::error::API failed verification, restoring version $previous"
gas_cli update-deployment "$id" -V "$previous" -d "Rollback $previous"
check_api
exit 1
