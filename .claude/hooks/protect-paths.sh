#!/usr/bin/env bash
# PreToolUse hook for Edit/Write/MultiEdit/NotebookEdit: refuses changes that CLAUDE.md §1, §2.4 and §6 forbid.
set -euo pipefail

input=$(cat)
file=$(jq -r '.tool_input.file_path // .tool_input.notebook_path // empty' <<<"$input")
[ -z "$file" ] && exit 0

root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"
case "$file" in
  "$root"/*) rel="${file#"$root"/}" ;;
  /*) exit 0 ;;
  *) rel="$file" ;;
esac

deny() { echo "Blocked by .claude/hooks/protect-paths.sh: $1" >&2; exit 2; }

case "$rel" in
  SRS.md)
    deny "SRS.md belongs to the product owner. Propose the change as a diff in your reply instead (CLAUDE.md §6)." ;;
  docs/architecture/adr/ADR-*.md)
    if [ -f "$root/$rel" ] && grep -Eq '^\- \*\*Status:\*\* (Accepted|Superseded)' "$root/$rel"; then
      deny "$rel is Accepted or Superseded and is never edited. Add a new ADR that supersedes it (CLAUDE.md §1.5, adr/README.md)."
    fi ;;
  supabase/migrations/*.sql)
    if git -C "$root" cat-file -e "origin/main:$rel" 2>/dev/null; then
      deny "$rel is already on main. Migrations are never edited after they reach main; add a new migration (CLAUDE.md §2.4)."
    fi ;;
esac
exit 0
