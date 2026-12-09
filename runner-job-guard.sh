#!/bin/sh
set -eu
test "${GITHUB_REPOSITORY:-}" = 'Javen-Hwang/bus'
test "${GITHUB_REF:-}" = 'refs/heads/main'
test "${GITHUB_WORKFLOW_REF:-}" = 'Javen-Hwang/bus/.github/workflows/python-login.yml@refs/heads/main'
case "${GITHUB_EVENT_NAME:-}" in
  push|workflow_dispatch|schedule) ;;
  *) echo 'Runner rejected an unapproved event'; exit 1 ;;
esac
echo 'Runner accepted the approved TPASS main workflow'
