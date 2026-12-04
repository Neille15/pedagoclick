\set ON_ERROR_STOP on
SELECT to_regclass('academic.advisories') IS NULL AS bootstrap \gset
\if :bootstrap
\ir ../../sql/001-workflow.sql
\endif
\ir ../../sql/002-academic.sql
\ir ../../sql/003-access.sql
\ir ../../sql/004-quarter-policy.sql
\ir ../../sql/005-warehouse.sql
