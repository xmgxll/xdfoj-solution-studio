<script setup>
import { onMounted, onBeforeUnmount, watch, ref } from 'vue'
import { EditorView, basicSetup } from 'codemirror'
import { EditorState, Compartment } from '@codemirror/state'
import { cpp } from '@codemirror/lang-cpp'
import { python } from '@codemirror/lang-python'
import { oneDark } from '@codemirror/theme-one-dark'
import { keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'

const props = defineProps({
  modelValue: { type: String, default: '' },
  lang: { type: String, default: 'cpp' },
  height: { type: String, default: '320px' },
  readonly: { type: Boolean, default: false }
})
const emit = defineEmits(['update:modelValue'])

const host = ref(null)
let view = null
const langConf = new Compartment()

const darkTheme = EditorView.theme({
  '&': { backgroundColor: '#0F172A', color: '#E2E8F0', height: '100%', fontSize: '13.5px' },
  '.cm-scroller': { fontFamily: 'var(--mono), Consolas, monospace', lineHeight: '1.65', overflow: 'auto' },
  '.cm-content': { padding: '12px 0', caretColor: '#93C5FD' },
  '.cm-gutters': { backgroundColor: '#0B1222', color: '#5B6B85', border: 'none', paddingRight: '4px' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 14px', minWidth: '32px' },
  '.cm-activeLine': { backgroundColor: 'rgba(148,163,184,.08)' },
  '.cm-activeLineGutter': { backgroundColor: 'rgba(148,163,184,.10)', color: '#CBD5E1' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: 'rgba(61,99,245,.38) !important' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#93C5FD' },
  '.cm-tooltip': { backgroundColor: '#1E293B', border: '1px solid #334155', color: '#E2E8F0' },
  '.cm-panels': { backgroundColor: '#0B1222', color: '#E2E8F0' },
  '.cm-foldGutter .cm-gutterElement': { color: '#64748B', cursor: 'pointer' }
}, { dark: true })

function langExt(lang) {
  return String(lang).toLowerCase() === 'python' ? python() : cpp()
}

function buildState(doc) {
  return EditorState.create({
    doc,
    extensions: [
      keymap.of([indentWithTab]),
      basicSetup,
      oneDark,
      darkTheme,
      EditorState.tabSize.of(4),
      EditorState.readOnly.of(props.readonly),
      langConf.of(langExt(props.lang)),
      EditorView.lineWrapping,
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((tr) => tr.annotation && tr.annotation('external'))) {
          emit('update:modelValue', u.state.doc.toString())
        }
      })
    ]
  })
}

onMounted(() => {
  view = new EditorView({
    state: buildState(props.modelValue || ''),
    parent: host.value
  })
})

watch(() => props.lang, (lang) => {
  if (!view) return
  view.dispatch({ effects: langConf.reconfigure(langExt(lang)) })
})

watch(() => props.modelValue, (val) => {
  if (!view) return
  const cur = view.state.doc.toString()
  if ((val || '') === cur) return
  view.dispatch({ changes: { from: 0, to: cur.length, insert: val || '' } })
})

onBeforeUnmount(() => {
  view?.destroy()
  view = null
})
</script>

<template>
  <div ref="host" class="code-editor" :style="{ height }"></div>
</template>

<style scoped>
.code-editor {
  border-radius: 12px;
  overflow: hidden;
  background: #0F172A;
  border: 1px solid #1E293B;
  text-align: left;
}
.code-editor :deep(.cm-editor) {
  height: 100%;
}
</style>