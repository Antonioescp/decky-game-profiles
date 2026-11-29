# Community catalog

Profiles shared by Decky Game Profiles users. The plugin lists them under **Shared profiles → Community catalog**, the running game's first.

## Adding a profile

- **From the plugin:** *Share profile → Publish to the catalog* opens an issue with the code filled in (needs a GitHub account). The `Catalog` workflow reviews it: if it passes it is published and the issue closed; otherwise the problems are commented and a maintainer decides. Editing the issue with a new code reviews it again.
- **By PR:** add the profile's JSON (what *Save file* writes) as `profiles/<appid>/<name>.json`, lowercase letters, digits and dashes only. `python3 scripts/catalog.py add < file` places it for you.

Votes are the 👍 reactions on a submission's issue; the workflow counts them daily into `votes.json`. For each game and device only the 20 best profiles (by votes, then time measured) are published.

Do not edit `index.json`, `games/` or `votes.json`: the workflow generates them.

## Maintainers

- `catalog-approved`: publish a submission that failed the automatic review.
- `catalog-remove` (on the submission issue): take its profiles out of the catalog.
