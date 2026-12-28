<script setup>
import { reactive, watch } from 'vue'
import Modal from './Modal.vue'
import Icon from './Icon.vue'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  layout: { type: Object, required: true }
})
const emit = defineEmits(['update:modelValue', 'save'])

const f = reactive({
  lectureTitle: '', subtitle: '', teacher: '', date: '', watermark: '', headerText: '',
  showCover: true, showToc: true, showLinks: true
})

watch(() => props.modelValue, (open) => {
  if (!open) return
  Object.assign(f, {
    lectureTitle: props.layout.lectureTitle || '',
    subtitle: props.layout.subtitle || '',
    teacher: props.layout.teacher || '',
    date: props.layout.date || '',
    watermark: props.layout.watermark || '',
    headerText: props.layout.headerText || '',
    showCover: props.layout.showCover !== false,
    showToc: props.layout.showToc !== false,
    showLinks: props.layout.showLinks !== false
  })
})

function save() {
  const out = { ...f }
  if (!out.lectureTitle.trim()) out.lectureTitle = '题解讲义'
  if (!out.headerText.trim()) out.headerText = out.lectureTitle
  emit('save', out)
  emit('update:modelValue', false)
}
</script>

<template>
  <Modal :model-value="modelValue" title="封面、目录与版式" wide @update:model-value="emit('update:modelValue', $event)">
    <div class="grid2">
      <div class="field span2">
        <label>讲义标题（封面主标题 / 页眉）</label>
        <input v-model="f.lectureTitle" class="input" placeholder="如：第 03 讲 枚举与模拟 题解" />
      </div>
      <div class="field">
        <label>副标题</label>
        <input v-model="f.subtitle" class="input" placeholder="如：CSP-J 冲刺班 · 课堂讲义" />
      </div>
      <div class="field">
        <label>署名</label>
        <input v-model="f.teacher" class="input" placeholder="如：方老师" />
      </div>
      <div class="field">
        <label>日期文字</label>
        <input v-model="f.date" class="input" placeholder="如：2026 年 12 月" />
      </div>
      <div class="field">
        <label>水印文字（留空则不显示水印）</label>
        <input v-model="f.watermark" class="input" placeholder="内部资料" />
      </div>
      <div class="field span2">
        <label>页眉文字</label>
        <input v-model="f.headerText" class="input" placeholder="如：CSP-J 冲刺班 · 第 03 讲题解" />
      </div>
    </div>
    <div class="toggles">
      <label class="toggle-row">
        <button class="switch" :class="{ on: f.showCover }" type="button" role="switch" :aria-checked="f.showCover" @click="f.showCover = !f.showCover"></button>
        <div><b>生成封面</b><span>标题、副标题、署名、日期与标签</span></div>
      </label>
      <label class="toggle-row">
        <button class="switch" :class="{ on: f.showToc }" type="button" role="switch" :aria-checked="f.showToc" @click="f.showToc = !f.showToc"></button>
        <div><b>生成目录</b><span>按题目列出解法子项，自动回填页码</span></div>
      </label>
      <label class="toggle-row">
        <button class="switch" :class="{ on: f.showLinks }" type="button" role="switch" :aria-checked="f.showLinks" @click="f.showLinks = !f.showLinks"></button>
        <div><b>显示 OJ 原题链接</b><span>题目信息中附带 XDFOJ 题目链接（纸面打印后也可扫码/输入查看）</span></div>
      </label>
    </div>
    <template #footer>
      <button class="btn" type="button" @click="emit('update:modelValue', false)">取消</button>
      <button class="btn btn-primary" type="button" @click="save"><Icon name="check" :size="15" /> 应用版式</button>
    </template>
  </Modal>
</template>

<style scoped>
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 16px; }
.span2 { grid-column: span 2; }
.toggles { display: flex; flex-direction: column; gap: 10px; padding-top: 4px; }
.toggle-row { display: flex; align-items: flex-start; gap: 12px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 12px; cursor: pointer; }
.toggle-row b { display: block; font-size: 13.5px; }
.toggle-row span { display: block; font-size: 12px; color: var(--ink-3); margin-top: 1px; line-height: 1.5; }
.toggle-row .switch { margin-top: 2px; }
@media (max-width: 620px) { .grid2 { grid-template-columns: 1fr; } .span2 { grid-column: span 1; } }
</style>