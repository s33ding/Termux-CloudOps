#!/data/data/com.termux/files/usr/bin/bash
# Install PostgreSQL in Termux and keep it running with termux-services.
# Safe to re-run: it never re-initializes an existing data folder.
#
# - Data:   $PREFIX/var/lib/postgresql   (the folder the Termux "postgres" service uses)
# - Listen: localhost:5432 only (not reachable from the home network)
# - Auth:   Unix socket = trust (only the Termux user can open it)
#           TCP localhost = scram-sha-256, password generated into ~/.pgpass (mode 600, never printed)
# - A database with the Termux user's name is created, so plain `psql` works.
set -euo pipefail

export SVDIR="${SVDIR:-$PREFIX/var/service}"
DATA="$PREFIX/var/lib/postgresql"
USER_NAME="$(whoami)"

pkg install -y postgresql termux-services >/dev/null

if [ ! -f "$DATA/PG_VERSION" ]; then
  # termux-services may already be trying to start postgres on the empty folder: stop it first
  sv down postgres 2>/dev/null || true
  sleep 1
  # Leftovers of a failed start (no PG_VERSION = never initialized, so no data to lose)
  rm -f "$DATA/postmaster.opts" "$DATA/postmaster.pid"
  rmdir "$DATA" 2>/dev/null || true
  echo "== initdb $DATA"
  initdb -D "$DATA" -U "$USER_NAME" -E UTF8 --locale=C \
         --auth-local=trust --auth-host=scram-sha-256 >/dev/null
  sed -i "s/^#\?listen_addresses *=.*/listen_addresses = 'localhost'/" "$DATA/postgresql.conf"
  # Small phone: modest memory settings
  cat >> "$DATA/postgresql.conf" <<'EOF'

# Termux tuning (phone with ~3.5 GB RAM)
shared_buffers = 128MB
work_mem = 8MB
max_connections = 20
EOF
else
  echo "== data folder exists, keeping it ($(cat "$DATA/PG_VERSION"))"
fi

echo "== starting (termux-services)"
# A manually started postgres would block the supervised one
if ! sv status postgres 2>/dev/null | grep -q '^run'; then
  pg_ctl -D "$DATA" status >/dev/null 2>&1 && pg_ctl -D "$DATA" stop -m fast >/dev/null
fi
sv-enable postgres
for _ in $(seq 1 20); do pg_isready -q -h "$PREFIX/tmp" && break; sleep 1; done
pg_isready -h "$PREFIX/tmp"

if ! psql -h "$PREFIX/tmp" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$USER_NAME'" | grep -q 1; then
  createdb -h "$PREFIX/tmp" "$USER_NAME"
fi

# Password for TCP connections (apps, Python), stored only in ~/.pgpass
if ! grep -q "^localhost:5432:\*:$USER_NAME:" ~/.pgpass 2>/dev/null; then
  PW="$(python -c 'import secrets;print(secrets.token_urlsafe(24))')"
  psql -h "$PREFIX/tmp" -d postgres -q -c "ALTER USER \"$USER_NAME\" PASSWORD '$PW'"
  umask 077
  echo "localhost:5432:*:$USER_NAME:$PW" >> ~/.pgpass
  chmod 600 ~/.pgpass
  unset PW
fi

echo "== check over TCP (uses ~/.pgpass)"
psql -h localhost -d "$USER_NAME" -tAc "SELECT 'connected: ' || current_user || ' / ' || version()" | cut -c1-80
echo "Done. psql            -> socket, no password"
echo "      psql -h localhost -> TCP, password from ~/.pgpass"
echo "      sv status postgres | sv down postgres | sv up postgres"
