// The app's four places, for the phone's tab bar and the Duo's side column.
// Pure, so both draw from one list and a test can hold them together.
export const PLACES = [
  { id: 'tonight', label: 'Tonight', to: '/', icon: 'bi-egg-fried', paths: ['/', '/dinner', '/notifications'] },
  { id: 'shopping', label: 'Shopping', to: '/shopping-list', icon: 'bi-cart3', paths: ['/shopping-list', '/add-groceries'] },
  { id: 'house', label: 'The house', to: '/fridge', icon: 'bi-house-door', paths: ['/fridge'] },
  { id: 'likes', label: 'What we like', to: '/likes', icon: 'bi-heart', paths: ['/likes', '/add-meal'] }
];

/** Which place a path belongs to, or null (the hats screen, sign-in). */
export function placeFor (path) {
  const at = String(path || '/');
  const found = PLACES.find((place) => place.paths.some((p) => (p === '/' ? at === '/' : at === p || at.startsWith(`${p}/`))));
  return found ? found.id : null;
}
