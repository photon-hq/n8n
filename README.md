# Photon for n8n

Community nodes that connect [n8n](https://n8n.io) to [Photon](https://photon.codes), so workflows and AI agents can send and receive **iMessage**, **WhatsApp Business**, **SMS** and **Telegram** messages.

n8n allows one node and one trigger per community package, so each node has its own package. Each package has its own credential, so you can install them together. You sign in to Photon once per package.

| Package                                                        | Nodes                                                                             | Credential                       | Guide                                                                           |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------- |
| [`@photon-ai/n8n-nodes-imessage`](packages/n8n-nodes-imessage) | **iMessage**, **iMessage Trigger**                                                | **Photon (iMessage) OAuth2 API** | [iMessage](https://photon.codes/docs/beta/integrations/n8n/imessage)            |
| [`@photon-ai/n8n-nodes-whatsapp`](packages/n8n-nodes-whatsapp) | **WhatsApp Business**, **WhatsApp Business Trigger**                              | **Photon (WhatsApp) OAuth2 API** | [WhatsApp Business](https://photon.codes/docs/beta/integrations/n8n/whatsapp)   |
| [`@photon-ai/n8n-nodes-sms`](packages/n8n-nodes-sms)           | **SMS**, **SMS Trigger**                                                          | **Photon (SMS) OAuth2 API**      | [SMS](https://photon.codes/docs/beta/integrations/n8n/sms)                      |
| [`@photon-ai/n8n-nodes-telegram`](packages/n8n-nodes-telegram) | **Telegram (Photon)**, **Telegram (Photon) Trigger**                              | **Photon (Telegram) OAuth2 API** | [Telegram](https://photon.codes/docs/beta/integrations/n8n/telegram)            |
| [`@photon-ai/n8n-nodes-photon`](packages/n8n-nodes-photon)     | **Messaging (Photon)**, **Messaging (Photon) Trigger**: every channel in one node | **Photon OAuth2 API**            | [Messaging (Photon)](https://photon.codes/docs/beta/integrations/n8n/messaging) |

The nodes use the Photon v2 API, so they need a Photon v2 project. Moving workflows from the Photon v1 nodes (`n8n-nodes-imessage` 0.3.x or `n8n-nodes-spectrum`)? See [Migrate from v1](https://photon.codes/docs/beta/integrations/n8n/migrate-from-v1).

## Earlier package names

Before 1.0.0 these packages were published without the `@photon-ai` scope: `n8n-nodes-photon` (0.1.x, with every node in one package, and 2.0.0) and `n8n-nodes-photon-imessage`, `n8n-nodes-photon-whatsapp`, `n8n-nodes-photon-sms` and `n8n-nodes-photon-telegram` (2.0.0). They are no longer updated. Each scoped package declares the same credential type as the unscoped package it replaces, so saved credentials keep working, but n8n won't install the two side by side. To move, see [Coming from an earlier package](packages/n8n-nodes-photon#coming-from-an-earlier-package).

## Repository layout

```
shared/          code every package uses: node factories, API client, webhooks, the OAuth2 credential definition
packages/<name>/ one published package: package.json, README, and its node and trigger
test/            tests for every package (vitest)
docs/            the guides published on photon.codes
scripts/         sync-shared, scan, English check, shrinkwrap
```

Each folder under `packages/` publishes as `@photon-ai/<folder>`. Verified n8n packages can't have runtime dependencies, so `shared/` is not a package. `scripts/sync-shared.mjs` copies `shared/nodes/shared` into each package before it builds, lints or typechecks; the node files import `../shared/...` from that copy. The copies are gitignored: always edit `shared/`. Credentials are committed per package in `packages/*/credentials`; only the OAuth2 definition is shared (`shared/nodes/shared/oauth2Credential.ts`).

## Development

```bash
npm install                                  # on Arch with a newer GCC: CXXFLAGS="-include cstdint" npm install
npm run verify                               # lint, typecheck, tests, community-package scan, English check (what CI runs)
npm run dev -w packages/n8n-nodes-imessage   # n8n with one package loaded, rebuilt on change
```

Tests load `shared/` directly, so they don't need a sync first.

## Release

All packages share one version (also in `shared/package.json`), and one tag publishes every package in the `release.yml` matrix:

1. Bump the version in every `packages/*/package.json` and in `shared/package.json`. `npm version patch --no-git-tag-version` at the private root only bumps the root `package.json`. Instead run `npm version <x.y.z> -ws --no-git-tag-version`, edit `shared/package.json` by hand, then run `npm install` to refresh the lockfile. Merge the bump.
2. From main: `git tag -a v1.2.3 -m v1.2.3 && git push origin v1.2.3`.

CI (`.github/workflows/release.yml`) checks the versions, runs `npm run verify`, and publishes each package with npm trusted publishing and provenance. Each package on npmjs.com must trust this repository's `release.yml`.

### First publish of a new package

A trusted publisher can only be set up once the package exists on npm, and a version number can never be reused. So for each new package (at 1.0.0: all five `@photon-ai/...` packages):

1. Publish a throwaway prerelease by hand, from an npm account that can publish to the `@photon-ai` org. It needs no build, because the throwaway can ship without code. Use `npm pkg set`, not `npm version`: inside a workspace, `npm version` rewrites the root `package-lock.json`.

   ```
   cd packages/<pkg>
   npm pkg set version=0.0.1-stage
   RELEASE_MODE=true npm publish --tag stage --provenance=false --access public
   git checkout -- package.json
   rm -f npm-shrinkwrap.json
   ```

   `RELEASE_MODE` is needed because `prepublishOnly` runs `n8n-node prerelease`, which exits with an error without it. `--provenance=false` is needed because `publishConfig.provenance` is `true`, and a local publish can't make provenance. `--tag stage` is required for a prerelease. npm refuses `0.0.0-stage` for a new package, so use `0.0.1-stage`. On a new package, `latest` may still point at 0.0.1-stage until CI publishes the first release. Check with `npm view <pkg> dist-tags`. Never publish a release version by hand: a hand-published version has no provenance, and CI could then never publish it.

   A new package can take several minutes to show up on the registry (`npm view` answers 404 until then). Publishing the same version again in that time fails with `403 ... You cannot publish using the version`, because the version is already taken. `npm access list packages <your-npm-user>` lists the package as soon as it exists.

2. On npmjs.com, add the trusted publisher: repository `photon-hq/n8n`, workflow `release.yml`. Enable "allow npm publish". Per the npm docs, configurations created after Sep 3, 2026 allow only `npm stage publish` by default, and `release.yml` runs `npm publish`.
3. Push the release tag within 2 days. A new trusted-publisher config expires if no publish succeeds within 2 days.

## License

[MIT](LICENSE)
