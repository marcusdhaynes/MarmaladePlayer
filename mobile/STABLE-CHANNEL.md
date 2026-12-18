# Separate stable channel draft
Uses package app.marmaladeplayer.mobile.stable so the old catalog preview and
its data remain untouched. Do not uninstall the old app. Some settings may
need manual re-selection; no migration of private local app state is implied.
The stable wrapper does not register the existing package's deep links, install
other APKs, modify user settings or deploy. No installer permission is added.

Push checks build two debug fixtures with a temporary shared certificate, test
a conventional Android 16 ADB replacement and verify synthetic private data
retention. This is not no-tap or physical-playback qualification. A stable
candidate would require a durable separately provisioned signing input only in
the protected manual signing job, verify its pinned certificate, and be staged
as an Actions artifact, never deployed. Draft workflow dispatch availability
requires explicit project adoption. No signing environment was changed.
