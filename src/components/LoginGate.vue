<script setup>
import { ref, computed } from 'vue'
import { ojAuth, loginOjFromBrowser, loginOjByToken } from '../lib/teams'

const browserBusy = ref(false)
const tokenBusy = ref(false)
const showToken = ref(false)
const tokenInput = ref('')
const localError = ref('')

const alertText = computed(() => {
  if (localError.value) return localError.value
  if (ojAuth.expired) return ojAuth.error || '教师登录已过期，请重新读取'
  if (ojAuth.error) return ojAuth.error
  return ''
})
const alertKind = computed(() => (ojAuth.expired && !localError.value ? 'warn' : 'err'))

async function doBrowserLogin() {
  if (browserBusy.value || tokenBusy.value) return
  browserBusy.value = true
  localError.value = ''
  try {
    await loginOjFromBrowser()
  } catch (e) {
    localError.value = e.message || '读取教师登录态失败'
  } finally {
    browserBusy.value = false
  }
}

async function doTokenLogin() {
  const token = tokenInput.value.trim()
  if (!token || tokenBusy.value || browserBusy.value) return
  tokenBusy.value = true
  localError.value = ''
  try {
    await loginOjByToken(token)
    tokenInput.value = ''
    showToken.value = false
  } catch (e) {
    localError.value = e.message || '令牌登录失败'
  } finally {
    tokenBusy.value = false
  }
}

function toggleToken() {
  showToken.value = !showToken.value
  localError.value = ''
}
</script>

<template>
  <div class="gate-page">
    <header class="gate-top">
      <div class="brand">
        <div class="brand-logo">解</div>
        <div>
          <div class="brand-name">题解工坊</div>
          <div class="brand-sub">XDFOJ 题解系统</div>
        </div>
      </div>
      <div class="gate-pill">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
        仅限新东方 OJ 教师账号
      </div>
    </header>

    <main class="gate-wrap">
      <section class="gate-card">
        <aside class="gate-left">
          <div class="kicker">XDFOJ · 教师端</div>
          <h1>用新东方 OJ<br />教师账号登录</h1>
          <p class="lead">登录后才能使用题库、团队与导出。</p>
          <ul class="points">
            <li><span class="no">01</span><span>只读取本机浏览器的教师登录态</span></li>
            <li><span class="no">02</span><span>令牌只保存在本机</span></li>
            <li><span class="no">03</span><span>未登录无法访问系统与接口</span></li>
          </ul>
          <div class="left-foot">XDFOJ SOLUTION STUDIO</div>
        </aside>

        <div class="gate-right">
          <div class="form-kicker">TEACHER SIGN IN</div>
          <h2>教师账号登录</h2>
          <p class="form-desc">先在 Edge / Chrome 登录新东方 OJ，再读取登录态。</p>

          <div v-if="alertText" class="gate-alert" :class="alertKind">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v5M12 16.5h.01"/></svg>
            <span>{{ alertText }}</span>
          </div>

          <button class="btn-primary" type="button" :disabled="browserBusy || tokenBusy" @click="doBrowserLogin">
            <span v-if="browserBusy" class="spin"></span>
            <svg v-else width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>
            {{ browserBusy ? '正在读取登录态…' : '读取本机浏览器教师登录态' }}
          </button>
          <div class="btn-hint">自动识别已登录的教师账号</div>
          <button class="token-link" type="button" @click="toggleToken">
            {{ showToken ? '收起令牌登录' : '读取失败？改用令牌登录' }}
          </button>

          <div v-if="showToken" class="token-box">
            <textarea
              v-model="tokenInput"
              class="token-area"
              rows="3"
              spellcheck="false"
              placeholder="粘贴 localStorage.token"
              aria-label="新东方 OJ 登录令牌"
            ></textarea>
            <div class="token-help">
              在新东方 OJ 页面按 <code>F12</code>，执行 <code>localStorage.getItem('token')</code>，粘贴引号里的内容。
            </div>
            <button class="token-submit" type="button" :disabled="!tokenInput.trim() || tokenBusy || browserBusy" @click="doTokenLogin">
              <span v-if="tokenBusy" class="spin"></span>
              {{ tokenBusy ? '校验中…' : '用令牌登录' }}
            </button>
          </div>

          <div class="open-row">
            <div>
              <b>还没登录新东方 OJ？</b>
              <span>去浏览器完成教师登录后再回来</span>
            </div>
            <a class="open-link" href="https://code.xdf.cn/oj/" target="_blank" rel="noopener">
              打开新东方 OJ
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M8 7h9v9"/></svg>
            </a>
          </div>
          <div class="safe-line">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
            只读取 code.xdf.cn 登录态，令牌不写进浏览器
          </div>
        </div>
      </section>
    </main>

    <footer class="gate-copy">题解工坊 · 本地运行 · 仅限教师账号访问</footer>
  </div>
</template>

<style scoped>
.gate-page {
  --primary: #3D63F5;
  --primary-600: #2C4FE0;
  --primary-50: #EDF2FF;
  --bg: #F5F6F9;
  --ink: #1B2437;
  --ink-2: #5C6780;
  --ink-3: #8E97AB;
  --line: #E5E9F1;
  --line-2: #EEF1F6;
  --navy: #16264E;
  --green: #12A160;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--ink);
}
.gate-top {
  display: flex; align-items: center; justify-content: space-between;
  padding: 28px 44px 0;
}
.brand { display: flex; align-items: center; gap: 11px; }
.brand-logo {
  width: 38px; height: 38px; border-radius: 10px; background: var(--primary);
  color: #fff; display: flex; align-items: center; justify-content: center;
  font-size: 18px; font-weight: 800;
}
.brand-name { font-size: 17px; font-weight: 800; line-height: 1.25; letter-spacing: .2px; }
.brand-sub { font-size: 11.5px; color: var(--ink-3); line-height: 1.45; margin-top: 1px; }
.gate-pill {
  display: inline-flex; align-items: center; gap: 7px;
  height: 32px; padding: 0 13px; border-radius: 999px;
  background: #fff; border: 1px solid var(--line);
  font-size: 12.5px; font-weight: 600; color: var(--ink-2);
}
.gate-pill svg { color: var(--ink-3); }
.gate-wrap {
  flex: 1; display: flex; align-items: center; justify-content: center;
  padding: 34px 44px 26px;
}
.gate-card {
  width: 990px; min-height: 586px;
  display: grid; grid-template-columns: 0.92fr 1.08fr;
  background: #fff; border: 1px solid var(--line); border-radius: 20px;
  overflow: hidden;
}
.gate-left {
  position: relative; overflow: hidden;
  background: var(--navy); color: #fff;
  padding: 46px 42px 36px;
  display: flex; flex-direction: column;
}
.gate-left::after {
  content: "解"; position: absolute; right: -22px; bottom: -62px;
  font-size: 250px; font-weight: 800; line-height: 1;
  color: rgba(255, 255, 255, .035); pointer-events: none;
}
.kicker {
  display: inline-flex; align-items: center; gap: 10px;
  font-size: 11.5px; font-weight: 700; letter-spacing: 1.6px;
  color: rgba(255, 255, 255, .62); text-transform: uppercase;
}
.kicker::before { content: ""; width: 26px; height: 2px; background: #5B7CFF; border-radius: 2px; }
.gate-left h1 {
  margin: 44px 0 14px;
  font-size: 34px; line-height: 1.36; font-weight: 800; letter-spacing: .4px;
}
.gate-left .lead { margin: 0; font-size: 14px; line-height: 1.75; color: rgba(255, 255, 255, .78); }
.points { list-style: none; margin: 40px 0 0; padding: 0; display: flex; flex-direction: column; }
.points li {
  display: flex; align-items: center; gap: 13px;
  padding: 12px 0; border-top: 1px solid rgba(255, 255, 255, .10);
  font-size: 13px; color: rgba(255, 255, 255, .86);
}
.points li:last-child { border-bottom: 1px solid rgba(255, 255, 255, .10); }
.points .no { font-family: Consolas, monospace; font-size: 11px; letter-spacing: .6px; color: #8AA2FF; flex: none; }
.left-foot {
  margin-top: auto; padding-top: 26px;
  font-size: 10.5px; letter-spacing: 2px; font-weight: 700;
  color: rgba(255, 255, 255, .38);
}
.gate-right { padding: 46px 50px 36px; display: flex; flex-direction: column; background: #fff; }
.form-kicker { font-size: 11.5px; font-weight: 700; letter-spacing: 1.4px; color: var(--ink-3); }
.gate-right h2 { margin: 9px 0 8px; font-size: 25px; font-weight: 800; letter-spacing: -.2px; }
.form-desc { margin: 0; font-size: 13.5px; line-height: 1.7; color: var(--ink-2); }
.gate-alert {
  display: flex; align-items: flex-start; gap: 7px;
  margin-top: 16px; padding: 10px 12px; border-radius: 10px;
  font-size: 12.5px; line-height: 1.6;
}
.gate-alert svg { flex: none; margin-top: 2px; }
.gate-alert.err { background: #FFF4F2; border: 1px solid #F6D9D4; color: #9B2C24; }
.gate-alert.warn { background: #FFF7EC; border: 1px solid #F6E2C8; color: #A35A0A; }
.btn-primary {
  margin-top: 29px; width: 100%; height: 50px; border: 0; border-radius: 12px;
  background: var(--primary); color: #fff;
  display: inline-flex; align-items: center; justify-content: center; gap: 9px;
  font-size: 14.5px; font-weight: 700; letter-spacing: .2px;
  transition: background .15s;
}
.btn-primary:hover:not(:disabled) { background: var(--primary-600); }
.btn-primary:disabled { opacity: .6; cursor: not-allowed; }
.btn-hint { margin-top: 9px; text-align: center; font-size: 12px; color: var(--ink-3); }
.token-link {
  margin: 17px auto 0; border: 0; background: transparent; padding: 0;
  font-size: 12.5px; font-weight: 700; color: var(--primary);
}
.token-link:hover { text-decoration: underline; }
.token-box { margin-top: 14px; display: flex; flex-direction: column; gap: 10px; }
.token-area {
  width: 100%; resize: vertical; min-height: 78px; outline: none;
  border: 1px solid var(--line); border-radius: 10px; background: #FAFBFD;
  padding: 10px 12px; font-family: Consolas, monospace; font-size: 12.5px; color: var(--ink);
}
.token-area:focus { border-color: #9DB6FF; box-shadow: 0 0 0 3px rgba(61, 99, 245, .10); }
.token-help { font-size: 12px; line-height: 1.75; color: var(--ink-3); }
.token-help code {
  background: #F1F4FA; border: 1px solid var(--line); border-radius: 5px;
  padding: 0 4px; font-size: 11.5px; color: var(--ink-2);
}
.token-submit {
  height: 38px; border-radius: 10px; border: 1px solid #D9E4FF;
  background: var(--primary-50); color: var(--primary); font-size: 13px; font-weight: 700;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
}
.token-submit:disabled { opacity: .5; cursor: not-allowed; }
.open-row {
  margin-top: auto;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 13px 14px; border: 1px solid var(--line-2); border-radius: 12px;
  background: #FAFBFD;
}
.open-row b { display: block; font-size: 12.5px; font-weight: 700; color: var(--ink); }
.open-row span { display: block; font-size: 11.5px; color: var(--ink-3); margin-top: 2px; line-height: 1.5; }
.open-link {
  display: inline-flex; align-items: center; gap: 5px; flex: none;
  height: 34px; padding: 0 11px; border-radius: 9px;
  background: #fff; border: 1px solid var(--line);
  font-size: 12.5px; font-weight: 700; color: var(--ink); white-space: nowrap;
}
.open-link:hover { border-color: #C7D4F5; color: var(--primary); }
.safe-line {
  display: flex; align-items: center; justify-content: center; gap: 6px;
  margin-top: 13px; font-size: 11.5px; color: var(--ink-3);
}
.safe-line svg { color: var(--green); }
.gate-copy {
  padding: 0 44px 22px; text-align: center;
  font-size: 11.5px; color: #A4ACBC; letter-spacing: .3px;
}
.spin {
  width: 14px; height: 14px; border-radius: 50%; display: inline-block;
  border: 2px solid rgba(255, 255, 255, .45); border-top-color: #fff;
  animation: gate-spin .7s linear infinite;
}
.token-submit .spin { border-color: rgba(61, 99, 245, .25); border-top-color: var(--primary); }
@keyframes gate-spin { to { transform: rotate(360deg); } }

@media (max-width: 900px) {
  .gate-top { padding: 20px 18px 0; }
  .gate-pill { display: none; }
  .gate-wrap { padding: 22px 16px; align-items: flex-start; }
  .gate-card { width: 100%; min-height: 0; grid-template-columns: 1fr; border-radius: 18px; }
  .gate-left { padding: 26px 24px 22px; }
  .gate-left::after { display: none; }
  .gate-left h1 { margin: 16px 0 8px; font-size: 25px; }
  .points, .left-foot { display: none; }
  .gate-right { padding: 24px; }
  .gate-right h2 { font-size: 22px; }
  .open-row { margin-top: 24px; }
  .open-row span { display: none; }
  .safe-line { align-items: flex-start; text-align: left; }
  .gate-copy { padding: 0 16px 18px; }
}
</style>