#!/bin/sh
# Runs the Go interoperability check of PacPort's registry log and witness (see main.go) in Docker.
# Needs network access (Go modules, the published log). From the repo root: sh interop/witness-go/run.sh
set -eu
cd "$(dirname "$0")/../.."
T=$(mktemp -d)
trap 'docker rm -f pacport-interop-witness >/dev/null 2>&1; rm -rf "$T"' EXIT
LOG_URL=${LOG_URL:-https://pac-operator.privacourse.com/registry/log}
ORIGIN=${ORIGIN:-pacport-test-registry}
STEWARD=${STEWARD:-E6j6gFX9C9KXeesVqFeXmdg8L_T3QFb87QmEnsxU5Zw}
WITNESS=${WITNESS:-pine64.gove.net/pacport-witness=_7b7tMRauc2YLQ8XBsQU59ZE8R0UYv64qEiGZ63aPYk}
docker run --rm -v "$PWD:/repo:ro" -v "$T:/t" -w /repo node:24-slim sh -c '
  node interop/witness-go/proofs.mjs /t/proofs.json &&
  node packages/registry/bin/pacport-registry.js keygen /t/log-key.json >/dev/null &&
  node packages/registry/bin/pacport-registry.js keygen /t/witness-key.json >/dev/null && chmod a+r /t/*'
TEST_KEY=$(docker run --rm -v "$T:/t" node:24-slim node -p "JSON.parse(require('fs').readFileSync('/t/log-key.json')).public")
docker run -d --name pacport-interop-witness --network host -v "$PWD:/repo:ro" -v "$T:/t" -w /repo node:24-slim \
  node packages/registry/bin/pacport-witness.js --key /t/witness-key.json --name interop.test/witness \
  --state /t/witness-state.json --log "interop.test/log=$TEST_KEY" --listen 127.0.0.1:18792 >/dev/null
sleep 2
docker run --rm --network host -v "$PWD/interop/witness-go:/src" -v "$T:/t" -w /src golang:1.25 sh -c '
  cp -r /src /build && cd /build && (test -f go.mod || go mod init pacport/interop >/dev/null 2>&1) && go mod tidy >/dev/null 2>&1 &&
  go run . -proofs /t/proofs.json -log '"$LOG_URL"' -origin '"$ORIGIN"' -steward '"$STEWARD"' -witness '"$WITNESS"' \
    -witness-url http://127.0.0.1:18792 -test-key /t/log-key.json'
