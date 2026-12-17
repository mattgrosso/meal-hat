// The sign-in hand-off for the iOS shell (ios/, ~/code/tools/ios-shell): the
// pure parts. Google refuses to sign in inside an app's web view, so the
// shell opens /#/native-signin in the system sign-in sheet (real Safari);
// that page signs in with Google and hands Google's tokens back to the shell
// through mealhat://auth, and the shell's page signs in with them.
//
// Nobody reaches that page from the website. It is still at a public address,
// so it hands tokens back only for the shell's owner (by hash, so no address
// is in the bundle): if someone were sent there and signed in, nothing about
// their account leaves the page.

export const SCHEME = 'mealhat';
const OWNERS = [
  'd9392ba2c3157de5f79180ae378a7564f4fe6d9c15de66383ce95bad21b7cadc', // Matt
  '7932be4ca34d794775db7f23224d46519b4750f57c5286934ecfef231f444e9d' // Carrie (2026-12-17)
];

export async function emailHash (email) {
  const bytes = new TextEncoder().encode(String(email || '').trim().toLowerCase());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function isOwner (email, owners = OWNERS) {
  return Boolean(email) && owners.includes(await emailHash(email));
}

/** mealhat://auth#idToken=…&accessToken=… (or #error=…). */
export function handBackUrl ({ idToken, accessToken, error } = {}) {
  const params = new URLSearchParams();
  if (error) params.set('error', error);
  if (idToken) params.set('idToken', idToken);
  if (accessToken) params.set('accessToken', accessToken);
  return `${SCHEME}://auth#${params.toString()}`;
}
