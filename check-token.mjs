#!/usr/bin/env node
// Warns when the LinkedIn access token is invalid or about to expire.
// LinkedIn self-serve apps get a 60-day access token and no refresh token,
// so the token must be regenerated roughly every 2 months.

import fs from 'node:fs';

const TOKEN = process.env.LINKEDIN_ACCESS_TOKEN;
const REPO = process.env.GITHUB_REPOSITORY;
const GH = process.env.GH_TOKEN;
const TOTAL_DAYS = 60;

function obtainedAt() {
  try { return JSON.parse(fs.readFileSync('token.json', 'utf8')).obtainedAt || null; }
  catch { return null; }
}

async function validToken() {
  if (!TOKEN) return false;
  const r = await fetch('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${TOKEN}` } });
  return r.ok;
}

async function openIssue(title, body) {
  if (!GH || !REPO) { console.log('No GH token/repo; skip issue.'); return; }
  const h = { Authorization: `Bearer ${GH}`, 'User-Agent': 'linkedin-autopost', Accept: 'application/vnd.github+json' };
  const s = await fetch(`https://api.github.com/repos/${REPO}/issues?state=open`, { headers: h });
  const list = await s.json();
  if (Array.isArray(list) && list.some(i => (i.title || '') === title)) { console.log('Issue already open:', title); return; }
  const r = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
    method: 'POST', headers: { ...h, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, body }),
  });
  console.log('Issue creation status:', r.status);
}

const ok = await validToken();
const at = obtainedAt();
let daysLeft = null;
if (at) daysLeft = TOTAL_DAYS - Math.floor((Date.now() - Date.parse(at)) / 86400000);

console.log(`token valid: ${ok}`);
console.log(`obtained at: ${at || 'unknown'}`);
console.log(`days left (approx): ${daysLeft === null ? 'unknown' : daysLeft}`);

const renewBody = [
  'The LinkedIn access token used by the auto-poster needs to be renewed.',
  '',
  'LinkedIn gives self-serve apps a 60-day access token and **no refresh token**, so it must be replaced about every 2 months.',
  '',
  'Renew it like this:',
  '1. Open the LinkedIn app: https://www.linkedin.com/developers/apps',
  '2. Re-run the OAuth flow (locally with `node get-token.mjs`, or re-authorize) to get a new access token.',
  '3. Update the repo secret `LINKEDIN_ACCESS_TOKEN` with the new value.',
  '4. Close this issue.',
].join('\n');

if (!ok) {
  await openIssue('LinkedIn access token is invalid — renew it', renewBody);
} else if (daysLeft !== null && daysLeft <= 7) {
  await openIssue(`LinkedIn access token expires in ~${daysLeft} day(s) — renew it`, renewBody);
} else {
  console.log('Token looks fine.');
}