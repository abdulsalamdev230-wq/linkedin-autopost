# LinkedIn Auto-Poster

Automatically posts your new GitHub activity to your LinkedIn profile.

It runs on a schedule in GitHub Actions, reads your recent public GitHub
activity with the GitHub API, and publishes a post to your LinkedIn profile
through the official LinkedIn Posts API (`w_member_social`).

## What it posts

- Every `PushEvent` (a push to any of your public repos), once per push.
- Every `CreateEvent` for a new public repository.

Already-posted events are remembered in `state.json`, so nothing is posted twice.
The profile repo and this repo are ignored by default (see `IGNORE_REPOS`).

## Setup (one time)

### 1. Create a LinkedIn developer app

1. Go to https://www.linkedin.com/developers/apps and click **Create app**.
2. Pick a LinkedIn Page to associate (a personal "Self-employed" page is fine).
3. Open the **Products** tab and request:
   - **Share on LinkedIn**  (gives the `w_member_social` scope)
   - **Sign In with LinkedIn using OpenID Connect**  (gives `openid`, `profile`)
4. Open the **Auth** tab and add this Redirect URL:
   - `http://localhost:8765/callback`
5. Copy the **Client ID** and **Client Secret**.

### 2. Get an access token

On your own computer (Node 18+):

```bat
set LINKEDIN_CLIENT_ID=your_client_id
set LINKEDIN_CLIENT_SECRET=your_client_secret
node get-token.mjs
```

A browser opens, you approve, and the script prints your **access token**
(valid 60 days) and your member URN.

> LinkedIn gives self-serve apps **no refresh token**, so the access token has
> to be replaced every ~60 days. The **LinkedIn Token Check** workflow opens an
> issue here a week before it expires.

### 3. Add repository secrets

Repo -> Settings -> Secrets and variables -> Actions -> New repository secret:

| Secret                     | Value                                             |
| -------------------------- | ------------------------------------------------- |
| `LINKEDIN_CLIENT_ID`       | your LinkedIn app Client ID                       |
| `LINKEDIN_CLIENT_SECRET`   | your LinkedIn app Client Secret                   |
| `LINKEDIN_ACCESS_TOKEN`    | the access token from step 2                      |
| `LINKEDIN_MEMBER_URN`      | your member URN, e.g. `urn:li:person:XXXXXXXX`    |

### 4. Test it

Actions -> **LinkedIn Auto-Poster** -> **Run workflow** -> set `dry_run = true`
first to confirm what it would post, then run again with `dry_run = false`.

## Renewing the token (~every 60 days)

The **LinkedIn Token Check** workflow opens an issue when the token is invalid
or within a week of expiry. To renew:

1. Re-run the OAuth flow (`node get-token.mjs`) to get a new access token.
2. Update the `LINKEDIN_ACCESS_TOKEN` secret.
3. Close the issue.

## Tuning

- **Frequency:** edit the `cron` line in `.github/workflows/linkedin-autopost.yml`.
- **Skip a repo:** add its `owner/name` to the `IGNORE_REPOS` env variable.
- **`LINKEDIN_VERSION`:** a `YYYYMM` API version. Update it if LinkedIn starts
  returning 426 errors.
- **Rate:** `MAX_POSTS_PER_RUN` caps posts per run (default 2).

## Notes

- Only **public** GitHub activity is visible to the GitHub events API.
- Your secrets are encrypted by GitHub; they are never printed in logs.
- `post.mjs` can also be run locally for testing with `DRY_RUN=true`.