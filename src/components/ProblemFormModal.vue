<script setup>
// 添加 / 编辑题目：只登记「题号 + 所属题单」
// 题面不保存到本地数据库；保存前会实时向 XDFOJ 校验题号，能取到题面才允许保存。
import { reactive, ref, watch, computed } from 'vue'
import Modal from './Modal.vue'
import Icon from './Icon.vue'
import { state, addProblem, updateProblem, toast, stmtKey, statementOf } from '../lib/store'
import { refreshStatement } from '../lib/api'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  problem: { type: Object, default: null }
})
const emit = defineEmits(['update:modelValue', 'saved'])

const form = reactive({ ojId: '', listName: '' })
const saving = ref(false)
const validating = ref(false)
const errorMsg = ref('')
const isEdit = computed(() => !!props.problem)

const normalizedId = computed(() => stmtKey(form.ojId))
const duplicate = computed(() => {
  if (!normalizedId.value) return null
  return state.problems.find((p) => stmtKey(p.ojId) === normalizedId.value && p.id !== props.problem?.id) || null
})

watch(() => props.modelValue, (open) => {
  if (!open) return
  errorMsg.value = ''
  validating.value = false
  saving.value = false
  form.ojId = props.problem?.ojId || ''
  form.listName = props.problem?.listName || ''
})

async function save() {
  const ojId = normalizedId.value
  if (!ojId) {
    errorMsg.value = '请填写题号（如 P1010）'
    toast('请填写题号', 'error')
    return
  }
  if (duplicate.value) {
    errorMsg.value = `题号 ${ojId} 已在题库中（${duplicate.value.listName || '未归入题单'}），请直接打开原题或更换题号`
    toast(errorMsg.value, 'error')
    return
  }
  errorMsg.value = ''
  saving.value = true
  try {
    // 题号未变且本次会话已取到题面：无需重复校验
    const unchanged = isEdit.value && stmtKey(props.problem.ojId) === ojId && !!statementOf({ ojId })
    if (!unchanged) {
      validating.value = true
      try {
        await refreshStatement(ojId)
      } catch (e) {
        errorMsg.value = '无法在 OJ 获取该题面：' + (e.message || String(e))
        toast(errorMsg.value, 'error')
        return
      } finally {
        validating.value = false
      }
    }
    const patch = { ojId, listName: form.listName.trim() }
    let saved
    if (isEdit.value) saved = await updateProblem(props.problem.id, patch, { silent: true })
    else saved = await addProblem(patch, { silent: true })
    toast(isEdit.value ? (unchanged ? '题目信息已更新' : `已更新为 ${ojId}`) : `已登记题号 ${ojId}（题面实时获取，不保存到本地）`)
    emit('saved', saved)
    emit('update:modelValue', false)
  } catch (e) {
    errorMsg.value = '保存失败：' + (e.message || String(e))
    toast(errorMsg.value, 'error')
  } finally {
    saving.value = false
    validating.value = false
  }
}
</script>

<template>
  <Modal :model-value="modelValue" :title="isEdit ? '编辑题目信息' : '添加题目（按题号绑定）'" @update:model-value="emit('update:modelValue', $event)">
    <div class="form-grid">
      <div class="field">
        <label>题号（XDFOJ ID）<span class="req">*</span></label>
        <input
          v-model="form.ojId"
          class="input mono"
          placeholder="如 P1010"
          autocomplete="off"
          spellcheck="false"
          @keyup.enter="save"
        />
      </div>
      <div class="field">
        <label>所属题单 / 讲次</label>
        <input v-model="form.listName" class="input" placeholder="如：CSP-J 冲刺第 3 讲" />
      </div>
      <div class="span-2 form-tip">
        <Icon name="info" :size="16" />
        <div>
          本地只保存<b>题号与题解</b>，不保存题面。保存前会实时向 XDFOJ 校验该题号，打开页面或导出 PDF 时自动获取最新题面（标题、描述、样例等）。
        </div>
      </div>
      <div v-if="duplicate" class="span-2 form-err">
        <Icon name="alert" :size="16" />
        <span>题号 <b class="mono">{{ normalizedId }}</b> 已在题库中（{{ duplicate.listName || '未归入题单' }}），请直接打开原题或更换题号。</span>
      </div>
      <div v-else-if="errorMsg" class="span-2 form-err">
        <Icon name="alert" :size="16" />
        <span>{{ errorMsg }}</span>
      </div>
    </div>
    <template #footer>
      <button class="btn" type="button" :disabled="saving" @click="emit('update:modelValue', false)">取消</button>
      <button class="btn btn-primary" type="button" :disabled="saving || !!duplicate" @click="save">
        <span v-if="saving" class="spin"></span><Icon v-else name="save" :size="15" />
        {{ validating ? '正在校验题号…' : (saving ? '保存中…' : (isEdit ? '保存修改' : '校验并添加')) }}
      </button>
    </template>
  </Modal>
</template>

<style scoped>
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 16px; }
.span-2 { grid-column: span 2; }
.req { color: var(--red); }
.form-tip {
  display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: 10px;
  background: #F5F8FF; border: 1px solid #DCE6FF; color: var(--ink-2); font-size: 12.5px; line-height: 1.6;
}
.form-tip .ic, .form-err .ic { flex: none; margin-top: 2px; color: var(--primary); }
.form-tip b { color: var(--ink); }
.form-err {
  display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: 10px;
  background: #FFF6F5; border: 1px solid #F6D2CE; color: #B42318; font-size: 12.5px; line-height: 1.6;
}
.form-err .ic { color: var(--red); }
@media (max-width: 620px) { .form-grid { grid-template-columns: 1fr; } .span-2 { grid-column: span 1; } }
</style>