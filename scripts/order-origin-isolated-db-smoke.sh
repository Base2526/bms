#!/usr/bin/env bash
set -euo pipefail

root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
container="bms-order-origin-fixture-$$"
cleanup() { docker rm -f "$container" >/dev/null 2>&1 || true; }
trap cleanup EXIT

# No published port, mount or application environment: this is a throwaway DB.
docker run --rm -d --name "$container" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine >/dev/null
for _ in {1..30}; do
  # The image briefly starts a Unix-socket-only bootstrap server. Wait for the
  # final TCP listener so the first fixture statement cannot race its restart.
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec -i "$container" psql -h 127.0.0.1 -X -q -v ON_ERROR_STOP=1 -U postgres < "$root_dir/scripts/order-origin-isolated-db-setup.sql"
docker exec -i "$container" psql -h 127.0.0.1 -X -q -v ON_ERROR_STOP=1 -U postgres < "$root_dir/db/migrations/10.152__bms_restaurant_staff_item_origin.sql"
docker exec -i "$container" psql -h 127.0.0.1 -X -q -v ON_ERROR_STOP=1 -U postgres < "$root_dir/db/migrations/10.152__bms_restaurant_staff_item_origin.sql"
docker exec -i "$container" psql -h 127.0.0.1 -X -q -v ON_ERROR_STOP=1 -U postgres < "$root_dir/scripts/order-origin-isolated-db-assert.sql"
echo "order-origin isolated PostgreSQL fixture: PASS"
