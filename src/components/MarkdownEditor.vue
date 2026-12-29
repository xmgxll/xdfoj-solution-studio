<script setup>
import { computed } from 'vue'
import { config, MdEditor } from 'md-editor-v3'
import 'md-editor-v3/lib/style.css'
import hljs from 'highlight.js'
import katex from 'katex'
import Cropper from 'cropperjs'
import 'highlight.js/styles/atom-one-light.css'
import 'katex/dist/katex.min.css'
import 'cropperjs/dist/cropper.min.css'
import { state, addAssetFromBlob, toast } from '../lib/store'
import { assetsToUrls, urlsToAssets } from '../lib/markdown'

// 使用本地打包的 highlight.js / KaTeX，避免 md-editor-v3 默认从 unpkg 加载（离线可用，也符合 CSP）
config({
  editorExtensions: {
    highlight: { instance: hljs },
    katex: { instance: katex },
    cropper: { instance: Cropper }
  }
})

const props = defineProps({
  modelValue: { type: String, default: '' },
  height: { type: String, default: '480px' },
  placeholder: { type: String, default: '写解题思路（支持 Markdown 与公式）' }
})
const emit = defineEmits(['update:modelValue'])

// 编辑器内部看到的是可直接加载的 blob 地址，写回时还原成 asset://id 持久化
const inner = computed({
  get() {
    return assetsToUrls(props.modelValue || '', state.assetUrls)
  },
  set(val) {
    emit('update:modelValue', urlsToAssets(val, state.assetUrls))
  }
})

const toolbars = [
  'bold', 'italic', 'strikeThrough', '-',
  'title', 'quote', 'unorderedList', 'orderedList', '-',
  'code', 'codeRow', 'link', 'image', 'table', 'katex', '-',
  'revoke', 'next', 'preview'
]

async function onUploadImg(files, callback) {
  const urls = []
  for (const file of files) {
    try {
      const id = await addAssetFromBlob(file, file.name || 'image.png')
      urls.push(state.assetUrls[id])
    } catch (e) {
      toast('图片保存失败：' + (e.message || e), 'error')
    }
  }
  callback(urls)
}
</script>

<template>
  <div class="md-editor-wrap" :style="{ height }">
    <MdEditor
      v-model="inner"
      language="zh-CN"
      theme="light"
      preview-theme="github"
      code-theme="atom"
      :toolbars="toolbars"
      :placeholder="placeholder"
      :show-code-row-number="true"
      :no-mermaid="true"
      :no-prettier="true"
      :no-echarts="true"
      :on-upload-img="onUploadImg"
      style="height: 100%"
    />
  </div>
</template>

<style scoped>
.md-editor-wrap {
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
  background: #fff;
}
.md-editor-wrap :deep(.md-editor) {
  border: 0;
  border-radius: 0;
  --md-color: var(--ink);
  --md-hover-color: var(--primary);
  --md-bk-color: #fff;
  --md-border-color: var(--line);
  --md-border-hover-color: #C9D7FF;
  --md-border-active-color: var(--primary);
  font-family: var(--sans);
}
.md-editor-wrap :deep(.md-editor-toolbar-wrapper) {
  border-bottom: 1px solid var(--line);
  background: #FAFBFD;
}
.md-editor-wrap :deep(.md-editor-preview-wrapper) {
  background: #fff;
}
.md-editor-wrap :deep(.md-editor-preview) {
  font-family: var(--sans);
  font-size: 14px;
  line-height: 1.75;
}
.md-editor-wrap :deep(.md-editor-preview pre) {
  border-radius: 10px;
}
.md-editor-wrap :deep(.md-editor-input-wrapper textarea) {
  font-family: var(--mono);
  font-size: 13.5px;
  line-height: 1.7;
}
</style>