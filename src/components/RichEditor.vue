<script setup>
import { onMounted, onBeforeUnmount, watch, ref } from 'vue'
import '../lib/prism-manual'
import { createEditor, createToolbar } from '@wangeditor/editor'
import '@wangeditor/editor/dist/css/style.css'
import { state, addAssetFromBlob, toast } from '../lib/store'
import { mdToEditorHtml, htmlToMarkdown } from '../lib/markdown'
import { uid } from '../lib/utils'

const props = defineProps({
  modelValue: { type: String, default: '' },
  height: { type: String, default: '480px' },
  placeholder: { type: String, default: '写解题思路（支持标题、列表、图片、表格）' }
})
const emit = defineEmits(['update:modelValue'])

const boxId = 'rich-editor-' + uid()
const toolbarId = 'rich-toolbar-' + uid()
const ready = ref(false)
let editor = null
let toolbar = null
let lastEmitted = null
let applyingExternal = false

const toolbarKeys = [
  'headerSelect', 'blockquote', '|',
  'bold', 'underline', 'italic', 'through', 'color', 'bgColor', 'clearStyle', '|',
  'bulletedList', 'numberedList', '|',
  'insertLink', 'insertImage', 'insertTable', 'codeBlock', 'divider', '|',
  'undo', 'redo'
]

onMounted(() => {
  const initial = mdToEditorHtml(props.modelValue || '', { assetUrls: state.assetUrls })
  editor = createEditor({
    selector: '#' + boxId,
    html: initial,
    config: {
      placeholder: props.placeholder,
      autoFocus: false,
      scroll: true,
      onChange: (ed) => {
        if (applyingExternal) return
        const md = htmlToMarkdown(ed.getHtml(), { assetUrls: state.assetUrls })
        lastEmitted = md
        emit('update:modelValue', md)
      },
      MENU_CONF: {
        uploadImage: {
          async customUpload(file, insertFn) {
            try {
              if (file.size > 8 * 1024 * 1024) throw new Error('单张图片建议不超过 8MB')
              const id = await addAssetFromBlob(file, file.name || 'image.png')
              const url = state.assetUrls[id]
              insertFn(url, file.name || 'image', url)
            } catch (e) {
              toast('图片插入失败：' + (e.message || e), 'error')
            }
          }
        }
      }
    },
    mode: 'default'
  })
  toolbar = createToolbar({
    editor,
    selector: '#' + toolbarId,
    config: { toolbarKeys },
    mode: 'default'
  })
  ready.value = true
})

// 切换到富文本时：若外部内容（例如 Markdown 编辑）发生变化，则重新灌入 HTML
watch(() => props.modelValue, (md) => {
  if (!editor) return
  if (md === lastEmitted) return
  applyingExternal = true
  try {
    editor.setHtml(mdToEditorHtml(md || '', { assetUrls: state.assetUrls }))
  } finally {
    applyingExternal = false
  }
  lastEmitted = null
})

onBeforeUnmount(() => {
  try { toolbar?.destroy() } catch { /* ignore */ }
  try { editor?.destroy() } catch { /* ignore */ }
  editor = null
  toolbar = null
})
</script>

<template>
  <div class="rich-wrap">
    <div :id="toolbarId" class="rich-toolbar"></div>
    <div :id="boxId" class="rich-body" :style="{ height }"></div>
  </div>
</template>

<style scoped>
.rich-wrap {
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
  background: #fff;
}
.rich-toolbar {
  border-bottom: 1px solid var(--line);
  background: #FAFBFD;
}
.rich-body {
  overflow-y: hidden;
}
.rich-wrap :deep(.w-e-text-container) {
  background: #fff;
  font-family: var(--sans);
  font-size: 14px;
  line-height: 1.75;
  color: var(--ink);
}
.rich-wrap :deep(.w-e-text-container [data-slate-editor]) {
  padding: 14px 18px;
  min-height: 100%;
}
.rich-wrap :deep(.w-e-bar) {
  background: #FAFBFD;
  padding: 4px 8px;
}
.rich-wrap :deep(.w-e-bar-item button:hover) {
  background: var(--primary-50);
}
.rich-wrap :deep(.w-e-text-placeholder) {
  top: 14px;
  left: 18px;
  font-style: normal;
  color: #A9B2C4;
  font-size: 13.5px;
}
.rich-wrap :deep(pre) {
  background: var(--dark);
  color: #E2E8F0;
  border-radius: 10px;
  padding: 12px 14px;
  font-family: var(--mono);
}
.rich-wrap :deep(blockquote) {
  border-left: 3px solid var(--primary);
  background: #F5F8FF;
  margin: 8px 0;
  padding: 6px 12px;
  border-radius: 0 8px 8px 0;
}
.rich-wrap :deep(table) {
  border-collapse: collapse;
  width: 100%;
}
.rich-wrap :deep(td), .rich-wrap :deep(th) {
  border: 1px solid var(--line);
  padding: 6px 10px;
}
</style>