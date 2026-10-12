# OpenDIA web preview acceptance record (EXAMPLE ONLY; not a release approval)

Approval: pending
Tested-commit: 0000000000000000000000000000000000000000
Tested-date: YYYY-MM-DD
Tester: YOUR_NAME
Chromium: pending
Firefox: pending
Desktop: pending
Privacy: pending

Before changing Approval to `approved`, validate exactly the Tested-commit in a normal
Chromium browser, Firefox, and Tauri desktop. Review browser developer-tools Network
for unexpected uploads or third-party requests, and run the static bundle scanner.

After testing, copy this file to `docs/WEB_PREVIEW_READY.md`, fill in the real details,
and commit it separately. The deployment workflow refuses publication if frontend,
workflow, test, build, or source code changed after the tested commit.

This release acceptance file is different from the rolling OpenDIA project handoff.
