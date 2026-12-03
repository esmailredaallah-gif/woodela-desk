const endpoint = 'https://oauth2.googleapis.com/token';
const encoder = new TextEncoder();

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function googleTokenProvider(email, pem, { fetcher = fetch, now = Date.now } = {}) {
  let cached;
  let refresh;
  let key;

  async function issue() {
    const iat = Math.floor(now() / 1000);
    const claims = { iss: email, aud: endpoint, iat, exp: iat + 3600,
      scope: 'https://www.googleapis.com/auth/spreadsheets' };
    const assertion = [{ alg: 'RS256', typ: 'JWT' }, claims]
      .map(value => base64url(encoder.encode(JSON.stringify(value)))).join('.');
    const raw = atob(pem.replace(/-----[^-]+-----|\s/g, ''));
    key ??= await crypto.subtle.importKey('pkcs8', Uint8Array.from(raw, c => c.charCodeAt(0)),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(assertion));
    const response = await fetcher(endpoint, { method: 'POST', body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: assertion + '.' + base64url(new Uint8Array(signature)),
    }) });
    if (!response.ok) throw new Error('Google authentication failed');
    const result = await response.json();
    if (typeof result.access_token !== 'string' || !result.access_token ||
        !Number.isFinite(result.expires_in) || result.expires_in <= 0) throw new Error('Invalid Google token');
    cached = { token: result.access_token, expiresAt: now() + result.expires_in * 1000 };
    return cached.token;
  }

  return async rejectedToken => {
    if (rejectedToken && cached?.token === rejectedToken) cached = undefined;
    if (cached && cached.expiresAt - now() > 60000) return cached.token;
    refresh ??= issue().finally(() => { refresh = undefined; });
    return refresh;
  };
}
