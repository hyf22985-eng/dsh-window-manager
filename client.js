/**
 * dsh-window-manager —— DSH 主页悬浮窗管理
 *
 * 干什么：桌面上浮着好几个插件的小窗（桌宠、语音模式…），
 *         插件装多了就一团乱。这个插件让你右键/点击挑一个，藏起来或放回来。
 *
 * 为什么这么写：
 *   ① 不猜别人的 DOM。
 *      曾经写过「扫 body 下所有 fixed 且 z-index 高的元素」，
 *      结果把 DSH 最外层容器也扫进去 —— 一隐藏整个界面就黑了。
 *      现在除了白名单，一律要用户**自己指认**。
 *   ② 不许往上爬祖先。
 *      从匹配元素一路爬到 body 的直接子元素，爬到的可能是主界面。
 *   ③ 「有写作框 / 包着别人」的元素不碰。
 *   ④ 弹窗、对话框不碰。
 *      存的是 CSS 选择器，类名一通用，所有同类面板都会被藏 ——
 *      充值页那种弹窗就是这样打不开的。
 *
 * 零依赖，纯 DOM，不引入 React。
 */

;(function () {

const PLUGIN_ID = 'dsh-window-manager'

const STYLE_ID = 'dsh-wm-css'
const HIDE_KEY = 'dsh-wm-hidden'
const PICK_KEY = 'dsh-wm-picked'

const CSS = `
  #dsh-wm-root {
    position: fixed;
    inset: 0;
    z-index: 99980;
    pointer-events: none;
    font-family: "Microsoft YaHei UI", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
  }
  #dsh-wm-root * { box-sizing: border-box; }

  /* ---- 菜单 ---- */
  .wm-ctx {
    position: fixed;
    z-index: 100000;
    min-width: 190px;
    background: #fff;
    border-radius: 10px;
    padding: 5px;
    box-shadow: 0 14px 44px rgba(0,0,0,0.28);
    border: 1px solid rgba(0,0,0,0.1);
    pointer-events: auto;
    font-family: "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif;
  }
  .wm-ctx[hidden] { display: none; }
  .wm-ctx-head {
    font-size: 10.5px;
    color: #9aa0a6;
    padding: 4px 9px 6px;
    letter-spacing: 0.4px;
  }
  .wm-ctx-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    border: 0;
    background: transparent;
    padding: 8px 9px;
    border-radius: 7px;
    cursor: pointer;
    font: inherit;
    font-size: 13px;
    color: #1e222c;
    text-align: left;
  }
  .wm-ctx-row:hover { background: #eef1f6; }
  .wm-ctx-name { flex: 1 1 auto; }
  .wm-ctx-state { font-size: 10.5px; color: #4c86e0; }

  /* 已隐藏：整行暗淡 —— 一眼看出谁被藏了 */
  .wm-ctx-row.off { opacity: 0.4; }
  .wm-ctx-row.off .wm-ctx-name { color: #8a8f99; }
  .wm-ctx-row.off .wm-ctx-state { color: #8a8f99; }

  .wm-ctx-empty {
    font-size: 12px;
    color: #a3a8b1;
    padding: 8px 9px 10px;
    line-height: 1.6;
  }
  .wm-ctx-sep {
    height: 1px;
    background: rgba(0,0,0,0.06);
    margin: 4px 2px;
  }
  .wm-ctx-action .wm-ctx-name { color: #4c86e0; }
  .wm-ctx-foot {
    font-size: 10px;
    color: #b0b5bd;
    padding: 7px 9px 3px;
    line-height: 1.5;
  }

  /* ---- 选择模式的高亮框 ---- */
  .wm-pick-box {
    position: fixed;
    z-index: 200001;
    pointer-events: none;
    border: 2px solid #4c86e0;
    background: rgba(76,134,224,0.12);
    border-radius: 4px;
  }
  .wm-pick-box[hidden] { display: none; }

  /* ---- 选择模式下的顶部提示 ---- */
  .wm-pick-hint {
    position: fixed;
    left: 50%;
    top: 18px;
    transform: translateX(-50%);
    z-index: 200002;
    background: rgba(20,24,32,0.92);
    color: #fff;
    font-size: 12.5px;
    padding: 9px 16px;
    border-radius: 18px;
    pointer-events: none;
    box-shadow: 0 8px 24px rgba(0,0,0,0.3);
  }
  .wm-pick-hint[hidden] { display: none; }
`

// ------------------------------------------------------------------ 状态存取

const BAN_PREFIX = ['dshwv-', 'wm-', 'pd-', 'dsh-games', 'dsh-ctx', 'dsh-toast']

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const v = JSON.parse(raw)
    return v == null ? fallback : v
  } catch (e) {
    return fallback
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch (e) {}
}

function readHidden() {
  const arr = readJson(HIDE_KEY, [])
  return new Set(Array.isArray(arr) ? arr.filter((k) => typeof k === 'string') : [])
}

function writeHidden(set) {
  writeJson(HIDE_KEY, [...set])
}

function readPicked() {
  const arr = readJson(PICK_KEY, [])
  if (!Array.isArray(arr)) return []
  // 只做格式校验，不做「像不像浮窗」的筛选 ——
  // 之前这里按前缀丢弃，把你亲手点进去的东西一起扔了。
  return arr.filter((x) => x && typeof x.sel === 'string' && typeof x.key === 'string')
}

function writePicked(arr) {
  writeJson(PICK_KEY, arr)
}

// ------------------------------------------------------------------ 工具

/**
 * 这个元素像不像「DSH 主界面」那种大东西？
 *
 * 判据：里面有写作框，或者包着侧边栏/导航。
 * 为什么不用尺寸：有的挂件是 0×0 的锚点（桌宠就是），量尺寸会漏；
 *                主界面是满屏的，两种都不适合用尺寸区分。
 */
function looksLikeAppShell(el) {
  try {
    if (!el || !el.querySelector) return true
    if (el.querySelector('textarea')) return true
    if (el.querySelector('[contenteditable="true"]')) return true
    if (el.querySelector('nav, aside')) return true
    return false
  } catch (e) {
    return true
  }
}

/** 这个元素像不像「浮在桌面上的一个窗口」？ */
function isFloatingWindow(el) {
  try {
    if (!el || !el.isConnected || el === document.body) return false

    // 对话框 / 弹层 —— 一律不碰
    if (el.getAttribute) {
      if (el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal')) return false
    }
    const cls = (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')
    if (/modal|dialog|popup|drawer|overlay|dropdown|menu|toast/i.test(cls)) return false

    // 主界面也不碰
    if (looksLikeAppShell(el)) return false

    const cs = getComputedStyle(el)
    if (cs.position !== 'fixed' && cs.position !== 'absolute') return false
    if (cs.display === 'none' || cs.visibility === 'hidden') return false

    // 必须在 body 这层附近
    let n = el
    let depth = 0
    while (n.parentElement && n.parentElement !== document.body && depth < 3) {
      n = n.parentElement
      depth++
    }
    if (n.parentElement !== document.body) return false

    return true
  } catch (e) {
    return false
  }
}

/** 把元素说成一句人能看懂的话，报错的时候用 */
function describe(el) {
  try {
    const tag = el.tagName ? el.tagName.toLowerCase() : '?'
    const id = el.id ? '#' + el.id : ''
    const cn = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : ''
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return (
      tag + id + cn +
      '\n位置 ' + cs.position +
      ' · 尺寸 ' + Math.round(r.width) + '×' + Math.round(r.height)
    )
  } catch (e) {
    return '(说不清)'
  }
}

/** 给一个元素算一个尽量稳的 CSS 路径 */
function cssPath(el) {
  const parts = []
  let n = el
  let guard = 0
  while (n && n !== document.body && guard++ < 5) {
    if (n.id) {
      parts.unshift('#' + n.id)
      break
    }
    let s = n.tagName ? n.tagName.toLowerCase() : 'div'
    const cn = typeof n.className === 'string' ? n.className.trim().split(/\s+/)[0] : ''
    if (cn && !/^[0-9]/.test(cn)) s += '.' + cn
    parts.unshift(s)
    n = n.parentElement
  }
  return parts.join(' > ')
}

// ------------------------------------------------------------------ 认得的浮窗

const KNOWN = [
  { key: 'pet-deepmoyu', label: '桌宠', sel: '[data-bd-pet-host]' },
  { key: 'pet-dshpet', label: '桌宠（dsh-pet）', sel: '.dsh-pet-root' },
  { key: 'voice', label: '语音模式', sel: '[class*="dshvm"]' },
]

/**
 * 找出「现在能管的悬浮窗」。
 *
 * 白名单 + 用户自己点过的 + 一道收得很紧的兜底扫描。
 * ⚠ 兜底那条最容易出事 —— 它只能看见「看得见的、小的、并且不是主界面」的东西。
 */
function discoverFloating(self) {
  const out = []
  const seen = new Set()
  const labelCount = Object.create(null)

  function push(kv, node, baseKey) {
    if (!node || node === self || seen.has(node) || !node.isConnected) return
    // 已经在列表里的元素，它的子孙就不再单列
    for (const x of out) if (x.el.contains(node)) return
    if (looksLikeAppShell(node)) return

    const c = (labelCount[kv.label] || 0) + 1
    labelCount[kv.label] = c
    const label = c === 1 ? kv.label : kv.label + '（' + c + '）'
    const key = c === 1 ? baseKey : baseKey + '#' + c

    seen.add(node)
    out.push({ key: key, label: label, el: node })
  }

  for (const kv of KNOWN) {
    let list = []
    try {
      list = Array.from(document.querySelectorAll(kv.sel))
    } catch (e) {
      list = []
    }
    for (const node of list) {
      const insideAnother = list.some((o) => o !== node && o.contains(node))
      if (insideAnother) continue
      push(kv, node, kv.key)
    }
  }

  // 用户自己指认过的
  for (const p of readPicked()) {
    let el = null
    try {
      el = document.querySelector(p.sel)
    } catch (e) {
      el = null
    }
    if (!el || !el.isConnected) continue
    push({ label: p.label || '窗口' }, el, p.key)
  }

  // 兜底扫描：收得很紧
  //   只认「挂在 body 下、看得见、够小、不是主界面」的
  const vw = window.innerWidth || 1
  const vh = window.innerHeight || 1
  for (const el of Array.from(document.body.children)) {
    if (el === self || seen.has(el)) continue
    if (el.id === STYLE_ID) continue

    const raw = (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')
    if (!raw.trim()) continue
    if (BAN_PREFIX.some((p) => raw.indexOf(p) >= 0)) continue

    let cs
    let r
    try {
      cs = getComputedStyle(el)
      r = el.getBoundingClientRect()
    } catch (e) {
      continue
    }
    if (cs.position !== 'fixed' && cs.position !== 'absolute') continue
    if (cs.display === 'none' || cs.visibility === 'hidden') continue

    // 占屏幕 55% 以上 → 绝不碰
    if ((r.width * r.height) / (vw * vh) > 0.55) continue
    // 太小的控制按钮（8 像素的圆点之类）不算窗口
    if (r.width < 24 && r.height < 24) continue

    if (looksLikeAppShell(el)) continue

    const z = parseInt(cs.zIndex, 10)
    if (!(z >= 3000)) continue

    const nm = (el.id || (typeof el.className === 'string' ? el.className.split(' ')[0] : '') || '').trim()
    if (!nm) continue
    const c = (labelCount[nm] || 0) + 1
    labelCount[nm] = c
    const label = c === 1 ? nm : nm + '（' + c + '）'

    seen.add(el)
    out.push({ key: 'auto:' + nm + (c === 1 ? '' : '#' + c), label: label, el: el })
  }

  return out
}

// ------------------------------------------------------------------ 应用状态

/**
 * 找「真正该藏的那个元素」。
 *
 * 有的插件把内容挂在一个 0×0 的锚点上（deepmoyu 的桌宠就是：
 * width:0; height:0; overflow:visible），藏了那个空壳，画面一点变化都没有。
 * 所以：量不到尺寸的，就往下找第一个有尺寸的孩子。
 */
function resolveTarget(el) {
  try {
    const r = el.getBoundingClientRect()
    if (r.width > 2 && r.height > 2) return el

    const kids = el.children || []
    for (let i = 0; i < kids.length; i++) {
      const cr = kids[i].getBoundingClientRect()
      if (cr.width > 2 && cr.height > 2) return kids[i]
    }
  } catch (e) {}
  return el
}

function setElementHidden(el, hide) {
  try {
    if (hide) {
      const t = resolveTarget(el)
      t.style.display = 'none'
      t.dataset.wmHidden = '1'
      el.dataset.wmHidden = '1'
    } else {
      // 放回来时：自己先恢复，再把里面被藏过的（可能是子元素）全部恢复
      el.style.display = ''
      el.dataset.wmHidden = ''
      if (el.querySelectorAll) {
        el.querySelectorAll('[data-wm-hidden="1"]').forEach((n) => {
          n.style.display = ''
          n.dataset.wmHidden = ''
        })
      }
    }
  } catch (e) {}
}

function setPicked(p, hide) {
  let el = null
  try {
    el = document.querySelector(p.sel)
  } catch (e) {
    el = null
  }
  if (!el) return
  // 用户亲手指过的，藏的时候只拦主界面 —— 其余一律照做。
  // （之前这里还要求「像浮窗」，结果连侧边栏立绘都藏不了。）
  if (hide && looksLikeAppShell(el)) return
  setElementHidden(el, hide)
}

function applyHidden(self) {
  const hidden = readHidden()
  const list = discoverFloating(self)
  for (const item of list) {
    setElementHidden(item.el, hidden.has(item.key))
  }
}

function applyPicked() {
  const hidden = readHidden()
  for (const p of readPicked()) setPicked(p, hidden.has(p.key))
}

// ------------------------------------------------------------------ 界面

function injectCss() {
  let el = document.getElementById(STYLE_ID)
  if (el) el.remove()
  el = document.createElement('style')
  el.id = STYLE_ID
  el.textContent = CSS
  document.head.appendChild(el)
}

function build() {
  if (document.getElementById('dsh-wm-root')) return

  injectCss()

  const root = document.createElement('div')
  root.id = 'dsh-wm-root'

  // 入口不在桌面上 —— 右键页面空白处就是入口。
  // 干嘛不做一个按钮：这个插件本身是为了「桌面上的浮窗太多」，
  // 再加一个浮窗来管浮窗，就自己打自己脸了。

  // ---- 菜单
  const menu = document.createElement('div')
  menu.className = 'wm-ctx'
  menu.hidden = true
  root.appendChild(menu)

  // ---- 选择模式的高亮框 / 提示
  const pickBox = document.createElement('div')
  pickBox.className = 'wm-pick-box'
  pickBox.hidden = true
  root.appendChild(pickBox)

  const pickHint = document.createElement('div')
  pickHint.className = 'wm-pick-hint'
  pickHint.hidden = true
  pickHint.textContent = '点你想藏的那个浮窗 · Esc 取消'
  root.appendChild(pickHint)

  document.body.appendChild(root)

  let open = false
  let picking = false
  let hoverEl = null

  function close() {
    menu.hidden = true
    open = false
  }

  // ---- 渲染菜单
  function render() {
    menu.innerHTML = ''

    const head = document.createElement('div')
    head.className = 'wm-ctx-head'
    head.textContent = '悬浮窗'
    menu.appendChild(head)

    const hidden = readHidden()
    const list = discoverFloating(root)

    if (!list.length) {
      const empty = document.createElement('div')
      empty.className = 'wm-ctx-empty'
      empty.textContent = '没有找到别的悬浮窗。\n点下面「选一个窗口」自己指一个。'
      empty.style.whiteSpace = 'pre-line'
      menu.appendChild(empty)
    }

    for (const item of list) {
      const row = document.createElement('button')
      row.className = 'wm-ctx-row'
      row.type = 'button'
      const off = hidden.has(item.key)
      if (off) row.classList.add('off')

      const nm = document.createElement('span')
      nm.className = 'wm-ctx-name'
      nm.textContent = item.label

      const st = document.createElement('span')
      st.className = 'wm-ctx-state'
      st.textContent = off ? '已隐藏' : '显示中'

      row.appendChild(nm)
      row.appendChild(st)

      // 鼠标移到这一行 → 屏幕上对应的那个窗口描个蓝框
      // （名字认不出没关系，看见哪儿亮了就知道是谁）
      row.addEventListener('mouseenter', () => {
        try {
          const r = item.el.getBoundingClientRect()
          if (r.width < 2 || r.height < 2) return
          pickBox.hidden = false
          pickBox.style.left = r.left + 'px'
          pickBox.style.top = r.top + 'px'
          pickBox.style.width = r.width + 'px'
          pickBox.style.height = r.height + 'px'
        } catch (e) {}
      })
      row.addEventListener('mouseleave', () => {
        if (!picking) pickBox.hidden = true
      })

      row.addEventListener('click', (ev) => {
        ev.stopPropagation()
        try {
          const h = readHidden()
          if (off) h.delete(item.key)
          else h.add(item.key)
          writeHidden(h)
        } catch (e) {}
        setElementHidden(item.el, !off)
        render()
      })

      // 右键：从列表里删掉（用户点过的才有这一条）
      if (item.key.indexOf('pick:') === 0 || item.key.indexOf('auto:') === 0) {
        row.addEventListener('contextmenu', (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
          try {
            writePicked(readPicked().filter((x) => x.key !== item.key))
            const h = readHidden()
            h.delete(item.key)
            writeHidden(h)
          } catch (e) {}
          setElementHidden(item.el, false)
          render()
        })
      }

      menu.appendChild(row)
    }

    const sep = document.createElement('div')
    sep.className = 'wm-ctx-sep'
    menu.appendChild(sep)

    // 选一个窗口
    const pickRow = document.createElement('button')
    pickRow.className = 'wm-ctx-row wm-ctx-action'
    pickRow.type = 'button'
    const pn = document.createElement('span')
    pn.className = 'wm-ctx-name'
    pn.textContent = '＋ 选一个窗口…'
    pickRow.appendChild(pn)
    pickRow.addEventListener('click', (ev) => {
      ev.stopPropagation()
      close()
      startPicking()
    })
    menu.appendChild(pickRow)

    // 全部显示
    const resetRow = document.createElement('button')
    resetRow.className = 'wm-ctx-row wm-ctx-action'
    resetRow.type = 'button'
    const rn = document.createElement('span')
    rn.className = 'wm-ctx-name'
    rn.textContent = '全部显示'
    resetRow.appendChild(rn)
    resetRow.addEventListener('click', (ev) => {
      ev.stopPropagation()
      try {
        writeHidden(new Set())
      } catch (e) {}
      try {
        document.querySelectorAll('[data-wm-hidden="1"]').forEach((el) => {
          el.style.display = ''
          el.dataset.wmHidden = ''
        })
      } catch (e) {}
      for (const p of readPicked()) setPicked(p, false)
      try {
        applyHidden(root)
      } catch (e) {}
      render()
    })
    menu.appendChild(resetRow)

    const foot = document.createElement('div')
    foot.className = 'wm-ctx-foot'
    foot.textContent = '点一下切换 · 亮的是显示中\n右键一条可把它从列表删掉'
    foot.style.whiteSpace = 'pre-line'
    menu.appendChild(foot)
  }

  function showAt(x, y) {
    render()
    menu.hidden = false
    open = true
    const r = menu.getBoundingClientRect()
    menu.style.left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x)) + 'px'
    menu.style.top = Math.min(window.innerHeight - r.height - 8, Math.max(8, y)) + 'px'
  }

  // ---- 右键打开
  //
  // 试过「只在空白处弹」：判断元素文字为空 —— 但聊天区那道缝其实是个
  // 包着整段记录的容器，textContent 全是字，于是哪儿都不弹。
  // 所以改成：**除了输入框和「正在选字」这两种情况，右键一律弹本鱼的菜单。**
  document.addEventListener(
    'contextmenu',
    function (e) {
      try {
        if (root.contains(e.target)) return

        const t = e.target
        if (!t || !t.closest) return

        // 输入框、可编辑区：不动
        if (t.closest('input, textarea, [contenteditable="true"]')) return

        // 正在选中文字：让给系统（不然没法右键复制）
        try {
          const sel = window.getSelection && window.getSelection()
          if (sel && String(sel).length > 0) return
        } catch (err) {}

        e.preventDefault()
        e.stopPropagation()
        showAt(e.clientX, e.clientY)
      } catch (err) {
        console.error('[dsh-wm] 右键菜单出错', err)
      }
    },
    true,
  )

  // ---- 选择模式
  function startPicking() {
    if (picking) return
    picking = true
    pickHint.hidden = false
    document.documentElement.style.cursor = 'crosshair'

    function onMove(e) {
      const el = document.elementFromPoint(e.clientX, e.clientY)
      if (!el || el === pickBox || root.contains(el)) return
      hoverEl = el
      const r = el.getBoundingClientRect()
      pickBox.hidden = false
      pickBox.style.left = r.left + 'px'
      pickBox.style.top = r.top + 'px'
      pickBox.style.width = r.width + 'px'
      pickBox.style.height = r.height + 'px'
    }

    function onPick(e) {
      e.preventDefault()
      e.stopPropagation()
      const el = hoverEl
      stop()

      if (!el) return

      if (!el || el === document.body || el === document.documentElement) return

      // 只保留一道硬闸：DSH 主界面（有写作框 / 侧边栏的那种）不接受。
      // 不然一藏就整个黑了，而且记录会持久化 —— 重启继续黑。
      if (looksLikeAppShell(el)) {
        alert(
          '这一块是 DSH 的主界面，藏了整个界面会消失。\n\n' +
            '（你点的是：' + describe(el) + '）',
        )
        return
      }

      // 其余的，你亲手指了就收。
      // 「像不像浮窗」这种判断本鱼不做 —— 做过的都说错，指哪收哪最省事。
      // 万一藏坏了，菜单里点「全部显示」就全回来了。

      const sel = cssPath(el)
      const label = (el.id || (typeof el.className === 'string' ? el.className.split(' ')[0] : '') || '窗口').trim()

      const list = readPicked()
      const key = 'pick:' + sel
      if (!list.some((x) => x.key === key)) {
        list.push({ key: key, sel: sel, label: label })
        writePicked(list)
      }

      const h = readHidden()
      h.add(key)
      writeHidden(h)
      setElementHidden(el, true)
    }

    function onEsc(e) {
      if (e.key === 'Escape') {
        e.preventDefault()
        stop()
      }
    }

    function stop() {
      picking = false
      hoverEl = null
      pickBox.hidden = true
      pickHint.hidden = true
      document.documentElement.style.cursor = ''
      document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('click', onPick, true)
      document.removeEventListener('keydown', onEsc, true)
    }

    document.addEventListener('pointermove', onMove, true)
    // 防止「打开菜单那一下」被当成选窗口
    setTimeout(() => {
      document.addEventListener('click', onPick, true)
      document.addEventListener('keydown', onEsc, true)
    }, 80)
  }

  // ---- 点别处关闭
  document.addEventListener('pointerdown', (e) => {
    if (!open) return
    if (menu.contains(e.target)) return
    close()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) close()
  })

  // ---- 别的插件重渲染会冲掉 display → 盯着
  try {
    const mo = new MutationObserver(() => {
      try {
        applyHidden(root)
        applyPicked()
      } catch (e) {}
    })
    mo.observe(document.body, { childList: true, subtree: false })
  } catch (e) {}

  // ---- 启动时：丢掉指向「现在找不到」的旧记录
  try {
    const h = readHidden()
    if (h.size) {
      const alive = new Set(discoverFloating(root).map((x) => x.key))
      const kept = [...h].filter((k) => alive.has(k))
      if (kept.length !== h.size) writeHidden(new Set(kept))
    }
  } catch (e) {}

  applyPicked()
  applyHidden(root)
  setTimeout(() => {
    try {
      applyPicked()
      applyHidden(root)
    } catch (e) {}
  }, 1500)
}

// ------------------------------------------------------------------ 测试钩子

// 只有命令行测试台（自己搭的假 DOM）会设这个开关。
// 真实环境里它永远不存在，所以不占任何东西。
if (typeof window !== 'undefined' && window.__DSH_WM_TEST__) {
  window.__DSH_WM_API__ = {
    discoverFloating: discoverFloating,
    looksLikeAppShell: looksLikeAppShell,
    isFloatingWindow: isFloatingWindow,
    cssPath: cssPath,
    resolveTarget: resolveTarget,
    readHidden: readHidden,
    writeHidden: writeHidden,
    readPicked: readPicked,
    writePicked: writePicked,
    setElementHidden: setElementHidden,
    setPicked: setPicked,
    applyPicked: applyPicked,
    applyHidden: applyHidden,
    BAN_PREFIX: BAN_PREFIX,
  }
}

// ------------------------------------------------------------------ 注册

const inject = []

function apply() {
  try {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', build)
    } else {
      build()
    }
  } catch (e) {
    console.error('[dsh-wm] 挂载失败', e)
  }
}

window.__ModuleLoader__.load({
  id: PLUGIN_ID,
  factory: () => {
    const module = { exports: {} }
    module.exports = { apply, inject, name: 'window-manager' }
    return module.exports
  },
})

})()
