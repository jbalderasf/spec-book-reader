#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
# spec-book-reader — REST API smoke tests
# Usage: ./scripts/test-api.sh [BASE_URL] [API_KEY]
#   BASE_URL defaults to http://localhost:4101
#   API_KEY  defaults to empty (guard disabled when not set in .env)
# ─────────────────────────────────────────────────────────────
set -euo pipefail

BASE_URL="${1:-http://localhost:4101}"
API_KEY="${2:-}"
TEST_USER="testuser99"
ALT_USER="otheruser42"

# ── colour helpers ────────────────────────────────────────────
GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; NC='\033[0m'

PASS=0; FAIL=0; FILE_ID=""

pass()    { PASS=$((PASS+1)); echo -e "${GREEN}  ✓ PASS${NC}  $1"; }
fail()    { FAIL=$((FAIL+1)); echo -e "${RED}  ✗ FAIL${NC}  $1"; }
section() { echo -e "\n${YELLOW}${BOLD}━━ $1 ━━${NC}"; }
info()    { echo -e "${CYAN}  →${NC} $1"; }

# ── curl wrapper ──────────────────────────────────────────────
# Returns: HTTP status code; body goes to $BODY
BODY=""
req() {
  local method="$1"; shift
  local url="$1"; shift
  local extra=("$@")

  local auth_header=()
  [[ -n "$API_KEY" ]] && auth_header=(-H "Authorization: Bearer $API_KEY")

  local tmp; tmp=$(mktemp)
  local status
  status=$(curl -s -o "$tmp" -w "%{http_code}" -X "$method" "${auth_header[@]}" "${extra[@]}" "$url") || true
  BODY=$(cat "$tmp"); rm -f "$tmp"
  echo "$status"
}

assert_status() {
  local label="$1" expected="$2" actual="$3"
  if [[ "$actual" == "$expected" ]]; then
    pass "$label (HTTP $actual)"
  else
    fail "$label — expected HTTP $expected, got $actual"
    info "Body: $BODY"
  fi
}

assert_field() {
  local label="$1" field="$2" expected="$3"
  local value; value=$(echo "$BODY" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d$field)" 2>/dev/null || echo "__MISSING__")
  if [[ "$value" == "$expected" ]]; then
    pass "$label — $field = $expected"
  else
    fail "$label — expected $field='$expected', got '$value'"
    info "Body: $BODY"
  fi
}

has_field() {
  local label="$1" field="$2"
  local value; value=$(echo "$BODY" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d$field)" 2>/dev/null || echo "__MISSING__")
  if [[ "$value" != "__MISSING__" && "$value" != "None" ]]; then
    pass "$label — field $field present ($value)"
  else
    fail "$label — field $field missing or null"
    info "Body: $BODY"
  fi
}

# ── minimal test PDF (just enough for multer to accept) ───────
TEST_PDF=$(mktemp /tmp/test-XXXX.pdf)
printf '%%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\nxref\n0 4\n0000000000 65535 f \ntrailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n190\n%%%%EOF' > "$TEST_PDF"

cleanup() { rm -f "$TEST_PDF"; }
trap cleanup EXIT

# ─────────────────────────────────────────────────────────────
echo -e "\n${BOLD}spec-book-reader API smoke tests${NC}"
echo "Base URL : $BASE_URL"
echo "API Key  : ${API_KEY:-(not set — guard disabled)}"
echo "Test User: $TEST_USER"

# ══════════════════════════════════════════════════════════════
section "Server reachability"
# ══════════════════════════════════════════════════════════════
status=$(req GET "$BASE_URL/api" || echo "000")
if [[ "$status" != "000" ]]; then
  pass "Server responding (HTTP $status)"
else
  fail "Server not reachable at $BASE_URL — start with: npm run start:dev"
  echo -e "\n${RED}Aborted — server must be running.${NC}"
  exit 1
fi

# ══════════════════════════════════════════════════════════════
section "Auth — ApiKeyGuard"
# ══════════════════════════════════════════════════════════════
if [[ -n "$API_KEY" ]]; then
  status=$(req GET "$BASE_URL/api/v1/files?user_id=x" -H "Authorization: Bearer WRONG_KEY")
  assert_status "Wrong API key → 403" "403" "$status"

  status=$(req GET "$BASE_URL/api/v1/files?user_id=x")
  assert_status "Missing auth header → 403" "403" "$status"

  status=$(req GET "$BASE_URL/api/v1/files?user_id=x" -H "Authorization: Bearer $API_KEY")
  assert_status "Valid API key → passes guard" "200" "$status"
else
  info "AGENT_API_KEY not set → guard disabled, skipping auth rejection tests"
  status=$(req GET "$BASE_URL/api/v1/files?user_id=$TEST_USER")
  assert_status "No auth required (guard disabled) → 200" "200" "$status"
fi

# ══════════════════════════════════════════════════════════════
section "POST /api/v1/files — upload"
# ══════════════════════════════════════════════════════════════

# --- missing file ---
status=$(req POST "$BASE_URL/api/v1/files" \
  -F "user_id=$TEST_USER" \
  -F "original_name=test.pdf")
assert_status "Missing file → 400" "400" "$status"

# --- missing user_id ---
status=$(req POST "$BASE_URL/api/v1/files" \
  -F "file=@$TEST_PDF;type=application/pdf" \
  -F "original_name=test.pdf")
assert_status "Missing user_id → 400" "400" "$status"

# --- valid upload ---
status=$(req POST "$BASE_URL/api/v1/files" \
  -F "user_id=$TEST_USER" \
  -F "original_name=test-specbook.pdf" \
  -F "file=@$TEST_PDF;type=application/pdf")
assert_status "Valid upload → 202" "202" "$status"
has_field "Response has file_id" "['file_id']"
has_field "Response has status" "['status']"
has_field "Response has created_at" "['created_at']"
FILE_ID=$(echo "$BODY" | python3 -c "import sys,json; print(json.load(sys.stdin)['file_id'])" 2>/dev/null || echo "")
info "Captured file_id: $FILE_ID"

# --- upload with budget_context ---
BUDGET_CTX='{"budget_id":12345,"default_currency":"USD","available_uom_codes":["EA","LF","SF"]}'
status=$(req POST "$BASE_URL/api/v1/files" \
  -F "user_id=$TEST_USER" \
  -F "original_name=with-context.pdf" \
  -F "file=@$TEST_PDF;type=application/pdf" \
  -F "budget_context=$BUDGET_CTX")
assert_status "Upload with budget_context → 202" "202" "$status"

# --- upload with invalid budget_context JSON (should not crash) ---
status=$(req POST "$BASE_URL/api/v1/files" \
  -F "user_id=$TEST_USER" \
  -F "original_name=bad-ctx.pdf" \
  -F "file=@$TEST_PDF;type=application/pdf" \
  -F "budget_context=NOTJSON{{{")
assert_status "Upload with invalid budget_context JSON → 202 (no crash)" "202" "$status"

# --- user_id sanitisation (special chars stripped) ---
status=$(req POST "$BASE_URL/api/v1/files" \
  -F "user_id=user/../../../etc" \
  -F "original_name=evil.pdf" \
  -F "file=@$TEST_PDF;type=application/pdf")
assert_status "Sanitised user_id → 202 (no path traversal crash)" "202" "$status"

# ══════════════════════════════════════════════════════════════
section "GET /api/v1/files — list"
# ══════════════════════════════════════════════════════════════

status=$(req GET "$BASE_URL/api/v1/files")
assert_status "Missing user_id → 400" "400" "$status"

status=$(req GET "$BASE_URL/api/v1/files?user_id=$TEST_USER")
assert_status "List files → 200" "200" "$status"
assert_field "Response user_id matches" "['user_id']" "$TEST_USER"
has_field "Response has files array" "['files']"

# Check that the file we uploaded appears
if [[ -n "$FILE_ID" ]]; then
  FOUND=$(echo "$BODY" | python3 -c "
import sys, json
d = json.load(sys.stdin)
ids = [f['file_id'] for f in d['files']]
print('yes' if '$FILE_ID' in ids else 'no')
" 2>/dev/null || echo "no")
  if [[ "$FOUND" == "yes" ]]; then
    pass "Uploaded file appears in list"
  else
    fail "Uploaded file NOT found in list (file_id=$FILE_ID)"
    info "Body: $BODY"
  fi
fi

# list for unknown user → empty list (not 404)
status=$(req GET "$BASE_URL/api/v1/files?user_id=__nobody__")
assert_status "Unknown user → 200 empty list" "200" "$status"
FCOUNT=$(echo "$BODY" | python3 -c "import sys,json; print(len(json.load(sys.stdin)['files']))" 2>/dev/null || echo "-1")
if [[ "$FCOUNT" == "0" ]]; then
  pass "Unknown user → files array is empty"
else
  fail "Unknown user → expected 0 files, got $FCOUNT"
fi

# ══════════════════════════════════════════════════════════════
section "GET /api/v1/files/{fileId}/status"
# ══════════════════════════════════════════════════════════════

status=$(req GET "$BASE_URL/api/v1/files/00000000-0000-0000-0000-000000000000/status")
assert_status "Unknown fileId → 404" "404" "$status"

if [[ -n "$FILE_ID" ]]; then
  status=$(req GET "$BASE_URL/api/v1/files/$FILE_ID/status")
  assert_status "Known fileId → 200" "200" "$status"
  has_field "status response has file_id" "['file_id']"
  has_field "status response has status field" "['status']"
  has_field "status response has progress" "['progress']"
  has_field "status response has stage" "['stage']"
  info "Current status: $(echo "$BODY" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['status'], d.get('stage','?'))" 2>/dev/null)"
fi

# ══════════════════════════════════════════════════════════════
section "GET /api/v1/files/{fileId}/result"
# ══════════════════════════════════════════════════════════════

status=$(req GET "$BASE_URL/api/v1/files/00000000-0000-0000-0000-000000000000/result")
assert_status "Unknown fileId → 404" "404" "$status"

if [[ -n "$FILE_ID" ]]; then
  # File is freshly uploaded — should not be completed yet → 409
  status=$(req GET "$BASE_URL/api/v1/files/$FILE_ID/result")
  if [[ "$status" == "409" ]]; then
    pass "Not-completed file → 409 Conflict"
    assert_field "409 body has error key" "['error']" "file_not_ready"
    has_field "409 body has status field" "['status']"
    has_field "409 body has progress" "['progress']"
  elif [[ "$status" == "200" ]]; then
    # Unlikely but orchestrator might be fast
    pass "File already completed → 200 (fast processing)"
    has_field "Result has file_id" "['file_id']"
    has_field "Result has items" "['items']"
    has_field "Result has item_count" "['item_count']"
  else
    fail "Expected 409 or 200, got $status"
    info "Body: $BODY"
  fi
fi

# ══════════════════════════════════════════════════════════════
section "DELETE /api/v1/files/{fileId}"
# ══════════════════════════════════════════════════════════════

# --- upload a file for the alt user to test ownership ---
status=$(req POST "$BASE_URL/api/v1/files" \
  -F "user_id=$ALT_USER" \
  -F "original_name=alt-file.pdf" \
  -F "file=@$TEST_PDF;type=application/pdf")
ALT_FILE_ID=$(echo "$BODY" | python3 -c "import sys,json; print(json.load(sys.stdin)['file_id'])" 2>/dev/null || echo "")

# --- missing X-User-Id header ---
if [[ -n "$ALT_FILE_ID" ]]; then
  status=$(req DELETE "$BASE_URL/api/v1/files/$ALT_FILE_ID")
  assert_status "Missing X-User-Id → 400" "400" "$status"

  # --- wrong user (TEST_USER tries to delete ALT_USER's file) ---
  status=$(req DELETE "$BASE_URL/api/v1/files/$ALT_FILE_ID" -H "X-User-Id: $TEST_USER")
  assert_status "Wrong user → 403 Forbidden" "403" "$status"

  # --- correct owner deletes file ---
  status=$(req DELETE "$BASE_URL/api/v1/files/$ALT_FILE_ID" -H "X-User-Id: $ALT_USER")
  assert_status "Correct owner → 204 No Content" "204" "$status"

  # --- delete again (already gone) → 404 ---
  status=$(req DELETE "$BASE_URL/api/v1/files/$ALT_FILE_ID" -H "X-User-Id: $ALT_USER")
  assert_status "Delete already-deleted → 404" "404" "$status"
fi

# --- delete the main test file ---
if [[ -n "$FILE_ID" ]]; then
  status=$(req DELETE "$BASE_URL/api/v1/files/$FILE_ID" -H "X-User-Id: $TEST_USER")
  assert_status "Clean up test file → 204" "204" "$status"

  # Verify it's gone from list
  status=$(req GET "$BASE_URL/api/v1/files?user_id=$TEST_USER")
  FOUND=$(echo "$BODY" | python3 -c "
import sys, json
d = json.load(sys.stdin)
ids = [f['file_id'] for f in d['files']]
print('yes' if '$FILE_ID' in ids else 'no')
" 2>/dev/null || echo "no")
  if [[ "$FOUND" == "no" ]]; then
    pass "Deleted file no longer appears in list"
  else
    fail "Deleted file still appears in list"
  fi
fi

# ══════════════════════════════════════════════════════════════
section "Result JSON field mapping (§6.1 validation)"
# ══════════════════════════════════════════════════════════════
info "Upload a file and wait for completion to validate extraction field mapping."
info "Use ./scripts/test-ws.ts to monitor real-time progress via WebSocket."
info "Once status=completed, re-run: GET $BASE_URL/api/v1/files/{fileId}/result"
info "Verify fields: description, quantity, uom_code, unit_price, currency_code,"
info "               control_no (≤8 digits), alpha_control_no (≤5 chars),"
info "               lead_time (0-99 numeric string), confidence (0-1)"

# ══════════════════════════════════════════════════════════════
echo ""
echo -e "${BOLD}Results: ${GREEN}$PASS passed${NC} ${BOLD}/ ${RED}$FAIL failed${NC}"
[[ $FAIL -gt 0 ]] && exit 1 || exit 0
