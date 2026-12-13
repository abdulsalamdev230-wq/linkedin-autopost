#!/usr/bin/env node
// LinkedIn Auto-Poster
// Turns your new GitHub activity into LinkedIn posts.
// Runs on a schedule in GitHub Actions; remembers what it already posted in state.json.

import fs from 'node:fs';

const USER = process.env.GITHUB_USER || 'abdulsalamdev230-wq';
const CLIENT_ID = process.env.LINKEDIN_CLIENT_ID;
const CLIENT_SECRET = process.env.LINKEDIN_CLIENT_SECRET;
const REFRESH_TOKEN = process.env.LINKEDIN_REFRESH_TOKEN;
const ACCESS_TOKEN_ENV = process.env.LINKEDIN_ACCESS_TOKEN;
const MEMBER_URN_ENV = process.env.LINKEDIN_MEMBER_URN;
const LINKEDIN_VERSION = process.env.LINKEDIN_VERSION || '202610';
const DRY_RUN = String(process.env.DRY_RUN || '').toLowerCase() === 'true';
const MAX_POSTS_PER_RUN = Number(process.env.MAX_POSTS_PER_RUN || 2);

const IGNORE_REPOS = new Set(
  (process.env.IGNORE_REPOS || `${USER}/${USER},${USER}/linkedin-autopost`)
    .split(',').map(s => s.trim()).filter(Boolean)
);

const STATE_FILE = 'state.json';

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch { return {}; }
}
function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
}

const ghHeaders = {
  'User-Agent': 'linkedin-autopost',
  'Accept': 'application/vnd.github+json',
};
if (process.env.GH_TOKEN) ghHeaders.Authorization = `Bearer ${process.env.GH_TOKEN}`;

async function fetchEvents() {
  const url = `https://api.github.com/users/${USER}/events/public?per_page=100`;
  const res = await fetch(url, { headers: ghHeaders });
  if (!res.ok) throw new Error(`GitHub events API ${res.status}: ${await res.text()}`);
  return res.json();
}

function buildCommentary(ev) {
  const repo = ev.repo.name;
  const repoName = repo.split('/').pop();
  const repoUrl = `https://github.com/${repo}`;

  if (ev.type === 'PushEvent') {
    const ref = (ev.payload.ref || '').replace('refs/heads/', '');
    const commits = ev.payload.commits || [];
    const n = commits.length || 1;
    const msgs = commits
      .map(c => (c.message || '').split('\n')[0].trim())
      .filter(Boolean)
      .filter((m, i, a) => a.indexOf(m) === i)
      .slice(0, 3)
      .map(m => `\u2022 ${m.length > 120 ? m.slice(0, 117) + '\u2026' : m}`);
    const head = `\uD83D\uDE80 Pushed ${n} commit${n > 1 ? 's' : ''} to ${repoName}` +
      (ref && ref !== 'main' && ref !== 'master' ? ` (${ref})` : '');
    return [head, '', ...(msgs.length ? msgs : ['\u2022 Code update']), '', `\uD83D\uDD17 ${repoUrl}`].join('\n');
  }

  if (ev.type === 'CreateEvent' && ev.payload.ref_type === 'repository') {
    const desc = ev.payload.description ? `\n${ev.payload.description}` : '';
    return `\uD83C\uDD95 New project on GitHub: ${repoName}${desc}\n\n\uD83D\uDD17 ${repoUrl}`;
  }

  return null;
}

async function getAccessToken() {
  if (ACCESS_TOKEN_ENV && !REFRESH_TOKEN) return { accessToken: ACCESS_TOKEN_ENV };
  if (!REFRESH_TOKEN) throw new Error('No LINKEDIN_REFRESH_TOKEN and no LINKEDIN_ACCESS_TOKEN set.');
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: REFRESH_TOKEN,
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
  });
  const res = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`LinkedIn token refresh ${res.status}: ${JSON.stringify(json)}`);
  return { accessToken: json.access_token };
}

async function getMemberUrn(accessToken) {
  if (MEMBER_URN_ENV) return MEMBER_URN_ENV;
  const res = await fetch('https://api.linkedin.com/v2/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`LinkedIn userinfo ${res.status}: ${JSON.stringify(json)}`);
  return `urn:li:person:${json.sub}`;
}

async function publish(accessToken, author, commentary) {
  const res = await fetch('https://api.linkedin.com/rest/posts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'X-Restli-Protocol-Version': '2.0.0',
      'LinkedIn-Version': LINKEDIN_VERSION,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      author,
      commentary: commentary.slice(0, 2900),
      visibility: 'PUBLIC',
      distribution: {
        feedDistribution: 'MAIN_FEED',
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    }),
  });
  if (!res.ok) throw new Error(`LinkedIn post ${res.status}: ${await res.text()}`);
  return res.headers.get('x-restli-id') || 'ok';
}

async function main() {
  const state = loadState();
  state.postedEventIds = state.postedEventIds || [];

  const events = await fetchEvents();
  const fresh = events.filter(ev => {
    if (state.postedEventIds.includes(ev.id)) return false;
    if (ev.repo && IGNORE_REPOS.has(ev.repo.name)) return false;
    if (ev.type === 'PushEvent') return (ev.payload.commits || []).length > 0;
    if (ev.type === 'CreateEvent' && ev.payload.ref_type === 'repository') return true;
    return false;
  });

  if (fresh.length === 0) {
    console.log('No new GitHub activity to post.');
    return;
  }

  fresh.reverse(); // oldest first
  const chosen = fresh.slice(0, MAX_POSTS_PER_RUN);

  let accessToken = null;
  let author = null;
  if (!DRY_RUN) {
    ({ accessToken } = await getAccessToken());
    author = await getMemberUrn(accessToken);
  }

  for (const ev of chosen) {
    const text = buildCommentary(ev);
    if (!text) continue;
    if (DRY_RUN) {
      console.log(`--- DRY RUN (${ev.type} ${ev.repo.name}) ---\n${text}\n`);
      state.postedEventIds.push(ev.id);
      continue;
    }
    try {
      const id = await publish(accessToken, author, text);
      console.log(`Posted ${ev.type} ${ev.repo.name} -> ${id}`);
      state.postedEventIds.push(ev.id);
    } catch (err) {
      console.error(`Failed ${ev.id} (${ev.repo.name}): ${err.message}`);
    }
  }

  state.postedEventIds = state.postedEventIds.slice(-500);
  state.updatedAt = new Date().toISOString();
  saveState(state);
}

main().catch(err => { console.error(err); process.exit(1); });