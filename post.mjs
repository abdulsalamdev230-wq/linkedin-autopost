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
const TEST_POST = process.env.TEST_POST || '';
const MAX_POSTS_PER_RUN = Number(process.env.MAX_POSTS_PER_RUN || 2);
// Which branches announce a push. Set to "*" to post every branch.
const BRANCHES = new Set(
  (process.env.BRANCHES || 'main,master').split(',').map(s => s.trim()).filter(Boolean)
);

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

const ghHeaders = { 'User-Agent': 'linkedin-autopost', Accept: 'application/vnd.github+json' };
if (process.env.GH_TOKEN) ghHeaders.Authorization = `Bearer ${process.env.GH_TOKEN}`;

async function fetchEvents() {
  const url = `https://api.github.com/users/${USER}/events/public?per_page=100`;
  const res = await fetch(url, { headers: ghHeaders });
  if (!res.ok) throw new Error(`GitHub events API ${res.status}: ${await res.text()}`);
  return res.json();
}

function branchOf(ev) { return (ev.payload && ev.payload.ref || '').replace('refs/heads/', ''); }

async function recentCommits(repo, branch) {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=3`,
      { headers: ghHeaders }
    );
    if (!res.ok) return [];
    const arr = await res.json();
    if (!Array.isArray(arr)) return [];
    return arr
      .map(c => ((c.commit && c.commit.message) || '').split('\n')[0].trim())
      .filter(Boolean);
  } catch { return []; }
}

async function buildCommentary(ev) {
  const repo = ev.repo.name;
  const repoName = repo.split('/').pop();
  const repoUrl = `https://github.com/${repo}`;

  if (ev.type === 'PushEvent') {
    const branch = branchOf(ev);
    const msgs = (await recentCommits(repo, branch))
      .filter((m, i, a) => a.indexOf(m) === i)
      .slice(0, 3)
      .map(m => `\u2022 ${m.length > 120 ? m.slice(0, 117) + '\u2026' : m}`);
    const head = `\uD83D\uDE80 New update pushed to ${repoName}` +
      (branch && branch !== 'main' && branch !== 'master' ? ` (${branch})` : '');
    return [head, '', ...(msgs.length ? msgs : ['\u2022 Code update']), '', `\uD83D\uDD17 ${repoUrl}`].join('\n');
  }

  if (ev.type === 'CreateEvent' && ev.payload.ref_type === 'repository') {
    const desc = ev.payload.description ? `\n${ev.payload.description}` : '';
    return `\uD83C\uDDEF\uD83C\uDDF02 New project on GitHub: ${repoName}${desc}\n\n\uD83D\uDD17 ${repoUrl}`;
  }
  return null;
}

async function getAccessToken() {
  if (ACCESS_TOKEN_ENV && !REFRESH_TOKEN) return { accessToken: ACCESS_TOKEN_ENV };
  if (!REFRESH_TOKEN) throw new Error('Set either LINKEDIN_ACCESS_TOKEN or LINKEDIN_REFRESH_TOKEN.');
  const body = new URLSearchParams({
    grant_type: 'refresh_token', refresh_token: REFRESH_TOKEN,
    client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
  });
  const res = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`LinkedIn token refresh ${res.status}: ${JSON.stringify(json)}`);
  return { accessToken: json.access_token };
}

async function getMemberUrn(accessToken) {
  if (MEMBER_URN_ENV) return MEMBER_URN_ENV;
  const res = await fetch('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${accessToken}` } });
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
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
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

  // One-off manual test post.
  if (TEST_POST) {
    if (DRY_RUN) { console.log('DRY RUN test post:\n' + TEST_POST); return; }
    const { accessToken } = await getAccessToken();
    const author = await getMemberUrn(accessToken);
    console.log('Posted test ->', await publish(accessToken, author, TEST_POST));
    return;
  }

  const events = await fetchEvents();

  // First ever run: remember the existing history so we do not post months of old activity.
  if (state.initialized !== true) {
    state.postedEventIds = [...new Set([...state.postedEventIds, ...events.map(e => e.id)])].slice(-500);
    state.initialized = true;
    state.updatedAt = new Date().toISOString();
    saveState(state);
    console.log(`Baseline set from ${events.length} existing events. Nothing posted this run.`);
    return;
  }

  const fresh = events.filter(ev => {
    if (state.postedEventIds.includes(ev.id)) return false;
    if (ev.repo && IGNORE_REPOS.has(ev.repo.name)) return false;
    if (ev.type === 'PushEvent') return BRANCHES.has('*') || BRANCHES.has(branchOf(ev));
    if (ev.type === 'CreateEvent' && ev.payload.ref_type === 'repository') return true;
    return false;
  });

  if (fresh.length === 0) { console.log('No new GitHub activity to post.'); return; }

  fresh.reverse(); // oldest first
  const chosen = fresh.slice(0, MAX_POSTS_PER_RUN);

  let accessToken = null, author = null;
  if (!DRY_RUN) {
    ({ accessToken } = await getAccessToken());
    author = await getMemberUrn(accessToken);
  }

  for (const ev of chosen) {
    const text = await buildCommentary(ev);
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

  state.postedEventIds = [...new Set(state.postedEventIds)].slice(-500);
  state.updatedAt = new Date().toISOString();
  saveState(state);
}

main().catch(err => { console.error(err); process.exit(1); });