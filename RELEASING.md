# Releasing

The source lives in the Specimo monorepo (`apps/native/react-native`); this repository is where releases are cut.

1. Bump `version` in the monorepo's `apps/native/react-native/package.json` and copy the package here with
   `scripts/sync-react-native.sh <this checkout>`. Commit to `main`.
2. Tag and push: `git tag v0.1.1 && git push origin main v0.1.1`.
3. The **Release** workflow tests and publishes to npm through trusted publishing (OIDC). No npm token exists;
   each version on npm shows a provenance link back to the exact workflow run and commit.

The workflow runs in the `npm` environment, so releases can require approval in the repository settings.
