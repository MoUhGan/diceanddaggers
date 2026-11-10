-- Reference data: the edition-neutral manual/freeform ruleset (IMPLEMENTATION_PLAN P0-05,
-- ADR-015). It asserts no 2014/2024 mechanics and carries no licensed content.
-- Idempotent so a re-run or a pre-existing row can never fail the migration.
INSERT INTO "rulesets" ("slug", "name", "edition_tag", "version", "attribution", "license_uri", "settings_schema")
VALUES (
	'manual-core',
	'Manual / Freeform (no rules automation)',
	'none',
	'1',
	NULL,
	NULL,
	'{"schemaVersion": 1, "automation": "none"}'::jsonb
)
ON CONFLICT ("slug") DO NOTHING;
