import { createApp } from 'vue';
import App from './App.vue';
import store from './store';
import router from './router';
import { setupSentry } from './sentry';
// Only the Bootstrap partials this app uses — see the file for the list and
// why each is there. Was bootstrap.min.css whole (221KB raw / 30KB gzipped).
import "./assets/scss/bootstrap.scss";
import "./assets/scss/revamp.css"; // the revamp's screens (Tonight, a dinner, What we like)
import "./assets/scss/shell.css"; // only inside the iOS shell on Matt's Duo (every rule behind html.native-shell)
import "bootstrap";
// v-calendar is NOT registered globally any more. It was app.use()'d here, so
// its component set and stylesheet loaded on every visit, while only Draw Meals
// and Show Meals ever render a date picker. Those two pull it in themselves, as
// an async component.
import './registerServiceWorker'
import { trackUsage } from './utils/usage.js'
import { markNativeShell, watchShellColumn } from './utils/houseShell.js';
import './utils/screenPin.js'; // keeps the bug button at the real bottom of the screen (iOS cuts the page short)

// One anonymous ping per open → Bug Desk's Visitors tab (house module).
trackUsage('meal-hat')

// Inside the iOS shell on Matt's Duo (ios/): a no-op everywhere else.
if (markNativeShell()) watchShellColumn();

const app = createApp(App);

// Crash reporting → Sentry → Bug Desk (src/sentry.js). Production builds only.
setupSentry(app, { router });

app.use(store);

app.use(router);

app.mount("#app");