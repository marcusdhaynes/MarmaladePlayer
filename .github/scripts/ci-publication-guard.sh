#!/usr/bin/env bash
# CI-only fail-closed check immediately before automatic production publication.
set -euo pipefail
if [[ "${GITHUB_REF:-}" != refs/heads/main || ! "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ || ! "${GITHUB_REPOSITORY:-}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
  echo 'Refusing publication: invalid source ref, SHA or repository' >&2
  exit 2
fi
if ! latest="$(timeout --kill-after=5s 30s gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq '.object.sha')"; then
  echo 'Refusing publication: current main revision could not be verified' >&2
  exit 1
fi
if [[ ! "$latest" =~ ^[0-9a-f]{40}$ || "$latest" != "$GITHUB_SHA" ]]; then
  echo 'Refusing publication: stale or invalid main revision' >&2
  exit 1
fi
echo "Publication revision verified: $GITHUB_SHA"
