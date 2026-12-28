<script setup>
import { reactive, ref, watch, computed } from 'vue'
import Modal from './Modal.vue'
import Icon from './Icon.vue'
import { DIFFICULTIES, DIFF_COLORS } from '../lib/utils'
import { addProblem, updateProblem, toast } from '../lib/store'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  problem: { type: Object, default: null }
})
const emit = defineEmits(['update:modelValue', 'saved'])

const form = reactive({
  ojId: '', title: '', difficulty: 'CSP-J-', timeLimit: '1000 MS', memoryLimit: '256 MB',
  tagsText: '', listName: '', description: '', inputDesc: '', outputDesc: '', hint: '',
  samples: [{ input: '', output: '' }]
})
const saving = ref(false)
const isEdit = computed(() => !!props.problem)

watch(() => props.modelValue, (open) => {
  if (!open) return
  const p = props.problem
  form.ojId = p?.ojId || ''
  form.title = p?.title || ''
  form.difficulty = p?.difficulty || 'CSP-J-'
  form.timeLimit = p?.timeLimit || '1000 MS'
  form.memoryLimit = p?.memoryLimit || '256 MB'
  form.tagsText = (p?.tags || []).join('、')
  form.listName = p?.listName || ''
  form.description = p?.description || ''
  form.inputDesc = p?.inputDesc || ''
  form.outputDesc = p?.outputDesc || ''
  form.hint = p?.hint || ''
  form.samples = p?.samples?.length ? p.samples.map((s) => ({ ...s })) : [{ input: '', output: '' }]
})

function addSample() { form.samples.push({ input: '', output: '' }) }
function removeSample(i) {
  form.samples.splice(i, 1)
  if (!form.samples.length) form.samples.push({ input: '', output: '' })
}

async function save() {
  if (!form.title.trim()) {
    toast('请填写题目标题', 'error')
    return
  }
  saving.value = true
  try {
    const tags = form.tagsText.split(/[,，、\s]+/).map((t) => t.trim()).filter(Boolean)
    const samples = form.samples.map((s) => ({ input: s.input || '', output: s.output || '' })).filter((s) => s.input || s.output)
    const patch = {
      ojId: form.ojId.trim(),
      ojUrl: form.ojId.trim() ? `https://code.xdf.cn/oj/problem/${form.ojId.trim()}` : '',
      title: form.title.trim(),
      difficulty: form.difficulty,
      timeLimit: form.timeLimit.trim() || '1000 MS',
      memoryLimit: form.memoryLimit.trim() || '256 MB',
      tags,
      listName: form.listName.trim(),
      description: form.description,
      inputDesc: form.inputDesc,
      outputDesc: form.outputDesc,
      samples,
      hint: form.hint
    }
    let saved
    if (isEdit.value) saved = await updateProblem(props.problem.id, patch, { silent: true })
    else saved = await addProblem(patch)
    toast(isEdit.value ? '题目信息已更新' : '已添加到题库')
    emit('saved', saved)
    emit('update:modelValue', false)
  } catch (e) {
    toast('保存失败：' + (e.message || e), 'error')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Modal :model-value="modelValue" :title="isEdit ? '编辑题目信息' : '手动添加题目'" wide @update:model-value="emit('update:modelValue', $event)">
    <div class="form-grid">
      <div class="field">
        <label>题号（XDFOJ ID）</label>
        <input v-model="form.ojId" class="input mono" placeholder="如 P1024，可留空" />
      </div>
      <div class="field">
        <label>题目标题 <span class="req">*</span></label>
        <input v-model="form.title" class="input" placeholder="如：区间求和" />
      </div>
      <div class="field">
        <label>难度</label>
        <select v-model="form.difficulty" class="select">
          <option v-for="d in DIFFICULTIES" :key="d" :value="d">{{ d }}</option>
        </select>
      </div>
      <div class="field">
        <label>所属题单 / 讲次</label>
        <input v-model="form.listName" class="input" placeholder="如：CSP-J 冲刺第 3 讲" />
      </div>
      <div class="field">
        <label>时间限制</label>
        <input v-model="form.timeLimit" class="input" placeholder="1000 MS" />
      </div>
      <div class="field">
        <label>内存限制</label>
        <input v-model="form.memoryLimit" class="input" placeholder="256 MB" />
      </div>
      <div class="field span-2">
        <label>知识点标签（用空格或顿号分隔）</label>
        <div class="tag-preview" v-if="form.tagsText.trim()">
          <span v-for="t in form.tagsText.split(/[,，、\s]+/).filter(Boolean)" :key="t" class="chip static">{{ t }}</span>
        </div>
        <input v-model="form.tagsText" class="input" placeholder="高精度 字符串 模拟" />
      </div>
      <div class="field span-2">
        <label>题目描述（支持 Markdown）</label>
        <textarea v-model="form.description" class="textarea" rows="4" placeholder="题面描述…"></textarea>
      </div>
      <div class="field">
        <label>输入描述</label>
        <textarea v-model="form.inputDesc" class="textarea" rows="2"></textarea>
      </div>
      <div class="field">
        <label>输出描述</label>
        <textarea v-model="form.outputDesc" class="textarea" rows="2"></textarea>
      </div>
      <div class="field span-2">
        <div class="row-between">
          <label class="field-label">样例</label>
          <button type="button" class="btn btn-xs btn-soft" @click="addSample"><Icon name="plus" :size="13" /> 添加一组样例</button>
        </div>
        <div v-for="(s, i) in form.samples" :key="i" class="sample-row">
          <div class="sample-cell">
            <span class="mini-label">输入 #{{ i + 1 }}</span>
            <textarea v-model="s.input" class="textarea mono" rows="2"></textarea>
          </div>
          <div class="sample-cell">
            <span class="mini-label">输出 #{{ i + 1 }}</span>
            <textarea v-model="s.output" class="textarea mono" rows="2"></textarea>
          </div>
          <button type="button" class="btn btn-icon btn-ghost sample-del" title="删除该样例" @click="removeSample(i)"><Icon name="x" :size="15" /></button>
        </div>
      </div>
      <div class="field span-2">
        <label>提示</label>
        <textarea v-model="form.hint" class="textarea" rows="2"></textarea>
      </div>
    </div>
    <template #footer>
      <button class="btn" type="button" @click="emit('update:modelValue', false)">取消</button>
      <button class="btn btn-primary" type="button" :disabled="saving" @click="save">
        <span v-if="saving" class="spin"></span><Icon v-else name="save" :size="15" /> {{ isEdit ? '保存修改' : '添加到题库' }}
      </button>
    </template>
  </Modal>
</template>

<style scoped>
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 16px; }
.span-2 { grid-column: span 2; }
.req { color: var(--red); }
.tag-preview { display: flex; gap: 6px; flex-wrap: wrap; }
.sample-row { display: flex; gap: 10px; align-items: flex-start; margin-top: 8px; }
.sample-cell { flex: 1; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.mini-label { font-size: 11.5px; color: var(--ink-3); font-weight: 600; }
.sample-row .textarea { min-height: 56px; font-size: 12.5px; }
.sample-del { margin-top: 20px; flex: none; color: var(--ink-3); }
.sample-del:hover { color: var(--red); border-color: #F6D2CE; background: #FFF8F7; }
@media (max-width: 620px) { .form-grid { grid-template-columns: 1fr; } .span-2 { grid-column: span 1; } }
</style>