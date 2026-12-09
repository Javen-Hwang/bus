# Windows TPASS runner

The `python-login.yml` workflow runs on the dedicated `kamalan-tpass-verify`
Windows runner. Pushes and manual runs are read-only. The hourly schedule
(`0 * * * *`, every Taipei hour) logs in, performs a read-only check, then
replenishes missing reservations. GitHub may delay scheduled jobs.

The former JavaScript workflow is disabled. The former Codex heartbeat is
paused. Do not enable a second booking scheduler.

This computer must be awake, online, and signed into Windows. The Windows
task `KamalanBus-GitHubRunner` starts the hidden runner at user logon. It does
not wake the computer. Runner files are in `%LOCALAPPDATA%\KamalanBusRunner`;
the launcher and job guard are in `%LOCALAPPDATA%\KamalanBusRunnerControl`.
Credentials remain in GitHub Actions Secrets and are passed to the job.

The job guard accepts only this repository's main TPASS workflow and
push/manual/schedule events. Never route pull requests to this personal
computer. This guard is not an OS sandbox; only trusted repository writers
should be able to modify the workflow.

To stop booking, disable the Python workflow in GitHub Actions. To stop the
runner, end and disable the Windows task. Manual workflow runs verify login
without submitting tickets. Any failed submission is reconciled against
actual orders before another attempt; errors fail the job without retrying.
