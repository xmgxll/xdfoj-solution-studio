<script setup>
import { state, runToastAction } from '../lib/store'
import Icon from './Icon.vue'

function iconOf(type) {
  if (type === 'error') return 'alert'
  if (type === 'info') return 'info'
  return 'check-circle'
}
</script>

<template>
  <Teleport to="body">
    <div class="toast-host">
      <div v-for="t in state.toasts" :key="t.id" class="toast" :class="[t.type, { 'has-action': t.action }]">
        <Icon :name="iconOf(t.type)" :size="16" />
        <span>{{ t.message }}</span>
        <template v-if="t.action">
          <span class="toast-sep"></span>
          <button class="toast-act" type="button" @click="runToastAction(t.id)">{{ t.action.label }}</button>
        </template>
      </div>
    </div>
  </Teleport>
</template>