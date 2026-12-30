<script setup>
import { reactive, watch } from 'vue'
import Modal from './Modal.vue'
import Icon from './Icon.vue'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  layout: { type: Object, required: true },
  accountName: { type: String, default: '' },
  titleFromTraining: { type: Boolean, default: false }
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
    teacher: props.layout.teacher || props.accountName || '',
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
        <div class="field-label-row">
          <label>讲义标题（封面主标题 / 页眉）</label>
          <span v-if="titleFromTraining" class="field-tag">来自团队训练</span>
        </div>
        <input v-model="f.lectureTitle" class="input" placeholder="如：第 03 讲 枚举与模拟 题解" />
        <span v-if="titleFromTraining" class="field-tip">已带入训练名称，可修改</span>
      </div>
      <div class="field">
        <label>副标题</label>
        <input v-model="f.subtitle" class="input" placeholder="如：CSP-J 冲刺班 · 课堂讲义" />
      </div>
      <div class="field">
        <div class="field-label-row">
          <label>署名</label>
          <span v-if="accountName" class="field-hint">默认取账号姓名，可修改</span>
        </div>
        <input v-model="f.teacher" class="input" placeholder="账号姓名" />
      </div>
      <div class="field">
        <label>日期文字</label>
        <input v-model="f.date" class="input" placeholder="如：2026 年 12 月" />
      </div>
      <div class="field">
        <label>水印（留空不显示）</label>
        <input v-model="f.watermark" class="input" placeholder="新东方内部资料" />
      </div>
      <div class="field span2">
        <label>页眉文字</label>
        <input v-model="f.headerText" class="input" placeholder="如：CSP-J 冲刺班 · 第 03 讲题解" />
      </div>
    </div>
    <div class="toggles">
      <label class="toggle-row">
        <button class="switch" :class="{ on: f.showCover }" type="button" role="switch" :aria-checked="f.showCover" @click="f.showCover = !f.showCover"></button>
        <div><b>生成封面</b><span>标题、副标题、署名与日期</span></div>
      </label>
      <label class="toggle-row">
        <button class="switch" :class="{ on: f.showToc }" type="button" role="switch" :aria-checked="f.showToc" @click="f.showToc = !f.showToc"></button>
        <div><b>生成目录</b><span>按题目列出解法，自动填页码</span></div>
      </label>
      <label class="toggle-row">
        <button class="switch" :class="{ on: f.showLinks }" type="button" role="switch" :aria-checked="f.showLinks" @click="f.showLinks = !f.showLinks"></button>
        <div><b>显示 OJ 原题链接</b><span>题目信息中附带 XDFOJ 链接</span></div>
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
.field-label-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.field-label-row > label { font-size: 12.5px; font-weight: 600; color: var(--ink-2); }
.field-tag { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 6px; background: var(--primary-50); color: var(--primary); font-size: 11px; font-weight: 700; white-space: nowrap; }
.field-hint { font-size: 11.5px; color: var(--primary); font-weight: 600; white-space: nowrap; }
.toggles { display: flex; flex-direction: column; gap: 10px; padding-top: 4px; }
.toggle-row { display: flex; align-items: flex-start; gap: 12px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 12px; cursor: pointer; }
.toggle-row b { display: block; font-size: 13.5px; }
.toggle-row span { display: block; font-size: 12px; color: var(--ink-3); margin-top: 1px; line-height: 1.5; }
.toggle-row .switch { margin-top: 2px; }
@media (max-width: 620px) { .grid2 { grid-template-columns: 1fr; } .span2 { grid-column: span 1; } }
</style>