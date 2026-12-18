// The creamery's photo of an item on the list (Matt, 2026-12-18: a picture of
// what something is). Looked up by the creamery's item id in the same public
// catalog search the menu Lambda reads (aws-lambda/creamery.js); a row moved
// to the creamery by hand has no id and so no photo. One lookup per item per
// page load; a failure is just no photo.
import { creameryPhotoUrl } from '@/store/creamery';

const APP_ID = 'JMMSNKRPZU';
// The creamery's own public, search-only key (it is in their store's pages).
const SEARCH_KEY = '2210760d93f8d38758c41cb563586f27';
const INDEX = 'prod_SMCLive_Middletown';
const found = new Map();

export function creameryPhoto (id, fetchImpl = fetch) {
  const key = String(id || '');
  if (!/^\d{1,10}$/.test(key)) return Promise.resolve(null);
  if (!found.has(key)) {
    found.set(key, fetchImpl(`https://${APP_ID}-dsn.algolia.net/1/indexes/${INDEX}/query`, {
      method: 'POST',
      headers: { 'X-Algolia-Application-Id': APP_ID, 'X-Algolia-API-Key': SEARCH_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '', filters: `objectID:${key}`, hitsPerPage: 1, attributesToRetrieve: ['ImgPaths'] })
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => creameryPhotoUrl(data?.hits?.[0]?.ImgPaths))
      .catch(() => null)
      .then((url) => { if (!url) found.delete(key); return url; }));
  }
  return found.get(key);
}
