<template>
  <div class="modal-overlay" @click="closeModal">
    <div class="modal-content" @click.stop>
      <div class="modal-header">
        <h2>Add food</h2>
        <button class="close-btn" @click="closeModal">×</button>
      </div>

      <!-- No duration to pick: the date is guessed the way the read-through
           guesses one (store/fridge/handAdd.js), and a food that already has
           a card is topped up rather than given a second one. -->
      <form @submit.prevent="submitFood" class="timer-form">
        <div class="form-group">
          <label for="hand-food">Food</label>
          <input
            id="hand-food"
            v-model="form.title"
            type="text"
            placeholder="e.g. Milk, Bread, Leftovers"
            autocomplete="off"
            autocapitalize="words"
            required
            autofocus
          />
          <div v-if="suggestions.length" class="suggestions">
            <button
              v-for="name in suggestions"
              :key="name"
              type="button"
              class="suggestion"
              @click="form.title = name"
            >{{ name }}</button>
          </div>
        </div>

        <div class="form-group">
          <label for="hand-count">How many <span class="optional">(optional)</span></label>
          <input
            id="hand-count"
            v-model="form.count"
            type="number"
            inputmode="decimal"
            min="0"
            step="any"
            placeholder="1"
            class="count-input"
          />
        </div>

        <p v-if="plan" class="hand-plan">{{ planText }}</p>

        <div class="form-actions">
          <button type="button" @click="closeModal" class="cancel-btn">Cancel</button>
          <button type="submit" class="add-btn" :disabled="!plan">Add</button>
        </div>
      </form>
    </div>
  </div>
</template>

<script>
import { foodKey } from '@/store/fridge/foodName'
import { handAddNames, handAddPlan, handAddTimer } from '@/store/fridge/handAdd'
import { formatDaySpan } from '@/store/fridge/timers'

const MAX_SUGGESTIONS = 6

const BASIS_WORDS = {
  yours: 'what yours usually lasts',
  catalog: 'its usual shelf life',
  guess: 'best guess'
}

const count = (n) => String(Math.round(n * 100) / 100)

export default {
  name: 'AddTimerModal',
  emits: ['close', 'add-food'],
  data () {
    return {
      form: { title: '', count: '' }
    }
  },
  computed: {
    sources () {
      return {
        timers: this.$store.state.fridge?.timers || {},
        templates: this.$store.state.fridge?.templates || {},
        catalog: this.$store.state.groceryCatalog || {}
      }
    },
    names () {
      return handAddNames(this.sources)
    },
    suggestions () {
      const typed = this.form.title.trim().toLowerCase()
      if (!typed) return []
      const key = foodKey(typed)
      // An exact match is already chosen; listing it again is noise.
      if (this.names.some((name) => foodKey(name) === key && name.toLowerCase() === typed)) return []
      const starts = []
      const contains = []
      this.names.forEach((name) => {
        const lower = name.toLowerCase()
        if (lower.startsWith(typed)) starts.push(name)
        else if (lower.includes(typed)) contains.push(name)
      })
      return [...starts, ...contains].slice(0, MAX_SUGGESTIONS)
    },
    plan () {
      return handAddPlan({ title: this.form.title, count: this.form.count }, this.sources)
    },
    planText () {
      const plan = this.plan
      if (plan.existing) {
        return `Adds ${count(plan.quantity)} to ${plan.existing.title} (now ${count(plan.existing.quantity + plan.quantity)}).`
      }
      const how = plan.shelfStable
        ? 'pantry, no countdown'
        : `good for about ${formatDaySpan(plan.days)} (${BASIS_WORDS[plan.basis]})`
      return `New: ${plan.title}${plan.quantity !== 1 ? ` × ${count(plan.quantity)}` : ''}, ${how}.`
    }
  },
  methods: {
    closeModal () {
      this.$emit('close')
    },
    submitFood () {
      const plan = this.plan
      if (!plan) return
      this.$emit('add-food', { timer: handAddTimer(plan), plan })
      this.form = { title: '', count: '' }
    }
  }
}
</script>
<style lang="scss" scoped>
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  /* iOS: `100vh` is the LARGE viewport — the height the page would have if
     the browser toolbars were hidden — so a bottom-aligned sheet is measured
     against a box taller than what you can actually see, and its last rows sit
     underneath the toolbar. Matt, 2026-09-20: "the bottom edge is getting cut
     off... we need to figure out how to make sure that doesn't happen across
     all these screens." `dvh` tracks the visible area. The `vh` line stays as
     the fallback for anything that doesn't know `dvh`. */
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  background: var(--fr-scrim);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.modal-content {
  background: var(--fr-surface);
  border-radius: 16px;
  padding: 2rem;
  width: 90vw;
  max-width: 400px;
  // Capped and scrolling, like the other two sheets. Without this the box
  // grew with the existing-foods grid, and a flex-centred child taller than
  // the viewport is clipped at the TOP — the header and the close button
  // were above the screen on a phone.
  max-height: 90vh;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  border: 1px solid var(--fr-line);
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 2rem;

  h2 {
    font-size: 1.5rem;
    font-weight: 600;
    color: var(--fr-text);
  }

  .close-btn {
    background: none;
    border: none;
    color: var(--fr-text);
    font-size: 2rem;
    cursor: pointer;
    padding: 0;
    width: 32px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    transition: background 0.2s;

    &:hover {
      background: var(--fr-field);
    }
  }
}

.timer-form {
  .form-group {
    margin-bottom: 1.5rem;

    label {
      display: block;
      margin-bottom: 0.5rem;
      font-weight: 500;
      color: var(--fr-text);
    }

    input {
      width: 100%;
      padding: 1rem;
      background: var(--fr-field);
      border: 1px solid var(--fr-line);
      border-radius: 8px;
      color: var(--fr-text);
      font-size: 1rem;

      &::placeholder {
        color: var(--fr-faint);
      }

      &:focus {
        outline: none;
        border-color: var(--fr-muted);
        background: var(--fr-line);
      }
    }
  }

  .form-actions {
    display: flex;
    gap: 1rem;
    justify-content: flex-end;

    .cancel-btn, .add-btn {
      padding: 1rem 2rem;
      border: none;
      border-radius: 8px;
      font-size: 1rem;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.2s;
    }

    .cancel-btn {
      background: var(--fr-field);
      color: var(--fr-text);
      border: 1px solid var(--fr-line);

      &:hover {
        background: var(--fr-line);
      }
    }

    .add-btn {
      background: var(--fr-accent);
      color: var(--fr-text);

      &:hover:not(:disabled) {
        background: #45a049;
      }

      &:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
    }
  }
}

.optional {
  font-weight: 400;
  color: var(--fr-muted);
}

.timer-form .form-group input.count-input {
  width: 6rem;
}

.suggestions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.5rem;

  .suggestion {
    background: var(--fr-field);
    border: 1px solid var(--fr-line);
    border-radius: 999px;
    color: var(--fr-text);
    padding: 0.4rem 0.8rem;
    font-size: 0.9rem;
    cursor: pointer;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.hand-plan {
  color: var(--fr-muted);
  font-size: 0.95rem;
  margin: -0.5rem 0 1.5rem;
}

@media (max-width: 480px) {
  .modal-content {
    padding: 1.5rem;
    margin: 1rem;
  }

  .form-actions {
    flex-direction: column;

    .cancel-btn, .add-btn {
      width: 100%;
    }
  }

}
</style>
