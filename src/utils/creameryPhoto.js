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

/** The creamery's own record of an item: { name, size, price, photo }, or null. One lookup per item per page load. */
export function creameryItem (id, fetchImpl = fetch) {
  const key = String(id || '');
  if (!/^\d{1,10}$/.test(key)) return Promise.resolve(null);
  if (!found.has(key)) {
    found.set(key, fetchImpl(`https://${APP_ID}-dsn.algolia.net/1/indexes/${INDEX}/query`, {
      method: 'POST',
      headers: { 'X-Algolia-Application-Id': APP_ID, 'X-Algolia-API-Key': SEARCH_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '', filters: `objectID:${key}`, hitsPerPage: 1, attributesToRetrieve: ['ImgPaths', 'Name', 'Measurement', 'Price'] })
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        const hit = data?.hits?.[0];
        if (!hit) return null;
        return { name: String(hit.Name || '').replace(/\s+/g, ' ').trim(), size: String(hit.Measurement || '').replace(/\.00\b/, '').trim(), price: Number(hit.Price) || 0, photo: creameryPhotoUrl(hit.ImgPaths) };
      })
      .catch(() => null)
      .then((item) => { if (!item) found.delete(key); return item; }));
  }
  return found.get(key);
}

const byName = new Map();
/**
 * The creamery's id for a food that is named exactly as the creamery names it
 * (the menu does that; a row can still arrive with no id). Null when nothing
 * there has that name. One lookup per name per page load.
 */
export function creameryIdForName (name, fetchImpl = fetch) {
  const key = String(name || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (key.length < 3) return Promise.resolve(null);
  if (!byName.has(key)) {
    byName.set(key, fetchImpl(`https://${APP_ID}-dsn.algolia.net/1/indexes/${INDEX}/query`, {
      method: 'POST',
      headers: { 'X-Algolia-Application-Id': APP_ID, 'X-Algolia-API-Key': SEARCH_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: key, hitsPerPage: 8, attributesToRetrieve: ['ID', 'Name'] })
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        const hit = (data?.hits || []).find((h) => String(h.Name || '').replace(/\s+/g, ' ').trim().toLowerCase() === key);
        return hit?.ID ? String(hit.ID) : null;
      })
      .catch(() => null));
  }
  return byName.get(key);
}

export const creameryPhoto = (id, fetchImpl = fetch) => creameryItem(id, fetchImpl).then((item) => item?.photo || null);
