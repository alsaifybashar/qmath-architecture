#!/usr/bin/env bash
# Validate a synthesized CDK cloud assembly against infra/guard/qmath.guard.
#   validate-cdk-out.sh [cdk.out-dir]    (default: infra/cdk.out)
# Checks every *.template.json (resource rules) and every manifest.json (region rules),
# including nested stage assemblies. Requires cfn-guard 3.x on PATH.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
rules="$here/qmath.guard"
assembly="${1:-infra/cdk.out}"

if ! command -v cfn-guard >/dev/null; then
  echo "cfn-guard not found on PATH" >&2
  exit 2
fi
if [ ! -d "$assembly" ]; then
  echo "cloud assembly directory not found: $assembly" >&2
  exit 2
fi

mapfile -t files < <(find "$assembly" \( -name '*.template.json' -o -name 'manifest.json' \) -type f | sort)
if [ "${#files[@]}" -eq 0 ]; then
  echo "no templates or manifests under $assembly; did synth run?" >&2
  exit 2
fi

status=0
for f in "${files[@]}"; do
  if ! cfn-guard validate --data "$f" --rules "$rules" --show-summary fail; then
    status=1
  fi
done

if [ "$status" -eq 0 ]; then
  echo "cfn-guard: ${#files[@]} file(s) in $assembly comply with qmath.guard"
fi
exit "$status"
