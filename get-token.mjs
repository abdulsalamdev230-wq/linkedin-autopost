#!/usr/bin/env node
// Local helper: run the LinkedIn OAuth 2.0 (3-legged) flow ONCE and print
// your access token and refresh token. Run it on your own computer.
//
//   1) In your LinkedIn app -> Auth tab, add this Redirect URL:
//        http://localhost:8765/callback
//   2) Set your app credentials and run:
//        set LINKEDIN_CLIENT_ID=xxxxxxxx
//        set LINKEDIN_CLIENT_SECRET=yyyyyyyy
//        node get-token.mjs
//   3) Copy the refresh_token into the GitHub secret LINKEDIN_REFRESH_TOKEN.

import http from 'node:http';
import { exec } from 'node:child_process';

const CLIENT_ID = process.env.LINKEDIN_CLIENT_ID;
const CLIENT_SECRET = process.env.LINKEDIN_CLIENT_SECRET;
const PORT = Number(process.env.PORT || 8765);
const REDIRECT = `http://localhost:${PORT}/callback`;
const SCOPES = 'openid profile w_member_social';
const STATE = Math.random().toString(36).slice(2);

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('Set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET first.');
  process.exit(1);
}

const authUrl = 'https://www.linkedin.com/oauth/v2/authorization?' + new URLSearchParams({
  response_type: 'code',
  client_id: CLIENT_ID,
  redirect_uri: REDIRECT,
  scope: SCOPES,
  state: STATE,
}).toString();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname !== '/callback') { res.writeHead(404); res.end('Not found'); return; }

  const code = url.searchParams.get('code');
  const returnedState = url.searchParams.get('state');
  const error = url.searchParams.get('error');
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<h2>Done. You can close this tab and go back to the terminal.</h2>');

  if (error) { console.error('Authorization error:', error, url.searchParams.get('error_description') || ''); server.close(); return; }
  if (returnedState !== STATE) { console.error('State mismatch (possible CSRF).'); server.close(); return; }
  if (!code) { console.error('No code returned.'); server.close(); return; }

  try {
    const tokenRes = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
      }),
    });
    const token = await tokenRes.json();
    if (!tokenRes.ok) throw new Error(JSON.stringify(token));

    console.log('\n===== LINKEDIN TOKENS =====');
    console.log('access_token :', token.access_token);
    console.log('expires_in   :', token.expires_in, 'seconds');
    console.log('refresh_token:', token.refresh_token || '(none returned)');
    console.log('scope        :', token.scope);
    console.log('\nSave refresh_token as GitHub secret LINKEDIN_REFRESH_TOKEN.');

    const infoRes = await fetch('https://api.linkedin.com/v2/userinfo', {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    const info = await infoRes.json();
    if (info && info.sub) console.log('member_urn   : urn:li:person:' + info.sub);
  } catch (err) {
    console.error('Token exchange failed:', err.message);
  } finally {
    server.close();
    setTimeout(() => process.exit(0), 200);
  }
});

server.listen(PORT, () => {
  console.log('Opening LinkedIn login in your browser...');
  console.log('If it does not open, visit:\n' + authUrl + '\n');
  const cmd = process.platform === 'win32' ? `start "" "${authUrl}"`
    : process.platform === 'darwin' ? `open "${authUrl}"` : `xdg-open "${authUrl}"`;
  exec(cmd);
  console.log(`Waiting for the redirect on ${REDIRECT} ...`);
});