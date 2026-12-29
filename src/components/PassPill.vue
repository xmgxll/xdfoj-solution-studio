<script setup>
import Icon from './Icon.vue'

defineProps({
  meta: { type: Object, required: true }
})
</script>

<template>
  <span class="st-pill" :class="meta.key">
    <span v-if="meta.icon || meta.key === 'todo'" class="st-ic">
      <span v-if="meta.key === 'todo'" class="st-dot"></span>
      <Icon v-else :name="meta.icon" :size="meta.key === 'judging' ? 11 : 10" />
    </span>
    {{ meta.label }}
  </span>
</template>

<style scoped>
.st-pill {
  display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px 0 4px;
  border-radius: 8px; font-size: 12px; font-weight: 700; line-height: 1; border: 1px solid transparent; flex: none;
}
.st-pill.ac { background: #ECFDF3; color: #15803D; border-color: #CBEFD9; padding-left: 3px; }
.st-pill.fail { background: #FFF4EB; color: #C2410C; border-color: #FFDDC2; padding-left: 3px; }
.st-pill.judging { background: #EEF4FF; color: #2457D6; border-color: #D3E1FF; padding-left: 3px; }
.st-pill.todo { background: #F3F5F9; color: #64748B; border-color: #E3E8F0; padding-left: 5px; }
.st-pill.loading, .st-pill.unknown { background: #F3F5F9; color: #94A3B8; border-color: #E3E8F0; padding: 0 9px; }
.st-ic { width: 16px; height: 16px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.st-pill.ac .st-ic { background: #16A34A; color: #fff; }
.st-pill.fail .st-ic { background: #EA580C; color: #fff; }
.st-pill.judging .st-ic { background: #3D63F5; color: #fff; }
.st-pill.todo .st-ic { width: 14px; height: 14px; background: transparent; }
.st-ic :deep(.ic) { width: 10px; height: 10px; stroke-width: 3; }
.st-pill.judging .st-ic :deep(.ic) { width: 11px; height: 11px; stroke-width: 2; }
.st-dot { width: 12px; height: 12px; border-radius: 50%; border: 1.6px solid #9AA6B8; display: inline-block; background: #fff; }
</style>