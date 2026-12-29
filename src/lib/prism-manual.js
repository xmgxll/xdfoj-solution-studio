// 必须在 @wangeditor/editor 之前求值：关闭 Prism 模块加载时的全局自动高亮
// 否则它会在路由切换时扫描旧页面 DOM，遇到旧代码块可能抛出 tokenizePlaceholders 异常
if (typeof window !== 'undefined') {
  window.Prism = window.Prism || {}
  window.Prism.manual = true
}