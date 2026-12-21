<template>
  <div class="modal fade" id="meal-hat-modal" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="mealHatModalLabel" :aria-hidden="showModal ? null : 'true'" v-bind:class="{ 'show d-block': showModal }">
    <div class="modal-dialog">
      <div class="modal-content">
        <div class="modal-header">
          <h5 class="modal-title" id="mealHatModalLabel">{{title}}</h5>
          <button type="button" class="btn-close" @click="closeModalCallback" aria-label="Close"></button>
        </div>
        <div class="modal-body">
          <slot></slot>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" @click="secondaryButtonCallback">{{secondaryButtonText}}</button>
          <button type="button" class="btn btn-primary" @click="primaryButtonCallback">{{primaryButtonText}}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { lockScroll, unlockScroll } from '@/utils/scrollLock';

let modalCount = 0;

export default {
  props: {
    showModal: {
      type: Boolean,
      required: true
    },
    title: {
      type: String,
      required: true
    },
    primaryButtonText: {
      type: String,
      required: true
    },
    secondaryButtonText: {
      type: String,
      required: true
    },
    closeModalCallback: {
      type: Function,
      required: true
    },
    primaryButtonCallback: {
      type: Function,
      required: true
    },
    secondaryButtonCallback: {
      type: Function,
      required: true
    }
  },
  // The page behind stays put while the dialog is open (utils/scrollLock.js).
  data () {
    // Set before the immediate watcher below runs (created() is too late).
    return { lockReason: `modal-${++modalCount}` };
  },
  watch: {
    showModal: {
      immediate: true,
      handler (open) {
        if (open) lockScroll(this.lockReason); else unlockScroll(this.lockReason);
      }
    }
  },
  beforeUnmount () {
    unlockScroll(this.lockReason);
  }
};
</script>

<style lang="scss">
#meal-hat-modal { overscroll-behavior: contain; }
</style>