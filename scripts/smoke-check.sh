#!/usr/bin/env bash
# PurpleWave deployment smoke check.
#
# PurpleWave is a client-rendered React app: the served index.html only holds
# <div id="root"> and the entry script, so the sign-in form never appears in
# the raw HTML. This check therefore verifies:
#   1. the page returns HTTP 200 with the PurpleWave title and the React root;
#   2. the entry module script it references returns HTTP 200;
#   3. that bundle contains the sign-in form (login-email / login-password ids).
# Every URL is checked even if an earlier one fails, and all failures are
# reported before exiting non-zero.
#
# This is a static HTTP check only: it does not run a browser, execute the
# bundle, render the page or sign in.
#
# Usage: scripts/smoke-check.sh URL [URL...]
set -uo pipefail

if [ "$#" -eq 0 ]; then
  echo "usage: $0 URL [URL...]" >&2
  exit 2
fi

failures=0
fail() {
  echo "::error::$1"
  failures=$((failures + 1))
}

fetch() { # fetch URL OUTFILE -> prints HTTP status
  # curl already prints 000 on connection failure; ignore its exit code here.
  curl --location --silent --show-error --output "$2" --write-out '%{http_code}' --max-time 30 "$1" || true
}

for url in "$@"; do
  echo "Checking $url"
  html="$(mktemp)"
  status="$(fetch "$url" "$html")"
  if [ "$status" = "000" ]; then
    fail "No HTTP response from $url (connection failed or timed out)"
    rm -f "$html"
    continue
  elif [ "$status" != "200" ]; then
    fail "HTTP $status from $url"
    rm -f "$html"
    continue
  fi

  page_ok=1
  grep -qi '<title>[^<]*PurpleWave' "$html" || { fail "PurpleWave <title> missing from $url"; page_ok=0; }
  grep -qi 'id="root"' "$html" || { fail "React root element missing from $url"; page_ok=0; }

  script_src="$(grep -oiE '<script[^>]*type="module"[^>]*src="[^"]+"' "$html" | head -n 1 | sed -E 's/.*src="([^"]+)".*/\1/')"
  rm -f "$html"
  if [ -z "$script_src" ]; then
    fail "No entry module script found in $url"
    continue
  fi

  case "$script_src" in
    http://*|https://*) script_url="$script_src" ;;
    /*) script_url="$(printf '%s' "$url" | sed -E 's#^(https?://[^/]+).*#\1#')$script_src" ;;
    *) script_url="${url%/}/$script_src" ;;
  esac

  bundle="$(mktemp)"
  status="$(fetch "$script_url" "$bundle")"
  if [ "$status" = "000" ]; then
    fail "No HTTP response from entry script $script_url (connection failed or timed out)"
    rm -f "$bundle"
    continue
  elif [ "$status" != "200" ]; then
    fail "HTTP $status from entry script $script_url"
    rm -f "$bundle"
    continue
  fi
  bundle_ok=1
  grep -q 'login-email' "$bundle" || { fail "Sign-in email field missing from bundle $script_url"; bundle_ok=0; }
  grep -q 'login-password' "$bundle" || { fail "Sign-in password field missing from bundle $script_url"; bundle_ok=0; }
  rm -f "$bundle"

  if [ "$page_ok" -eq 1 ] && [ "$bundle_ok" -eq 1 ]; then
    echo "PASS: $url serves the PurpleWave shell and a bundle with the sign-in form."
  fi
done

if [ "$failures" -gt 0 ]; then
  echo "$failures smoke check failure(s)."
  exit 1
fi
echo "All smoke checks passed."
