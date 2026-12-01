/**
 * dsh-window-manager —— 宿主半。
 *
 * 这个插件不做任何宿主侧的事：
 *   - 没有持久化（状态在浏览器 localStorage 里）
 *   - 没有 HTTP 路由
 *   - 没有系统提示词段
 *
 * 它存在的唯一理由：DSH 的插件需要宿主半，
 * 客户端半（client.js）才有一个「被挂上去的宿主」。
 *
 * @module dsh-window-manager
 */

export const name = 'window-manager'

export const inject = []

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function apply(ctx, config = {}) {
  // 故意的空。
  // 客户端半通过 package.json 的 exports["./client"] 被 DSH 模块系统加载。
}

export default { name, inject, apply }
