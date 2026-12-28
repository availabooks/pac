#!/bin/sh
# Installs or updates pacport-witness, a C2SP tlog-witness for the registry log, on a Linux host with systemd.
# Run as root on the witness's own machine, which the steward should not control:
#   WITNESS_NAME=witness.example.org/pac WITNESS_LOGS="pacport-test-registry=<steward key, base64url>" sh install.sh
# WITNESS_LOGS lists each log as origin=key (space-separated); WITNESS_LISTEN defaults to 0.0.0.0:8792.
# The witness makes its own key in /var/lib/pacport-witness; it never leaves this machine. Run again to
# update the code (the key and the state are kept). It prints the name and key to give the steward.
set -eu
D=/opt/pacport-witness
S=/var/lib/pacport-witness
if [ -n "${WITNESS_NAME:-}" ]; then
  : "${WITNESS_LOGS:?origin=key for each log}"
  umask 022
  printf 'WITNESS_NAME=%s\nWITNESS_LOGS="%s"\nWITNESS_LISTEN=%s\n' "$WITNESS_NAME" "$WITNESS_LOGS" "${WITNESS_LISTEN:-0.0.0.0:8792}" > /etc/pacport-witness.env
fi
[ -f /etc/pacport-witness.env ] || { echo "first run: set WITNESS_NAME and WITNESS_LOGS" >&2; exit 1; }
command -v node >/dev/null && command -v npm >/dev/null && command -v git >/dev/null || \
  { apt-get update -q >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -q nodejs npm git >/dev/null; }
id pacport-witness >/dev/null 2>&1 || useradd --system --home-dir $S --shell /usr/sbin/nologin pacport-witness
if [ -d $D/pac/.git ]; then git -C $D/pac pull -q; else mkdir -p $D && git clone -q https://github.com/availabooks/pac $D/pac; fi
# The shell reads this file as it runs, so carry on with the version just pulled.
[ -n "${PAC_PULLED:-}" ] || PAC_PULLED=1 exec sh $D/pac/deploy/witness/install.sh
(cd $D/pac && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --workspace=@pacport/registry >/dev/null)
install -d -o pacport-witness -g pacport-witness -m 700 $S
[ -f $S/key.json ] || runuser -u pacport-witness -- node $D/pac/packages/registry/bin/pacport-registry.js keygen $S/key.json >/dev/null
cp $D/pac/deploy/witness/pacport-witness.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q pacport-witness
systemctl restart pacport-witness
. /etc/pacport-witness.env
echo "witness: $WITNESS_NAME=$(node -p "JSON.parse(require('fs').readFileSync('$S/key.json', 'utf8')).public")"
