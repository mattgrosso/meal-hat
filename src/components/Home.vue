<template>
  <div class="home">
    <Header headerText="Meal Hat" data-step="5"/>
    <div class="home-body p-3">
      <!-- A hat that refused this account (exists, not a member). initializeDB
           stops instead of loading an empty app, and has already moved them
           back to their own hat when it can - this says what happened. -->
      <div v-if="deniedHat" class="card denied-hat mb-3 text-start">
        <div class="card-body">
          <p class="mb-2">
            <strong>{{ deniedHat }}</strong> is a hat this account isn't a member of,
            so it can't be opened. You're signed in as <strong>{{ userEmail }}</strong>.
          </p>
          <p class="mb-2">
            To join it, ask someone in that hat to send you its share link.
          </p>
          <p v-if="!onDeniedHat" class="mb-2">You're on your own hat now.</p>
          <button v-if="onDeniedHat" type="button" class="btn btn-sm btn-primary" @click="signInAgain">
            Sign in with a different account
          </button>
          <button v-else type="button" class="btn btn-sm btn-secondary" @click="dismissDenied">
            OK
          </button>
        </div>
      </div>
      <!-- The revamp (2026-12-16): the two things to know at a glance come
           first. What is for dinner tonight (the kitchen screens, the same
           ones the wall tablet shows, for whoever is cooking), and the menu:
           how many dinners the house holds and what to buy. Both need the
           fridge. -->
      <a v-if="hasFridge" href="/cook/#/kitchen" class="btn btn-primary btn-lg w-100 mb-3 tonight-link" data-testid="tonight-link">
        Tonight's dinner
      </a>
      <MenuCard v-if="hasFridge"/>
      <div class="btn-group" role="group" aria-label="Button group with nested dropdown">
        <router-link
          to="/add-meal"
          class="btn btn-tertiary"
          data-step="1"
        >
          Add Meal
        </router-link>
        <router-link
          to="/show-meals"
          class="btn btn-secondary"
          data-step="2"
        >
          Show Meals In The Hat
        </router-link>
        <router-link
          to="/draw-meals"
          class="btn btn-primary"
          data-step="3"
        >
          Draw Meals
        </router-link>
      </div>
      <!-- The fridge button appears only for a hat that HAS a fridge.
           `fridgeKeyForHat` is null for the other twelve accounts, and a button
           that lands them on the NOT-CONNECTED screen would turn an opt-in
           feature into a broken one. -->
      <div class="btn-group mt-2" role="group">
        <router-link
          to="/shopping-list"
          class="btn btn-success"
          data-step="4"
        >
          Shopping List
        </router-link>
        <router-link
          v-if="hasFridge"
          to="/fridge"
          class="btn btn-secondary"
          data-step="7"
        >
          Fridge
        </router-link>
        <!-- The cooking course (the enjoy-cooking repo) is its own app on the
             same Firebase project, deployed into this site at /cook/ — same
             origin, so it opens inside the installed app and shares the
             sign-in. It follows the same hat, so any member can use it — no
             gate like the fridge's. A plain link, not a router-link: it's
             another app. -->
        <a
          href="/cook/"
          class="btn btn-primary"
        >
          Learn to Cook
        </a>
      </div>
      <DrawnMealSchedule />
    </div>
    <span class="start-tour-button" @click="this.startTour()" data-step="6">
      <i class="bi bi-question-circle"/>
    </span>
  </div>
</template>

<script>
// Shepherd is loaded ON DEMAND, inside startTour().
//
// It was a static import here and in five other components, so the tour library
// and its stylesheet were downloaded by every visit — to power a "?" button most
// visits never press.
import Header from '@/components/Header.vue';
import DrawnMealSchedule from '@/components/DrawnMealSchedule.vue';
import MenuCard from '@/components/MenuCard.vue';

export default {
  name: 'Home',
  components: {
    Header,
    DrawnMealSchedule,
    MenuCard
  },
  watch: {
    showTutorial (newVal) {
      if (newVal === true) {
        this.startTour();
      }
    }
  },
  computed: {
    showTutorial () {
      return this.$store.state.showTutorial;
    },
    // The hat's fridgeKey pointer, which only its members can read. Null is the
    // normal answer — most hats have no fridge.
    hasFridge () {
      return Boolean(this.$store.state.fridgeKeyForHat);
    },
    deniedHat () {
      return this.$store.state.deniedHat;
    },
    userEmail () {
      return this.$store.state.userEmail;
    },
    // Still on the hat that refused - only when it is their own, which the
    // app cannot fix from here.
    onDeniedHat () {
      return this.deniedHat === this.$store.state.databaseTopKey;
    }
  },
  methods: {
    dismissDenied () {
      this.$store.commit('setDeniedHat', null);
    },
    signInAgain () {
      this.$store.dispatch('logout');
      this.$router.push('/login');
    },
    async startTour () {
      const [{ default: Shepherd }] = await Promise.all([
        import(/* webpackChunkName: "tour" */ 'shepherd.js'),
        import(/* webpackChunkName: "tour" */ 'shepherd.js/dist/css/shepherd.css')
      ]);

      const tour = new Shepherd.Tour({
        defaultStepOptions: {
          classes: 'mx-auto col-9',
          cancelIcon: {
            enabled: true
          }
        },
        useModalOverlay: true
      });

      tour.addStep({
        title: 'Welcome to Meal Hat!',
        text: 'Meal Hat is a tool for helping you plan your meals and grocery shopping.<br>The main idea is that you seed the hat with meals you like to make and then, when you ask it to, the hat will randomly assign those meals to dates for you.<br>You\'ll never have to wonder what to make for dinner again!',
        buttons: [
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.addStep({
        title: 'Click here to add a new meal.',
        text: 'You\'ll be able to add in meals that you like to cook and also restaurants you like to order from.',
        attachTo: {
          element: '[data-step="1"]',
          on: 'bottom'
        },
        buttons: [
          {
            text: 'Back',
            action: tour.back,
            classes: 'btn-secondary btn btn-sm'
          },
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.addStep({
        title: 'Click here to view the meals in the hat.',
        text: 'From here you\'ll be able to see what meals are already in the hat and edit them.',
        attachTo: {
          element: '[data-step="2"]',
          on: 'bottom'
        },
        buttons: [
          {
            text: 'Back',
            action: tour.back,
            classes: 'btn-secondary btn btn-sm'
          },
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.addStep({
        title: 'Click here to draw meals.',
        text: 'From here you\'ll select dates you want to draw meals for and let the hat do it\'s magic.<br>I suggest you draw meals from the hat right before you go grocery shopping.<br>That way you can use the shopping list to make sure you have what you need for the meals that get drawn.',
        attachTo: {
          element: '[data-step="3"]',
          on: 'bottom'
        },
        buttons: [
          {
            text: 'Back',
            action: tour.back,
            classes: 'btn-secondary btn btn-sm'
          },
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.addStep({
        title: 'Click here to view your shopping list.',
        text: 'Everything your drawn meals need, plus anything you add yourself. Sort by aisle, tick things off as you shop, and mark the things you always have — like olive oil — as staples so they stop cluttering the list.',
        attachTo: {
          element: '[data-step="4"]',
          on: 'bottom'
        },
        buttons: [
          {
            text: 'Back',
            action: tour.back,
            classes: 'btn-secondary btn btn-sm'
          },
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      // Only when the button is on screen. The anchor is behind the same
      // v-if, and Shepherd does not complain about a step pointing at nothing —
      // it just floats it in the middle of the screen aimed at empty space.
      if (this.hasFridge) {
        tour.addStep({
          title: 'Click here to see what\'s in the fridge.',
          text: 'Countdown timers for everything that goes off. Photograph your shopping — or a receipt, or the inside of the fridge — and it works out what it\'s looking at and starts the clocks.<br>The shopping list reads from here too, so a staple you can prove you still have stops appearing on it.',
          attachTo: {
            element: '[data-step="7"]',
            on: 'bottom'
          },
          buttons: [
            {
              text: 'Back',
              action: tour.back,
              classes: 'btn-secondary btn btn-sm'
            },
            {
              text: 'Next',
              action: tour.next,
              classes: 'btn-success btn btn-sm'
            }
          ]
        });
      }

      tour.addStep({
        title: 'The Header',
        text: 'From the header you can click your email address to log out.<br>Click the name of your hat to select a different hat.<br>And you can always click the logo to return to this Home screen.',
        attachTo: {
          element: '[data-step="5"]',
          on: 'bottom'
        },
        buttons: [
          {
            text: 'Back',
            action: tour.back,
            classes: 'btn-secondary btn btn-sm'
          },
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.addStep({
        title: 'Click here for help.',
        text: 'On each page you can click this button to get a tour of the page you\'re on.<br>It\'s a great way to learn how to use Meal Hat!',
        attachTo: {
          element: '[data-step="6"]',
          on: 'bottom'
        },
        buttons: [
          {
            text: 'Back',
            action: tour.back,
            classes: 'btn-secondary btn btn-sm'
          },
          {
            text: 'Next',
            action: tour.next,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.addStep({
        title: 'That\'s it!',
        text: 'You\'ll probably want to get started by adding some meals.<br>Have fun!',
        buttons: [
          {
            text: 'Done',
            action: tour.complete,
            classes: 'btn-success btn btn-sm'
          }
        ]
      });

      tour.on('complete', () => {
        const dbEntry = {
          path: 'show-tutorial',
          value: false
        };

        this.$store.dispatch('updateDBValue', dbEntry);
      });

      tour.start();
    },
  },
};
</script>

<style lang="scss">
  .home {
    align-items: center;
    display: flex;
    flex-direction: column;
    justify-content: center;
    text-align: center;

    .home-body {
      margin: 0 auto;
      max-width: 600px;

      .denied-hat {
        overflow-wrap: anywhere;
      }

      .btn-group {
        width: 100%;

        .btn {
          font-size: 0.75rem;
        }
      }
    }
  }
</style>