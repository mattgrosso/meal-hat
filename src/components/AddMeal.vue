<template>
  <div class="add-meal">
    <Header :headerText="headerText"/>
    <div class="rv-body">
      <p class="rv-lead">A dinner you make and like. Claude reads it as taste and method, not a fixed recipe: it will swap in what the house has.</p>

      <label class="meal-field">What you call it
        <input id="recipe-title" v-model="name" type="text" class="meal-input" placeholder="Pesto pasta" autocomplete="off">
      </label>

      <h2 class="rv-label">What goes in it</h2>
      <ul class="meal-foods">
        <li v-for="(ingredient, index) in ingredients" :key="index" class="meal-food">
          <input :id="`ingredient-${index}-name`" v-model="ingredient.name" type="text" class="meal-input meal-food__name" :placeholder="index === 0 ? 'Pasta' : 'Something else'" :aria-label="`Ingredient ${index + 1}`" autocomplete="off">
          <input :id="`ingredient-${index}-quantity`" v-model="ingredient.quantity" type="number" min="0" step="any" class="meal-input meal-food__qty" :placeholder="index === 0 ? '1' : ''" :aria-label="`How much of ingredient ${index + 1}`">
          <input :id="`ingredient-${index}-units`" v-model="ingredient.units" type="text" class="meal-input meal-food__units" :placeholder="index === 0 ? 'box' : ''" :aria-label="`Units for ingredient ${index + 1}`" autocomplete="off">
          <button type="button" class="meal-food__drop" :aria-label="`Take out ingredient ${index + 1}`" @click="ingredients.splice(index, 1)"><i class="bi bi-x-lg" aria-hidden="true"/></button>
        </li>
      </ul>
      <button type="button" class="rv-pill rv-pill--quiet meal-more" @click="addIngredient"><i class="bi bi-plus-lg" aria-hidden="true"/> Another</button>

      <label class="meal-field"><span>How you make it <span class="rv-muted">(optional)</span></span>
        <textarea v-model="how" class="meal-input meal-how" rows="3" placeholder="Boil the pasta, toss with pesto and a splash of the water, parmesan on top."/>
      </label>

      <button type="button" class="meal-save" :disabled="!(name || '').trim()" @click="submitMeal">{{ submitButtonText }}</button>

      <p v-if="mealId" class="rv-foot">
        <button v-if="!confirmingDelete" type="button" class="rv-link meal-delete" @click="confirmingDelete = true">We don't make this any more</button>
        <template v-else>
          <span>Take {{ name }} off what you like?</span>
          <button type="button" class="rv-link meal-delete" @click="deleteMeal">Yes, take it off</button>
          <button type="button" class="rv-link" @click="confirmingDelete = false">Keep it</button>
        </template>
      </p>
    </div>
  </div>
</template>

<script>
import { v4 as uuidv4 } from 'uuid';
import { trackEvent } from '@/utils/usage.js';
import Header from '@/components/Header.vue';
import { normalizeName as normalizeGroceryName, findGroceryIdByName, ingredientQuantity } from '@/store/ingredients';

export default {
  name: 'AddMeals',
  components: {
    Header
  },
  data () {
    return {
      mealId: null,
      name: null,
      how: '',
      confirmingDelete: false,
      ingredients: [{ name: null, quantity: null, units: null }, { name: null, quantity: null, units: null }, { name: null, quantity: null, units: null }],
    }
  },
  computed: {
    headerText () {
      return this.mealId ? 'A dinner you like' : 'Add a dinner';
    },
    submitButtonText () {
      return this.mealId ? 'Save' : 'Add it';
    }
  },
  created () {
    this.mealId = this.$route.params.id;

    this.$watch(
      () => this.$store.state.meals,
      (newMeals) => {
        if (newMeals && this.mealId) {
          const meal = newMeals.find(meal => meal.id === this.mealId);

          if (meal) {
            this.id = meal.id;
            this.name = meal.name;
            this.how = meal.how || '';
            if (meal.ingredients) {
              this.ingredients = meal.ingredients.map((ingredient) => {
                const grocery = this.groceryById(ingredient.groceryItemId);

                if (grocery) {
                  return {
                    name: grocery.name,
                    quantity: ingredient.quantity,
                    units: grocery.units
                  };
                } else {
                  return null;
                }
              }).filter((ingredient) => ingredient);
            }
          }
        }
      },
      { immediate: true }
    );
  },
  methods: {
    addIngredient () {
      this.ingredients.push({
        aisle: 0,
        name: null,
        quantity: null
      });

      this.$nextTick(() => {
        this.$refs[`ingredient-${this.ingredients.length - 1}-name`][0].focus();
      });
    },
    // Normalize an ingredient name for matching so trivial variations (case,
    // surrounding whitespace) don't spawn duplicate grocery entries that then
    // can't merge on the shopping list.
    normalizeName (name) {
      return normalizeGroceryName(name);
    },
    // Find an existing grocery entry by normalized name. Delegates to the shared
    // pure helper.
    findExistingGroceryId (name) {
      return findGroceryIdByName(name, this.$store.state.groceryCatalog);
    },
    // Resolve a grocery entry's display details by id from the catalog.
    groceryById (id) {
      const catalog = this.$store.state.groceryCatalog || {};
      if (catalog[id]) {
        return { name: catalog[id].name, units: catalog[id].defaultUnits, aisle: catalog[id].defaultAisle };
      }
      return null;
    },
    // Turn the ingredient form rows into meal ingredient references
    // ({ groceryItemId, quantity }), reusing an existing catalog entry whenever the
    // name matches and creating a new one otherwise. Returns the references directly,
    // so we never depend on the DB listener having synced a just-created entry back
    // into local state before we save the meal.
    resolveIngredients () {
      const resolved = [];
      const createdThisMeal = {}; // normalized name -> id, so repeated rows reuse one entry

      this.ingredients.forEach((ingredient) => {
        const key = this.normalizeName(ingredient.name);
        if (!key) {
          return;
        }

        let groceryId = createdThisMeal[key] || this.findExistingGroceryId(ingredient.name);

        if (!groceryId) {
          groceryId = uuidv4();
          const displayName = ingredient.name.trim();

          const catalogValue = {
            id: groceryId,
            name: displayName,
            defaultUnits: ingredient.units || '',
            defaultAisle: ingredient.aisle || 0
          };
          this.$store.commit('addToGroceryCatalog', catalogValue);
          this.$store.dispatch('updateDBValue', { path: `grocery-catalog/${groceryId}`, value: catalogValue });

          createdThisMeal[key] = groceryId;
        }

        resolved.push({ groceryItemId: groceryId, quantity: ingredientQuantity(ingredient.quantity) });
      });

      return resolved;
    },
    async submitMeal () {
      trackEvent(this.mealId ? 'meal-edited' : 'meal-added');
      const meal = {
        name: this.name.trim(),
        how: (this.how || '').trim() || null,
        ingredients: this.resolveIngredients()
      };

      if (this.mealId) {
        const updatedDbEntry = {
          path: `meals/${this.mealId}`,
          value: {
            ...meal,
            id: this.mealId
          }
        };

        // Keep what other screens wrote on it (when it was last cooked).
        const before = (this.$store.state.meals || []).find((m) => m.id === this.mealId) || {};
        updatedDbEntry.value = { ...before, ...updatedDbEntry.value };
        delete updatedDbEntry.value.minDaysBetween;
        this.$store.dispatch('updateDBValue', updatedDbEntry);
      } else {
        const dbEntry = {
          path: "meals",
          value: meal
        };

        this.$store.dispatch('setDBValue', dbEntry);
      }

      this.$router.push('/likes');
    },
    deleteMeal () {
      trackEvent('meal-deleted');
      this.$store.dispatch('updateDBValue', { path: `meals/${this.mealId}`, value: null });
      this.$router.push('/likes');
    }
  },
}
</script>

<style scoped>
/* A dinner you like (2026-12-16, the refresh): no frequency and no aisles
   (nothing is drawn any more); a line on how you make it, for Claude. */
.meal-field { display: flex; flex-direction: column; gap: 0.3rem; margin: 0 0 1rem; font-weight: 700; }
.meal-input { width: 100%; min-width: 0; min-height: 48px; padding: 0 0.75rem; border: 2px solid #dee2e6; border-radius: 0.6rem; font: inherit; font-weight: 400; }
.meal-input:focus { outline: none; border-color: #274c77; }
.meal-how { padding: 0.6rem 0.75rem; min-height: 6rem; resize: vertical; }
.meal-foods { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
.meal-food { display: grid; grid-template-columns: minmax(0, 1fr) 3.6rem 4.6rem 40px; gap: 0.4rem; align-items: center; }
.meal-food .meal-input { padding: 0 0.5rem; }
.meal-food__drop { width: 40px; height: 44px; border: 0; background: transparent; color: #8a949e; border-radius: 0.5rem; }
.meal-food__drop:active { background: #f3f6fa; }
.meal-more { margin: 0.6rem 0 1.4rem; min-height: 44px; }
.rv-pill--quiet { border-color: #dee2e6; color: #4a5560; }
.meal-save { width: 100%; min-height: 52px; border: 0; border-radius: 0.75rem; background: #274c77; color: #fff; font: inherit; font-weight: 800; font-size: 1.05rem; }
.meal-save:disabled { background: #b8c4d3; }
.meal-delete { color: #b02a37; }
</style>
