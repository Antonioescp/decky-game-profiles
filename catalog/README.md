# Community catalog

Profiles shared by Decky Game Profiles users. The plugin lists them under **Shared profiles → Community catalog**, the running game's first.

## Adding a profile

- **From the plugin:** *Share profile → Publish to the catalog*. With GitHub connected in the plugin's settings, it submits from the device; otherwise it opens the issue form in the browser with the code filled in. The `Catalog` workflow reviews it: if it passes it is published and the issue closed; otherwise the problems are commented and a maintainer decides. Editing the issue with a new code reviews it again.
- **By PR:** add the profile's JSON (what *Save file* writes) as `profiles/<appid>/<name>.json`, lowercase letters, digits and dashes only. `python3 scripts/catalog.py add < file` places it for you.

Votes are the 👍 and 👎 reactions on a submission's issue; every 6 hours the workflow writes each score (👍 minus 👎) into `votes.json`. For each game and device only the 20 best profiles (by votes, then time measured) are published.

Do not edit `index.json`, `games/` or `votes.json`: the workflow generates them.

## Maintainers

- `catalog-approved`: publish a submission that failed the automatic review.
- `catalog-remove` (on the submission issue): take its profiles out of the catalog.

## GitHub sign-in (maintainer setup)

The plugin signs users in with GitHub's device flow through a GitHub App whose only permission is issues on this repository. To set it up:

1. *GitHub → Settings → Developer settings → GitHub Apps → New GitHub App*:
   - **Name:** for example *Decky Game Profiles Catalog*.
   - **Homepage URL:** this repository.
   - **Callback URL:** leave empty.
   - **Expire user authorization tokens:** on (the default). Tokens last hours, and the plugin renews them with the refresh token.
   - **Enable Device Flow:** on.
   - **Webhook:** uncheck *Active*.
   - **Repository permissions:** *Issues: Read and write*. Leave everything else at *No access*; *Metadata: Read* is added automatically.
   - **Where can this GitHub App be installed:** *Only on this account*.
2. *Install App* → *Only select repositories* → this repository.
3. Do not generate a client secret or a private key: the device flow does not use them.
4. Copy the app's **Client ID** (not a secret) into `GITHUB_APP_CLIENT_ID` in `src/github.ts` and release the plugin.

Each user's token can only read and create issues where the app is installed. Users can revoke it in *GitHub → Settings → Applications*, and *Disconnect GitHub* in the plugin deletes it from the device.
