#!/usr/bin/env bash
# CI equivalent of scripts/local/bootstrap.ps1 (Linux runner). Creates the same
# isolated dev/test databases, roles, private buckets and git-ignored env files,
# using throwaway secrets generated for this run only. Never contacts Railway.
#
# Expects: PostgreSQL 17 on 127.0.0.1:5432 with superuser password in PGPASSWORD.
set -euo pipefail

SEAWEEDFS_VERSION="4.52"
DATA_ROOT="${RUNNER_TEMP:-/tmp}/vtt-data"
mkdir -p "$DATA_ROOT/bin" "$DATA_ROOT/seaweedfs" "$DATA_ROOT/logs"

rand() { openssl rand -hex "$1"; }
PG_DEV_PW="$(rand 24)"; PG_TEST_PW="$(rand 24)"; PG_RESTORE_PW="$(rand 24)"
S3_DEV_KEY="VTTCI$(rand 8 | tr 'a-f' 'A-F')"; S3_DEV_SECRET="$(rand 32)"
S3_TEST_KEY="VTTCI$(rand 8 | tr 'a-f' 'A-F')"; S3_TEST_SECRET="$(rand 32)"
S3_RESTORE_KEY="VTTCI$(rand 8 | tr 'a-f' 'A-F')"; S3_RESTORE_SECRET="$(rand 32)"
AUTH_SECRET="$(rand 32)"
for v in PG_DEV_PW PG_TEST_PW PG_RESTORE_PW S3_DEV_SECRET S3_TEST_SECRET S3_RESTORE_SECRET AUTH_SECRET; do
  echo "::add-mask::${!v}"
done

echo "== PostgreSQL roles and databases"
for env in dev test restore; do
  role="vtt_${env}_app"; db="vtt_${env}"
  pw_var="PG_$(echo "$env" | tr a-z A-Z)_PW"; pw="${!pw_var}"
  psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d postgres <<SQL
CREATE ROLE $role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '$pw';
CREATE DATABASE $db OWNER $role ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE $db FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE $db TO $role;
ALTER DATABASE $db SET timezone TO 'UTC';
SQL
done
psql -X -q -h 127.0.0.1 -U postgres -d postgres -c 'REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;'

echo "== SeaweedFS $SEAWEEDFS_VERSION"
curl -fsSL -o "$DATA_ROOT/weed.tar.gz" \
  "https://github.com/seaweedfs/seaweedfs/releases/download/${SEAWEEDFS_VERSION}/linux_amd64.tar.gz"
tar -xzf "$DATA_ROOT/weed.tar.gz" -C "$DATA_ROOT/bin"
WEED="$DATA_ROOT/bin/weed"
"$WEED" version

cat > "$DATA_ROOT/s3.json" <<JSON
{"identities":[
 {"name":"vtt_dev_app","credentials":[{"accessKey":"$S3_DEV_KEY","secretKey":"$S3_DEV_SECRET"}],
  "actions":["Read:vtt-local-dev","Write:vtt-local-dev","List:vtt-local-dev","Tagging:vtt-local-dev"]},
 {"name":"vtt_test_app","credentials":[{"accessKey":"$S3_TEST_KEY","secretKey":"$S3_TEST_SECRET"}],
  "actions":["Read:vtt-local-test","Write:vtt-local-test","List:vtt-local-test","Tagging:vtt-local-test"]},
 {"name":"vtt_restore_app","credentials":[{"accessKey":"$S3_RESTORE_KEY","secretKey":"$S3_RESTORE_SECRET"}],
  "actions":["Read:vtt-local-restore","Write:vtt-local-restore","List:vtt-local-restore","Tagging:vtt-local-restore"]}
]}
JSON

# Same flags and JWT protection as scripts/local/services.ps1.
WEED_JWT_SIGNING_KEY="$(rand 32)" WEED_JWT_SIGNING_READ_KEY="$(rand 32)" \
WEED_JWT_FILER_SIGNING_KEY="$(rand 32)" WEED_JWT_FILER_SIGNING_READ_KEY="$(rand 32)" \
WEED_ACCESS_UI=false WEED_FILER_EXPOSE_DIRECTORY_METADATA_ENABLED=false \
WEED_CORS_ALLOWED_ORIGINS_VALUES="http://localhost:3000,http://127.0.0.1:3000" \
nohup "$WEED" -logdir="$DATA_ROOT/logs" server -ip=127.0.0.1 -ip.bind=127.0.0.1 \
  -dir="$DATA_ROOT/seaweedfs" -master.volumeSizeLimitMB=1024 -volume.max=0 -filer \
  -s3 -s3.port=8333 -s3.config="$DATA_ROOT/s3.json" -s3.port.iceberg=0 -s3.port.lance=0 \
  -s3.allowedOrigins=http://localhost:3000,http://127.0.0.1:3000 >/dev/null 2>&1 &

for _ in $(seq 1 60); do
  code="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8333/ || true)"
  [ "$code" = "403" ] && break
  sleep 1
done
[ "$code" = "403" ] || { echo "SeaweedFS S3 did not come up (last status $code)"; exit 1; }
echo "anonymous S3 request refused: $code"

printf 's3.bucket.create -name vtt-local-dev\ns3.bucket.create -name vtt-local-test\ns3.bucket.create -name vtt-local-restore\nexit\n' \
  | "$WEED" shell -master=127.0.0.1:9333

echo "== Mailpit (local test inbox)"
MAILPIT_VERSION="v1.33.0"
curl -fsSL -o "$DATA_ROOT/mailpit.tar.gz"   "https://github.com/axllent/mailpit/releases/download/${MAILPIT_VERSION}/mailpit-linux-amd64.tar.gz"
tar -xzf "$DATA_ROOT/mailpit.tar.gz" -C "$DATA_ROOT/bin" mailpit
nohup "$DATA_ROOT/bin/mailpit" --listen=127.0.0.1:8025 --smtp=127.0.0.1:1025   --smtp-auth-accept-any --smtp-auth-allow-insecure --smtp-disable-rdns   --allowed-hosts=127.0.0.1:8025,localhost:8025 --disable-version-check >/dev/null 2>&1 &
for _ in $(seq 1 30); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8025/livez || true)" = "200" ] && break
  sleep 1
done

echo "== Game-access signing key (throwaway, this run only)"
GA_JSON="$(node scripts/local/gen-game-access-key.mjs)"
GA_KID="$(node -e 'const k=JSON.parse(process.argv[1]);process.stdout.write(k.kid)' "$GA_JSON")"
GA_JWKS="$(node -e 'const k=JSON.parse(process.argv[1]);process.stdout.write(JSON.stringify({keys:[k.publicJwk]}))' "$GA_JSON")"
GA_PEM="$(node -e 'const k=JSON.parse(process.argv[1]);process.stdout.write(k.privateKeyPem.trim().replace(/
/g,"\n"))' "$GA_JSON")"

echo "== App env files (git-ignored)"
write_api_env() { # $1=file $2=env
  local env="$2" up; up="$(echo "$env" | tr a-z A-Z)"
  local pw_var="PG_${up}_PW" key_var="S3_${up}_KEY" sec_var="S3_${up}_SECRET"
  cat > "$1" <<ENV
DATABASE_URL=postgres://vtt_${env}_app:${!pw_var}@127.0.0.1:5432/vtt_${env}
S3_ENDPOINT=http://127.0.0.1:8333
S3_REGION=us-east-1
S3_BUCKET=vtt-local-${env}
S3_ACCESS_KEY_ID=${!key_var}
S3_SECRET_ACCESS_KEY=${!sec_var}
S3_FORCE_PATH_STYLE=true
GAME_ACCESS_JWT_PUBLIC_KEYS='${GA_JWKS}'
GAME_ACCESS_JWT_ISSUER=http://localhost:3000
GAME_ACCESS_JWT_AUDIENCE=dnd-vtt-game-api
ENV
}
write_api_env apps/game-api/.env.local dev
write_api_env apps/game-api/.env.test.local test
write_api_env apps/game-api/.env.restore.local restore
cat > apps/web/.env.local <<ENV
DATABASE_URL=postgres://vtt_dev_app:${PG_DEV_PW}@127.0.0.1:5432/vtt_dev
BETTER_AUTH_SECRET=${AUTH_SECRET}
BETTER_AUTH_URL=http://localhost:3000
NEXT_PUBLIC_GAME_API_URL=http://localhost:4000
GAME_ACCESS_JWT_PRIVATE_KEY="${GA_PEM}"
GAME_ACCESS_JWT_KID=${GA_KID}
GAME_ACCESS_JWT_ISSUER=http://localhost:3000
GAME_ACCESS_JWT_AUDIENCE=dnd-vtt-game-api
ENV
echo "CI services ready."
