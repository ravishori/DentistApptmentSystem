#!/usr/bin/env bash
# =============================================================================
# DentalEase — Database setup script
# Creates the database if it doesn't exist (or is empty), then runs the ONE canonical
# installation sequence, database/setup.sql (all SQL files and dated migrations, in order).
# The sequence is NOT duplicated here: add/reorder steps only in database/setup.sql.
#
# Usage:
#   bash scripts/setup-db.sh [--reset]
#
# --reset  drops and recreates the database (DESTRUCTIVE — dev only; asks for confirmation)
#
# Environment (all optional except DB_PASS):
#   DB_HOST (localhost)  DB_PORT (5432)  DB_NAME (dentalease_db)  DB_USER (postgres)  DB_PASS (required)
#   PSQL_BIN (psql)                      path/name of the psql client
#   DB_LC_COLLATE / DB_LC_CTYPE (en_US.UTF-8)  locale used when the database is created; set to an empty
#                                        string to omit (e.g. Windows servers without that locale name)
#   ENCRYPTION_KEY                       if set, stored as app.encryption_key on the database; if unset the
#                                        script falls back to ENCRYPTION_KEY= in the repository .env (if present)
#
# Safety: refuses to install into an existing database that already contains tables (use --reset or a new
# name). Any failure exits non-zero. The password and encryption key are never printed or put on a command line.
# =============================================================================

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SETUP_SQL="$HERE/../database/setup.sql"

# ── Config (override via environment variables) ───────────────────────────────
DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-dentalease_db}"
DB_USER="${DB_USER:-postgres}"
DB_PASS="${DB_PASS:?set DB_PASS (see .env.example)}"
PSQL_BIN="${PSQL_BIN:-psql}"
DB_LC_COLLATE="${DB_LC_COLLATE-en_US.UTF-8}"
DB_LC_CTYPE="${DB_LC_CTYPE-en_US.UTF-8}"
RESET="${1:-}"

if [[ -n "$RESET" && "$RESET" != "--reset" ]]; then
    echo "Unknown argument: $RESET (supported: --reset)" >&2
    exit 64
fi
if [[ ! -f "$SETUP_SQL" ]]; then
    echo "Cannot find $SETUP_SQL" >&2
    exit 66
fi
# The database name is used as an SQL identifier below; accept only plain identifiers.
if [[ ! "$DB_NAME" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
    echo "DB_NAME must match [A-Za-z_][A-Za-z0-9_]* (got '$DB_NAME')" >&2
    exit 64
fi

export PGPASSWORD="$DB_PASS"        # read by psql from the environment; never echoed
PSQL=("$PSQL_BIN" -X -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER")

echo "============================================"
echo " DentalEase DB Setup"
echo " Host: $DB_HOST:$DB_PORT"
echo " DB:   $DB_NAME"
echo " User: $DB_USER"
echo "============================================"

# ── Optionally drop and recreate ────────────────────────────────────────────
if [[ "$RESET" == "--reset" ]]; then
    echo ""
    echo "WARNING: --reset will DROP the database '$DB_NAME'."
    read -r -p "   Type 'yes' to continue: " CONFIRM
    if [[ "$CONFIRM" != "yes" ]]; then
        echo "Aborted."
        exit 1
    fi
    echo "Dropping database..."
    "${PSQL[@]}" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$DB_NAME\";"
fi

# ── Create database if not exists; refuse to install into a populated one ───
DB_EXISTS=$("${PSQL[@]}" -d postgres -v ON_ERROR_STOP=1 -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'")
if [[ "$DB_EXISTS" != "1" ]]; then
    echo "Creating database '$DB_NAME'..."
    LOCALE_SQL=""
    [[ -n "$DB_LC_COLLATE" ]] && LOCALE_SQL+=" LC_COLLATE '$DB_LC_COLLATE'"
    [[ -n "$DB_LC_CTYPE"   ]] && LOCALE_SQL+=" LC_CTYPE '$DB_LC_CTYPE'"
    "${PSQL[@]}" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$DB_NAME\" ENCODING 'UTF8'${LOCALE_SQL} TEMPLATE template0;"
    echo "Database created."
else
    TABLES=$("${PSQL[@]}" -d "$DB_NAME" -v ON_ERROR_STOP=1 -tAc "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')")
    if [[ "$TABLES" != "0" ]]; then
        echo "Database '$DB_NAME' already exists and contains $TABLES table(s); refusing to run the installation on top of it." >&2
        echo "Use a new DB_NAME, or run with --reset (destructive)." >&2
        exit 2
    fi
    echo "Database '$DB_NAME' already exists and is empty — installing into it."
fi

# ── Run the canonical installation sequence ──────────────────────────────────
echo ""
echo "Running database/setup.sql (canonical installation sequence)..."
RC=0
"${PSQL[@]}" -d "$DB_NAME" -v ON_ERROR_STOP=1 -f "$SETUP_SQL" || RC=$?
if (( RC != 0 )); then
    echo "" >&2
    echo "FAILED: database/setup.sql did not complete (psql exit $RC). The database '$DB_NAME' may be partially installed;" >&2
    echo "        drop it (or re-run with --reset) before retrying." >&2
    exit "$RC"
fi
echo "setup.sql done."

# ── Set app encryption key in Postgres ───────────────────────────────────────
# Passed through the environment and read by psql with \getenv (not on any command line).
if [[ -z "${ENCRYPTION_KEY:-}" && -f "$HERE/../.env" ]]; then
    ENCRYPTION_KEY="$(grep '^ENCRYPTION_KEY=' "$HERE/../.env" | cut -d= -f2- || true)"
fi
if [[ -n "${ENCRYPTION_KEY:-}" ]]; then
    echo ""
    echo "Setting app.encryption_key in PostgreSQL..."
    export ENCRYPTION_KEY
    printf '%s\n' '\getenv enc_key ENCRYPTION_KEY' 'ALTER DATABASE :"target_db" SET app.encryption_key = :'"'"'enc_key'"'"';' \
        | "${PSQL[@]}" -d "$DB_NAME" -v ON_ERROR_STOP=1 -v "target_db=$DB_NAME" -q -f -
    echo "Encryption key set."
fi

echo ""
echo "============================================"
echo " Database setup complete!"
echo "============================================"
