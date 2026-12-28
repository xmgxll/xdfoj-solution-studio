<script setup>
import { state } from '../lib/store'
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
      <div v-for="t in state.toasts" :key="t.id" class="toast" :class="t.type">
        <Icon :name="iconOf(t.type)" :size="16" />
        <span>{{ t.message }}</span>
      </div>
    </div>
  </Teleport>
</template>