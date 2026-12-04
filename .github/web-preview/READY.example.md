# OpenDIA web preview acceptance record (EXAMPLE ONLY; not a release approval)

Approval: pending
Tested-commit: 0000000000000000000000000000000000000000
Tested-date: YYYY-MM-DD
Tester: YOUR_NAME
Chromium: pending
Firefox: pending
Desktop: pending
Privacy: pending

Before changing Approval to `approved`, check exactly the Tested-commit in Chromium, Firefox and
the desktop app. In the browser developer tools, check the Network tab for unexpected uploads or
third-party requests, and run `node scripts/check-web-dist.mjs`.

Then copy this file to `.github/web-preview/READY.md`, fill in the real details and commit it on
its own. The "OpenDIA Browser Preview" workflow refuses to publish if source, tests, build files or
workflows changed after the tested commit.
