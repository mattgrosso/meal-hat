<template>
  <div class="household-screen">
    <Header headerText="Settings"/>
    <div class="rv-body">
      <p class="rv-lead" data-testid="screen-purpose">Who shares this household, this phone's notifications, the hallway mirror, and signing out.</p>
      <!-- Arrived on an invite link. -->
      <p v-if="joining" class="rv-note" role="status">Joining…</p>
      <p v-if="joinError" class="rv-problem" role="alert">{{ joinError }}</p>

      <h2 class="rv-label">Who's in</h2>
      <ul class="rv-plain household-people" data-testid="household-people">
        <li v-for="person in people" :key="person.uid">
          <span>{{ person.label }}<span v-if="person.isSelf" class="rv-muted"> (you)</span></span>
          <button v-if="!person.isSelf && !person.wall" type="button" class="rv-link household-remove" :disabled="removing === person.uid" @click="remove(person)">{{ removing === person.uid ? 'Removing…' : 'Remove' }}</button>
        </li>
      </ul>
      <p v-if="memberError" class="rv-problem" role="alert">{{ memberError }}</p>
      <button type="button" class="rv-pill household-invite" data-testid="household-invite" @click="invite"><i class="bi bi-person-plus" aria-hidden="true"/> Invite someone</button>
      <p v-if="inviteNote" class="rv-muted">{{ inviteNote }}</p>

      <h2 class="rv-label">On this phone</h2>
      <router-link to="/notifications" class="rv-row"><span><i class="bi bi-bell" aria-hidden="true"/> Notifications</span><i class="bi bi-chevron-right rv-muted" aria-hidden="true"/></router-link>

      <h2 class="rv-label">The hallway mirror</h2>
      <p v-if="mirrorOn" class="rv-muted">On. It shows how many dinners are in the house and a few you could make, kept up to date every 15 minutes.</p>
      <template v-else>
        <p class="rv-muted">Off. Turn it on to show tonight's dinners on the Magic Mirror.</p>
        <button type="button" class="rv-pill" :disabled="enablingMirror" @click="enableMirror">{{ enablingMirror ? 'Turning on…' : 'Turn on' }}</button>
      </template>
      <details v-if="mirrorOn" class="rv-more">
        <summary>The mirror's address</summary>
        <input class="household-url" readonly :value="mirrorUrl" @focus="$event.target.select()">
      </details>

      <h2 class="rv-label">Account</h2>
      <p class="rv-muted household-account">Signed in as {{ email }}</p>
      <button type="button" class="rv-pill household-signout" @click="signOut">Sign out</button>
    </div>
  </div>
</template>

<script>
// The household (2026-12-16, the refresh). Was "Meal hats": a list of hats
// to switch between, create and delete, from when a hat was a collection of
// meals to draw. Matt: "the concept of a hat is sort of no longer a thing."
// What is left of it is a household: who's in it, inviting someone, this
// phone's notifications, the mirror, and signing out.
//
// Invite links still look like /meal-hats/<household>?code=<code> (so links
// already sent keep working) and land here: join, switch to it, go to Tonight.
import Header from '@/components/Header.vue';

export default {
  name: 'Household',
  components: { Header },
  data () {
    return { members: [], memberError: null, removing: null, inviteNote: '', joining: false, joinError: null, enablingMirror: false };
  },
  computed: {
    hat () { return this.$store.state.databaseTopKey; },
    email () { return this.$store.state.userEmail; },
    people () {
      return this.members.map((member) => ({
        ...member,
        wall: member.uid === 'kitchen-wall',
        label: member.uid === 'kitchen-wall' ? 'The kitchen tablet' : (member.email || 'Someone')
      }));
    },
    mirrorOn () { return Boolean(this.$store.state.mirrorFeedKey); },
    mirrorUrl () { return this.$store.getters.mirrorFeedUrl; }
  },
  watch: {
    hat: { immediate: true, handler () { this.loadMembers(); } }
  },
  async mounted () {
    const shared = this.$route.params.sharedMealHatName;
    const code = this.$route.query.code;
    if (!shared) return;
    this.joining = true;
    try {
      if (code) await this.$store.dispatch('joinHatWithCode', { hatName: shared, code });
      const list = [...new Set([...(this.$store.state.mealHatsList || []), shared])];
      this.$store.commit('setMealHatsList', list);
      this.$store.dispatch('updateUserDBValue', { path: 'meal-hats-list', value: list });
      this.$store.dispatch('switchDatabase', shared);
      this.$router.replace('/');
    } catch {
      this.joinError = 'That invite link is not valid any more. Ask for a fresh one.';
    } finally {
      this.joining = false;
    }
  },
  methods: {
    async loadMembers () {
      if (!this.hat) return;
      this.members = await this.$store.dispatch('getHatMembers', this.hat);
    },
    async remove (person) {
      this.memberError = null;
      this.removing = person.uid;
      try {
        await this.$store.dispatch('removeHatMember', { hatName: this.hat, uid: person.uid });
        this.members = this.members.filter((m) => m.uid !== person.uid);
      } catch (error) {
        this.memberError = error.message || 'Could not remove them.';
      } finally {
        this.removing = null;
      }
    },
    async invite () {
      const code = await this.$store.dispatch('getHatJoinCode', this.hat);
      const url = `${window.location.origin}/#/meal-hats/${this.hat}${code ? `?code=${encodeURIComponent(code)}` : ''}`;
      if (navigator.share) {
        try { await navigator.share({ title: 'Suppergood', text: 'Join our household on Suppergood', url }); } catch { /* they closed the sheet */ }
      } else {
        try { await navigator.clipboard.writeText(url); this.inviteNote = 'Invite link copied. Send it to them.'; } catch { this.inviteNote = url; }
      }
    },
    async enableMirror () {
      this.enablingMirror = true;
      try {
        await this.$store.dispatch('ensureMirrorFeedKey');
      } finally {
        this.enablingMirror = false;
      }
    },
    signOut () {
      this.$store.dispatch('logout');
      this.$router.push('/login');
    }
  }
};
</script>

<style scoped>
.household-people li { align-items: center; min-height: 48px; }
.household-remove { min-height: 40px; padding: 0 0.3rem; color: #b02a37; }
.household-invite, .household-signout { margin-top: 0.6rem; flex: none; width: 100%; }
.household-account { margin: 0; }
.household-url { width: 100%; min-height: 44px; margin-top: 0.4rem; padding: 0 0.6rem; border: 2px solid #dee2e6; border-radius: 0.5rem; font: inherit; font-size: 0.85rem; }
</style>
