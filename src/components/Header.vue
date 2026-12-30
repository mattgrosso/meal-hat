<template>
  <div class="header col-12">
    <h1>{{headerText}}</h1>
    <!-- The household and account (the tab bar is the way home now). -->
    <button type="button" class="header__household" aria-label="Settings" @click="$router.push('/meal-hats')"><i class="bi bi-gear-fill" aria-hidden="true"/></button>
    <span class="build-stamp" role="button" title="Tap to reload" @click="reloadApp">{{ refreshing ? 'reloading…' : buildStamp }}</span>
  </div>
  <!-- What a notification was about, under every screen's header (store/inbox.js). -->
  <NoticeStrip/>
</template>

<script>
import { buildStamp, forceRefresh } from '../utils/buildStamp.js';
import NoticeStrip from './NoticeStrip.vue';

export default {
  components: { NoticeStrip },
  props: {
    headerText: {
      type: String,
      required: true
    }
  },
  data () {
    return { refreshing: false };
  },
  computed: {
    // The house build stamp — "v1.14.0 · built Aug 22, 8:15 AM". Was the bare
    // version number; the version alone can't tell you whether the app in
    // front of you picked up the deploy you just did.
    buildStamp () {
      return buildStamp();
    },
  },
  methods: {
    // The stamp is the reload button: an installed PWA has no other one.
    reloadApp () {
      this.refreshing = true;
      forceRefresh();
    }
  },
};
</script>

<style lang="scss">
  .header {
    background: #274C77;
    color: white;
    cursor: pointer;
    /* iOS 26+ paints a Liquid Glass blur band over the top edge of an
       installed web app, regardless of the 'black' status-bar style. The
       title and icon used to sit ~8px from pixel 0, i.e. inside that band.
       The header grows by the band clearance, and because h1/img are absolutely
       positioned they resolve against the PADDING box — padding alone would
       not move them, so each carries the clearance too. The +45/+8/+9 keep
       the original relationship between title, icon and the room reserved
       below them; only the starting point moved. */
    /* The refresh (2026-12-16): just the title. Who is signed in and which
       household lives on the Household screen now. */
    padding: calc(var(--band-top) + 64px) 1rem 0;
    position: relative;

    h1 {
      font-size: 2.5rem;
      font-family: "Playfair Display", serif;
      margin: 0;
      text-align: center;
      position: absolute;
      top: calc(var(--band-top) + 8px);
      left: 16px;
    }

    .header__household {
      position: absolute;
      top: calc(var(--band-top) + 10px);
      right: 10px;
      width: 48px;
      height: 48px;
      border: 0;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.14);
      color: #fff;
      font-size: 1.35rem;
    }

    .header__household:active {
      background: rgba(255, 255, 255, 0.28);
    }

    .user-and-hat {
      display: flex;
      justify-content: space-between;
      position: absolute;
      bottom: 6px;
      left: 0;

      p {
        font-size: 0.75rem;
        margin: 0;
        padding: 0.25rem;

        &:first-child {
          padding-left: 1rem;
          text-align: left;
        }

        &:last-child {
          padding-right: 1rem;
          text-align: right;
          text-decoration: underline;
        }
      }
    }

    // The house build stamp: present, readable, never competing for
    // attention. Same corner the bare version number used to sit in, but it
    // is a longer string now — line-height 1 and top 1px keep its 8px box
    // clear of the icon below it (top: 9px), and nowrap keeps it on one line
    // at phone width rather than wrapping under the icon.
    .build-stamp {
      font-family: "Roboto Condensed", sans-serif;
      font-size: 0.5rem;
      font-variant-numeric: tabular-nums;
      line-height: 1;
      opacity: 0.85;
      position: absolute;
      right: 3px;
      /* Below the pinned strip (App.vue), which would cover it at 1px. */
      top: calc(var(--band-top) + 1px);
      white-space: nowrap;
    }
  }
</style>