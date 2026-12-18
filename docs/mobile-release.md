# Release procedure

## Workflows

- [Android](../.github/workflows/mobile-android.yml): signed AAB; publish to Google Play's internal track.
- [iOS](../.github/workflows/mobile-ios.yml): cloud-signed IPA; publish to TestFlight.
- [Desktop](../.github/workflows/desktop-release.yml): installers and executable archives for macOS, Windows, and Linux.
- Push a `v*` tag to publish through these workflows.
- For build artifacts only, use `workflow_dispatch`; leave the mobile `publish` input unchecked. Desktop manual dispatch builds only.

## Repository configuration

- Android secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`.
- iOS secrets: `APPLE_TEAM_ID`, `APPLE_API_ISSUER`, `APPLE_API_KEY_ID`, `APPLE_API_KEY_BASE64`.
- API variables: `MOBILE_API_URL`; desktop uses `DESKTOP_API_URL`, falling back to `MOBILE_API_URL`.
- Set credentials in GitHub Actions secrets, never committed files.

## Before the first mobile upload

- Register `com.fosforescent.app` in each store.
- Android: create and back up the upload keystore; configure the Play service account for internal releases.
- iOS: create the App Store Connect API key with cloud-signing access; keep its `.p8` file secure. The workflow expects the Admin role.
- Complete the store's required app information; if the first Android API upload cannot find the package, upload the AAB manually.

## Release steps

- Update app versions in [tauri.conf.json](../desktop/src-tauri/tauri.conf.json), [Cargo.toml](../desktop/src-tauri/Cargo.toml), and affected package manifests.
- Increase `bundle.android.versionCode` and `bundle.iOS.bundleVersion` for each submission.
- Run relevant build/test checks and commit the release changes.
- Push the intended `v*` tag, or manually dispatch with `publish` enabled for the mobile platform.
- Inspect workflow artifacts and store processing; answer any requested export-compliance questions.
- Promote mobile builds to production explicitly in the store consoles.

## Checks

- Android signing failures must fail the build.
- Use the workflow's icon generation and iOS alpha-removal steps.
- Keep demo login credentials out of production bundles.

## Desktop

- Desktop signing is separate: the workflow does not configure signing credentials. Do not present its output as signed or notarized without adding and verifying signing support.
