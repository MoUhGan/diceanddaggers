# Reset the DISPOSABLE test environment only (T0.13 reset policy).
#
#   - Empties the vtt_test database (drops its schemas, recreates 'public').
#   - Empties the vtt-local-test bucket (delete + recreate).
#
# Safety: there is no parameter to choose a target. The SQL runs as vtt_test_app,
# a role that cannot even CONNECT to vtt_dev, and the script re-checks
# current_database() before dropping anything. The dev database and dev bucket
# are never reset by any script in this repository.
#
# Usage:  powershell -File scripts/local/reset-test.ps1
. (Join-Path $PSScriptRoot 'common.ps1')

$e = $Envs['test']
if (-not $e.Resettable -or $e.Database -notmatch '_test$' -or $e.Bucket -notmatch '-test$') {
  throw 'Refusing: reset target is not a disposable *_test database / *-test bucket.'
}
$secrets = Get-LocalSecrets

Write-Host "== Resetting database $($e.Database) as $($e.Role)"
$sql = @"
DO `$`$
DECLARE s record;
BEGIN
  IF current_database() <> '$($e.Database)' OR current_database() !~ '_test$' THEN
    RAISE EXCEPTION 'refusing to reset database %', current_database();
  END IF;
  FOR s IN
    SELECT nspname FROM pg_namespace
    WHERE nspname NOT LIKE 'pg\_%' AND nspname <> 'information_schema'
  LOOP
    EXECUTE format('DROP SCHEMA %I CASCADE', s.nspname);
  END LOOP;
  CREATE SCHEMA public;
END `$`$;
"@
Invoke-Psql -Sql $sql -User $e.Role -Password $secrets.postgres.test -Database $e.Database | Out-Null
Write-Host '  done'

Write-Host "== Resetting bucket $($e.Bucket)"
$out = Invoke-WeedShell "s3.bucket.delete -name $($e.Bucket)`ns3.bucket.create -name $($e.Bucket)"
if (($out -join "`n") -match '(?i)error') { throw "Bucket reset failed: $($out -join ' ')" }
Write-Host '  done'
Write-Host 'Test environment reset complete. Dev data untouched.'
