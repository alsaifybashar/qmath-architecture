#!/usr/bin/env bash
# Install a pinned, checksum-verified cfn-guard into $HOME/.local/bin (Linux x86_64 runner).
set -euo pipefail
version="3.1.2"
sha256="e5710bdc5a8f2c9deabadb37578caabd09ad4b3bc372420915cfe1540864c68d"
dest="${HOME}/.local/bin"
tmp="$(mktemp -d)"
curl -fsSL -o "$tmp/cfn-guard.tgz" \
  "https://github.com/aws-cloudformation/cloudformation-guard/releases/download/${version}/cfn-guard-v3-x86_64-ubuntu-latest.tar.gz"
echo "${sha256}  $tmp/cfn-guard.tgz" | sha256sum --check --strict
mkdir -p "$dest"
tar -xzf "$tmp/cfn-guard.tgz" -C "$tmp"
install -m 0755 "$tmp"/cfn-guard-v3-*/cfn-guard "$dest/cfn-guard"
echo "$dest" >> "${GITHUB_PATH:-/dev/null}"
"$dest/cfn-guard" --version
