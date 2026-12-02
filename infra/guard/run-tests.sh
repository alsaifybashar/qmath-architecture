#!/usr/bin/env bash
# Unit-test the Qmath cfn-guard rules, then check the compliant fixtures validate cleanly.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cfn-guard test --rules-file "$here/qmath.guard" --test-data "$here/tests/qmath-tests.yaml" >/dev/null
echo "cfn-guard rule tests passed"
"$here/validate-cdk-out.sh" "$here/tests/fixtures"
