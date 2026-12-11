#!/usr/bin/env bash
# Stop hook: after a Claude turn, commit and push the work if it is safe to.
# Safe means: on main, something changed, type check + front-end tests pass, no secret-looking file is staged.
# Never force-pushes. Everything is logged to .claude/auto-commit.log (not committed).
set -u
cd "$(dirname "$0")/../.." || exit 0
LOG=.claude/auto-commit.log
log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$LOG"; }

[ "$(git branch --show-current)" = "main" ] || { log "skip: not on main"; exit 0; }
[ -n "$(git status --porcelain)" ] || exit 0

if ! (cd crates/app && npx tsc >/tmp/nf-tsc.out 2>&1 && npx vitest run >/tmp/nf-vitest.out 2>&1); then
  log "skip: type check or tests failing (see /tmp/nf-tsc.out, /tmp/nf-vitest.out)"
  exit 0
fi

git add -A
SECRETS=$(git diff --cached --name-only | grep -Ei '(^|/)\.env(\.|$)|\.key$|\.pem$|(^|/)secrets\.vault$' || true)
if [ -n "$SECRETS" ]; then
  git reset -q
  log "skip: secret-looking files would be committed: $(echo "$SECRETS" | tr '\n' ' ')"
  exit 0
fi

N=$(git diff --cached --name-only | wc -l | tr -d ' ')
[ "$N" -gt 0 ] || exit 0
git commit -q -m "chore: auto-commit after Claude turn ($N files)" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>" >> "$LOG" 2>&1 || { log "commit failed"; exit 0; }
if git push origin main >> "$LOG" 2>&1; then log "committed and pushed ($N files)"; else log "committed ($N files) but push failed"; fi
exit 0
