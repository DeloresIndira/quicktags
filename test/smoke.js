'use strict';

/* 端到端本机验证：启动真实 Electron 应用，通过 CDP 驱动真实界面。
 * 覆盖：旧数据迁移、文件夹阵列 → 文件夹正面 → 文档列表三段导航、录入与所见即所得、
 * 三级标签（父子 / 新建 / 重命名 / 递归合并）、标签交集筛选、关键词搜索、
 * 单条 / 全量 / 筛选 / JSON / CSV 导出、删除、重启持久化。
 *
 * 数据全部写在系统临时目录（QUICKTAGS_DATA_DIR / QUICKTAGS_USER_DATA），
 * 不触碰正式 data 目录，跑完自动清理。用法：npm run smoke
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.join(__dirname, '..');
const ELECTRON_BIN = require('electron');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'quicktags-smoke-'));
const DATA_DIR = path.join(TMP, 'data');
const USER_DATA = path.join(TMP, 'userdata');
const EXPORT_DIR = path.join(TMP, 'export');
const DATA_FILE = path.join(DATA_DIR, 'quicktags.json');
const SHOT_DIR = path.join(os.tmpdir(), 'quicktags-smoke-shots');

const PORT_A = 9333;
const PORT_B = 9334;

const results = [];
let failures = 0;

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
  if (!ok) failures += 1;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(err);
          }
        });
      })
      .on('error', reject);
  });
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.method) {
        for (const cb of this.listeners.get(msg.method) || []) cb(msg.params);
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }

  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP 连接失败')), { once: true });
    });
    return new CDP(ws);
  }

  on(method, cb) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(cb);
  }

  waitForEvent(method, timeout = 5000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`等待事件超时: ${method}`)), timeout);
      const cb = (params) => {
        clearTimeout(timer);
        const list = this.listeners.get(method) || [];
        this.listeners.set(
          method,
          list.filter((fn) => fn !== cb)
        );
        resolve(params);
      };
      this.on(method, cb);
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP 超时: ${method}`));
        }
      }, 15000);
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description || res.exceptionDetails.text || '页面脚本异常'
      );
    }
    return res.result.value;
  }

  async screenshot(file) {
    const shot = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

function launch(port) {
  const child = spawn(ELECTRON_BIN, [ROOT, `--remote-debugging-port=${port}`], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      QUICKTAGS_DATA_DIR: DATA_DIR,
      QUICKTAGS_USER_DATA: USER_DATA,
      QUICKTAGS_TEST_EXPORT_DIR: EXPORT_DIR,
    },
  });
  child.stdout.on('data', (d) => process.stdout.write(`[app] ${d}`));
  child.stderr.on('data', (d) => {
    const text = String(d).trim();
    if (text && !text.includes('DevTools listening')) process.stderr.write(`[app] ${text}\n`);
  });
  return child;
}

async function attach(port) {
  for (let i = 0; i < 100; i += 1) {
    try {
      const targets = await getJson(`http://127.0.0.1:${port}/json/list`);
      const page = targets.find((t) => t.type === 'page' && t.url.includes('index.html'));
      if (page?.webSocketDebuggerUrl) {
        const cdp = await CDP.connect(page.webSocketDebuggerUrl);
        await cdp.send('Runtime.enable');
        await cdp.send('Page.enable');
        for (let k = 0; k < 60; k += 1) {
          const ready = await cdp.evaluate(
            'Boolean(window.api && document.querySelector("#carousel"))'
          );
          if (ready) {
            await waitFor(
              cdp,
              `document.querySelector('#storageInfo').textContent.startsWith('存储：') &&
               document.querySelectorAll('#carousel .folder').length > 0`,
              '首屏渲染完成',
              10000
            );
            return cdp;
          }
          await sleep(200);
        }
      }
    } catch {
      /* 应用还在启动 */
    }
    await sleep(250);
  }
  throw new Error('无法连接到应用界面');
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  for (let i = 0; i < 40; i += 1) {
    if (child.exitCode !== null) return;
    await sleep(100);
  }
  child.kill('SIGKILL');
  await sleep(300);
}

/* ---------------- 页面操作片段 ---------------- */

const js = {
  fill: (selector, value) => `(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) return false;
    node.focus();
    node.value = ${JSON.stringify(value)};
    node.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`,
  click: (selector) => `(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) return false;
    node.click();
    return true;
  })()`,
  press: (selector, key) => `(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    node.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true }));
    return true;
  })()`,
  key: (key) => `(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true }));
    return true;
  })()`,
  typeInEditor: (text) => `(() => {
    const ed = document.querySelector('#noteEditor');
    ed.focus();
    document.execCommand('insertText', false, ${JSON.stringify(text)});
    return ed.innerHTML;
  })()`,
  newEditorParagraph: `document.execCommand('insertParagraph')`,
  selectText: (text, start = 0, end = null) => {
    const finish = end === null ? 'target.length' : String(end);
    return `(() => {
      const target = ${JSON.stringify(text)};
      const ed = document.querySelector('#noteEditor');
      const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const index = node.textContent.indexOf(target);
        if (index !== -1) {
          const range = document.createRange();
          range.setStart(node, index + ${start});
          range.setEnd(node, index + Math.min(${finish}, target.length));
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          return true;
        }
        node = walker.nextNode();
      }
      return false;
    })()`;
  },
  clickTool: (cmd) => `(() => {
    const btn = document.querySelector('[data-cmd=${JSON.stringify(cmd)}]');
    if (!btn) return false;
    btn.click();
    return true;
  })()`,
  setBlock: (value) => `(() => {
    const sel = document.querySelector('#blockSelect');
    sel.value = ${JSON.stringify(value)};
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`,

  folderNames: `[...document.querySelectorAll('#carousel .folder')].map((n) => n.dataset.name)`,
  activeFolder: `document.querySelector('#carousel .folder.active')?.dataset.name || ''`,
  folderMeta: (name) => `(() => {
    const node = [...document.querySelectorAll('#carousel .folder')].find((n) => n.dataset.name === ${JSON.stringify(name)});
    return node ? node.querySelector('.name-plate small').textContent.trim() : '';
  })()`,
  clickFolder: (name) => `(() => {
    const node = [...document.querySelectorAll('#carousel .folder')].find((n) => n.dataset.name === ${JSON.stringify(name)});
    if (!node) return false;
    node.click();
    return true;
  })()`,

  frontVisible: `document.querySelector('#frontView').classList.contains('show')`,
  docsVisible: `document.querySelector('#docsView').classList.contains('show')`,
  frontName: `document.querySelector('#frontName').textContent.trim()`,
  frontTabs: `[...document.querySelectorAll('#frontTabs .tab')].map((b) => ({
    name: b.querySelector('.tab-name').textContent.trim(),
    count: Number(b.querySelector('.tab-count').textContent.trim())
  }))`,
  clickTab: (name) => `(() => {
    const btn = [...document.querySelectorAll('#frontTabs .tab')].find(
      (b) => b.querySelector('.tab-name').textContent.trim() === ${JSON.stringify(name)}
    );
    if (!btn) return false;
    btn.click();
    return true;
  })()`,

  crumbs: `document.querySelector('#crumbs').textContent.trim()`,
  l3Rows: `[...document.querySelectorAll('#l3List .l3')].map((b) => ({
    name: b.querySelector('.l3-name').textContent.trim(),
    count: Number(b.querySelector('small').textContent.trim())
  }))`,
  clickL3: (name) => `(() => {
    const btn = [...document.querySelectorAll('#l3List .l3')].find(
      (b) => b.querySelector('.l3-name').textContent.trim() === ${JSON.stringify(name)}
    );
    if (!btn) return false;
    btn.click();
    return true;
  })()`,
  noteRows: `[...document.querySelectorAll('#l3List .l3-note')].map((b) => ({
    id: Number(b.dataset.noteId),
    title: b.textContent.trim()
  }))`,
  clickNoteRow: (title) => `(() => {
    const btn = [...document.querySelectorAll('#l3List .l3-note')].find(
      (b) => b.textContent.trim() === ${JSON.stringify(title)}
    );
    if (!btn) return false;
    btn.click();
    return true;
  })()`,
  paper: `(() => ({
    title: document.querySelector('#paperTitle').textContent.trim(),
    empty: !document.querySelector('#paperEmpty').hidden,
    h2: Boolean(document.querySelector('#paper h2')),
    li: Boolean(document.querySelector('#paper li')),
    strong: Boolean(document.querySelector('#paper strong')),
    text: document.querySelector('#paper').innerText
  }))()`,
  paperTags: `[...document.querySelectorAll('#paperTags button')].map((b) => b.textContent.trim())`,

  clearChips: `(() => {
    [...document.querySelectorAll('#draftTags .chip-x')].forEach((b) => b.click());
    return true;
  })()`,
  draftChips: `[...document.querySelectorAll('#draftTags .chip-text')].map((n) => n.textContent.trim())`,
  composerOpen: `!document.querySelector('#composerOverlay').hidden`,
  closeComposer: `(() => {
    if (!document.querySelector('#composerOverlay').hidden) document.querySelector('#composerClose').click();
    return true;
  })()`,

  settingsOpen: `(() => { document.querySelector('#dockSettings').click(); return true; })()`,
  settingsRows: `[...document.querySelectorAll('#settingsTree .settings-row')].map((r) => r.dataset.path)`,
  settingsAction: (path, label) => `(() => {
    const row = [...document.querySelectorAll('#settingsTree .settings-row')].find(
      (r) => r.dataset.path === ${JSON.stringify(path)}
    );
    if (!row) return false;
    const btn = [...row.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === ${JSON.stringify(label)}
    );
    if (!btn || btn.disabled) return false;
    btn.click();
    return true;
  })()`,
  closeDialog: `(() => { document.querySelector('#tagDialogCancel').click(); return true; })()`,

  searchTag: (path) => `(() => {
    const btn = [...document.querySelectorAll('#searchTagList .search-tag')].find(
      (b) => b.title === ${JSON.stringify(path)} || b.title === ${JSON.stringify(path)} + '（含下级 0 条）'
    );
    if (!btn) return false;
    btn.click();
    return true;
  })()`,
  searchTagById: (tagId) => `(() => {
    const btn = document.querySelector('#searchTagList .search-tag[data-tag-id="${tagId}"]');
    if (!btn) return false;
    btn.click();
    return true;
  })()`,
  searchResults: `[...document.querySelectorAll('#searchResults .search-result')].map((b) => b.textContent.trim())`,
  clickSearchResult: (text) => `(() => {
    const btn = [...document.querySelectorAll('#searchResults .search-result')].find(
      (b) => b.textContent.includes(${JSON.stringify(text)})
    );
    if (!btn) return false;
    btn.click();
    return true;
  })()`,
  searchStatus: `document.querySelector('#searchStatus').textContent.trim()`,
};

async function waitFor(cdp, expression, label, timeout = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await cdp.evaluate(expression)) return true;
    await sleep(100);
  }
  throw new Error(`等待超时：${label}`);
}

async function waitToast(cdp, expected, timeout = 3500) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const toastState = await cdp.evaluate(`(() => {
      const node = document.querySelector('#toast');
      return { text: node.textContent.trim(), visible: node.classList.contains('is-visible') };
    })()`);
    if (toastState.visible && (!expected || toastState.text.includes(expected))) return toastState.text;
    await sleep(80);
  }
  return '';
}

async function addTag(cdp, tagPath) {
  await cdp.evaluate(js.fill('#tagInput', tagPath));
  await sleep(180);
  await cdp.evaluate(js.press('#tagInput', 'Enter'));
  await sleep(200);
}

async function focusFolder(cdp, name) {
  await cdp.evaluate(js.clickFolder(name));
  await sleep(650);
  const active = await cdp.evaluate(js.activeFolder);
  if (active !== name) {
    await cdp.evaluate(js.clickFolder(name));
    await sleep(650);
  }
  return cdp.evaluate(js.activeFolder);
}

async function openFolderByName(cdp, name) {
  await focusFolder(cdp, name);
  await cdp.evaluate(js.clickFolder(name));
  await waitFor(cdp, js.frontVisible, `进入文件夹 ${name}`, 6000);
  await sleep(200);
}

async function backToCarousel(cdp) {
  await cdp.evaluate(js.click('#backFront')).catch(() => null);
  await sleep(120);
  await cdp.evaluate(js.click('#backCarousel')).catch(() => null);
  await waitFor(cdp, `!document.querySelector('#frontView').classList.contains('show')`, '回到阵列', 5000);
  await sleep(200);
}

async function openComposer(cdp) {
  await cdp.evaluate(js.click('#dockNew'));
  await waitFor(cdp, js.composerOpen, '打开录入面板');
  await cdp.evaluate(js.clearChips);
  await sleep(80);
}

async function saveAndWait(cdp, title) {
  await cdp.evaluate(js.click('#saveNote'));
  const expected = title || '无标题记录';
  await waitFor(
    cdp,
    `document.querySelector('#docsView').classList.contains('show') &&
     document.querySelector('#paperTitle').textContent.trim() === ${JSON.stringify(expected)}`,
    '保存并跳到记录',
    10000
  );
  await sleep(200);
}

async function createSimpleNote(cdp, { title, body, tags }) {
  await openComposer(cdp);
  await cdp.evaluate(js.fill('#noteTitle', title));
  await cdp.evaluate(js.typeInEditor(body));
  for (const tag of tags || []) await addTag(cdp, tag);
  await saveAndWait(cdp, title);
}

async function createFormattedNote(cdp, { title, tags }) {
  await openComposer(cdp);
  await cdp.evaluate(js.fill('#noteTitle', title));
  await cdp.evaluate(js.typeInEditor('项目排期风险如下'));
  await cdp.evaluate(js.newEditorParagraph);
  await cdp.evaluate(js.typeInEditor('接口联调延后'));
  await cdp.evaluate(js.newEditorParagraph);
  await cdp.evaluate(js.typeInEditor('测试资源不足'));
  await cdp.evaluate(js.newEditorParagraph);
  await cdp.evaluate(js.typeInEditor('重点风险'));

  await cdp.evaluate(js.selectText('项目排期风险如下'));
  await cdp.evaluate(js.setBlock('h2'));
  await sleep(150);

  await cdp.evaluate(js.selectText('接口联调延后'));
  await cdp.evaluate(js.clickTool('ul'));
  await sleep(150);

  await cdp.evaluate(js.selectText('重点风险', 2, 4));
  await cdp.evaluate(js.clickTool('bold'));
  await sleep(150);

  for (const tag of tags || []) await addTag(cdp, tag);
  await saveAndWait(cdp, title);
}

/* ---------------- 数据准备 ---------------- */

function seedLegacyData() {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const legacy = {
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    notes: [
      {
        id: 1,
        title: '迁移旧记录',
        content: '第一行旧文本\n第二行旧文本',
        tagIds: [1],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    tags: [{ id: 1, name: '旧标签', createdAt: '2026-12-01T00:00:00.000Z' }],
  };
  fs.writeFileSync(DATA_FILE, JSON.stringify(legacy, null, 2), 'utf8');
}

function readDb() {
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function listFiles(dir, base = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, base));
    else out.push(path.relative(base, full));
  }
  return out.sort();
}

/* ---------------- 第一阶段 ---------------- */

async function phaseOne() {
  console.log('\n=== 第一阶段：迁移 / 三段导航 / 录入 / 标签 / 搜索 / 导出 ===');
  seedLegacyData();
  fs.rmSync(EXPORT_DIR, { recursive: true, force: true });
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const child = launch(PORT_A);
  let cdp;
  try {
    cdp = await attach(PORT_A);

    // --- 旧数据迁移 ---
    const dbAfterMigrate = readDb();
    check(
      '旧数据迁移：版本与字段',
      dbAfterMigrate.version === 3 &&
        dbAfterMigrate.tags[0].parentId === null &&
        dbAfterMigrate.notes[0].format === 'markdown',
      `version=${dbAfterMigrate.version}, parentId=${JSON.stringify(dbAfterMigrate.tags[0].parentId)}`
    );
    check(
      '旧数据迁移：纯文本按段落转 Markdown',
      dbAfterMigrate.notes[0].content === '第一行旧文本\n\n第二行旧文本',
      JSON.stringify(dbAfterMigrate.notes[0].content)
    );

    // --- 录入：所见即所得 → Markdown ---
    await createFormattedNote(cdp, { title: '项目排期会议', tags: ['工作/项目/排期'] });
    let db = readDb();
    const formatted = db.notes.find((n) => n.title === '项目排期会议');
    check(
      '所见即所得：标题 / 列表 / 加粗写入 Markdown',
      formatted.content.includes('## 项目排期风险如下') &&
        formatted.content.includes('- 接口联调延后') &&
        formatted.content.includes('**风险**'),
      JSON.stringify(formatted.content)
    );
    const rendered = await cdp.evaluate(js.paper);
    check(
      '文档页按 Markdown 渲染（h2 / li / strong）',
      rendered.h2 && rendered.li && rendered.strong,
      JSON.stringify({ h2: rendered.h2, li: rendered.li, strong: rendered.strong })
    );

    await createSimpleNote(cdp, { title: '复盘记录', body: '复盘一下接口联调的问题', tags: ['工作/项目/复盘'] });
    await createSimpleNote(cdp, { title: '杂项记录', body: '一些杂项事项', tags: ['工作/杂项'] });
    await createSimpleNote(cdp, { title: '归档记录', body: '归档目录下的历史内容', tags: ['归档/项目'] });
    await createSimpleNote(cdp, {
      title: '跨标签记录',
      body: '同时挂在两个文件夹下，用于验证交集',
      tags: ['工作/项目/排期', '归档/项目'],
    });
    await createSimpleNote(cdp, { title: '未归档记录', body: '没有标签，应该落到未归档文件夹', tags: [] });

    db = readDb();
    check('录入 6 条记录，正文按 Markdown 落库', db.notes.length === 7, `${db.notes.length} 条`);

    await backToCarousel(cdp);

    // --- 阵列 ---
    let names = await cdp.evaluate(js.folderNames);
    check(
      '文件夹阵列：一级标签成为文件夹（含未归档）',
      names.includes('工作') && names.includes('归档') && names.includes('旧标签') && names.includes('未归档'),
      names.join(' | ')
    );
    const workMeta = await cdp.evaluate(js.folderMeta('工作'));
    check('文件夹名称牌显示分页签数与记录数', workMeta === '2 个分页签 · 4 条记录', workMeta);

    const beforeKey = await focusFolder(cdp, names[Math.min(1, names.length - 1)]);
    await sleep(900);
    await cdp.screenshot(path.join(SHOT_DIR, 'carousel.png'));
    await cdp.evaluate(js.key('ArrowRight'));
    await sleep(700);
    const afterKey = await cdp.evaluate(js.activeFolder);
    check('方向键切换居中文件夹', Boolean(afterKey) && afterKey !== beforeKey, `${beforeKey} → ${afterKey}`);

    // --- 阵列 → 正面 ---
    await openFolderByName(cdp, '工作');
    check('点击中间文件夹进入文件夹正面', await cdp.evaluate(js.frontVisible));
    check('正面标题为一级标签名', (await cdp.evaluate(js.frontName)) === '工作');
    const tabs = await cdp.evaluate(js.frontTabs);
    check(
      '正面顶部露出二级标签分页签与条数',
      tabs.some((t) => t.name === '项目' && t.count === 3) && tabs.some((t) => t.name === '杂项' && t.count === 1),
      JSON.stringify(tabs)
    );
    await cdp.screenshot(path.join(SHOT_DIR, 'folder-front.png'));

    // 正面「新增记录」：按当前文件夹预填标签
    await cdp.evaluate(js.click('#frontAdd'));
    await waitFor(cdp, js.composerOpen, '在文件夹正面打开录入');
    const frontCtx = await cdp.evaluate(`document.querySelector('#composerContext').textContent.trim()`);
    check('文件夹正面「新增记录」按当前文件夹预填标签', frontCtx.includes('#工作'), frontCtx);
    await cdp.evaluate(js.closeComposer);
    await sleep(200);

    // --- 正面 → 文档列表 ---
    await cdp.evaluate(js.clickTab('项目'));
    await waitFor(cdp, js.docsVisible, '进入文档列表', 6000);
    await sleep(300);
    const l3 = await cdp.evaluate(js.l3Rows);
    check(
      '文档列表左侧列出三级标签与条数',
      l3.some((r) => r.name === '排期' && r.count === 2) && l3.some((r) => r.name === '复盘' && r.count === 1),
      JSON.stringify(l3)
    );
    check(
      '面包屑显示 文件夹 / 分页签 / 三级标签',
      (await cdp.evaluate(js.crumbs)).includes('工作 / 项目 /'),
      await cdp.evaluate(js.crumbs)
    );
    await cdp.evaluate(js.clickL3('排期'));
    await sleep(200);
    const noteRows = await cdp.evaluate(js.noteRows);
    check('展开三级标签后列出其记录', noteRows.length === 2, JSON.stringify(noteRows));
    await cdp.evaluate(js.clickNoteRow('项目排期会议'));
    await sleep(200);
    const paper = await cdp.evaluate(js.paper);
    check(
      '右侧渲染选中记录的 Markdown 正文',
      paper.title === '项目排期会议' && paper.h2 && paper.li && paper.strong,
      JSON.stringify({ title: paper.title, h2: paper.h2, li: paper.li, strong: paper.strong })
    );
    await cdp.screenshot(path.join(SHOT_DIR, 'docs.png'));

    // 文档列表「新增」：按文件夹 / 分页签位置预填标签
    await cdp.evaluate(js.click('#docsAdd'));
    await waitFor(cdp, js.composerOpen, '在文档列表打开录入');
    const docsCtx = await cdp.evaluate(`document.querySelector('#composerContext').textContent.trim()`);
    check('文档列表「新增」按当前位置预填标签', docsCtx.includes('#工作/项目'), docsCtx);
    await cdp.evaluate(js.closeComposer);
    await sleep(200);

    // --- 逐级返回 ---
    await cdp.evaluate(js.click('#backFront'));
    await waitFor(cdp, js.frontVisible, '返回文件夹正面', 5000);
    check('文档列表可返回文件夹正面', await cdp.evaluate(js.frontVisible));
    await cdp.evaluate(js.click('#backCarousel'));
    await waitFor(cdp, `!document.querySelector('#frontView').classList.contains('show')`, '返回阵列', 5000);
    check('文件夹正面可返回阵列', !(await cdp.evaluate(js.frontVisible)));

    // --- 未归档文件夹 ---
    await openFolderByName(cdp, '未归档');
    await cdp.evaluate(`(() => { document.querySelector('#frontTabs .tab').click(); return true; })()`);
    await waitFor(cdp, js.docsVisible, '打开未归档', 6000);
    const untaggedPaper = await cdp.evaluate(js.paper);
    check(
      '无标签记录可在「未归档」文件夹中查看',
      untaggedPaper.title === '未归档记录' && !untaggedPaper.empty,
      untaggedPaper.title
    );
    await cdp.screenshot(path.join(SHOT_DIR, 'untagged.png'));
    await backToCarousel(cdp);

    // --- 三级标签：层级与限制 ---
    await cdp.evaluate(js.settingsOpen);
    await waitFor(cdp, `!document.querySelector('#settingsOverlay').hidden`, '打开设置');
    let rows = await cdp.evaluate(js.settingsRows);
    check(
      '设置面板展示三级标签树',
      rows.includes('工作') && rows.includes('工作/项目') && rows.includes('工作/项目/排期') && rows.includes('工作/杂项'),
      rows.join(' | ')
    );

    await openComposer(cdp);
    await cdp.evaluate(js.fill('#tagInput', '工作/项目/排期/周'));
    await sleep(200);
    await cdp.evaluate(js.press('#tagInput', 'Enter'));
    const rejectToast = await waitToast(cdp, '三级');
    const chipsAfterReject = await cdp.evaluate(js.draftChips);
    check(
      '第四级标签被拒绝且不静默截断',
      rejectToast.includes('最多支持三级标签') && !chipsAfterReject.includes('#工作/项目/排期/周'),
      `toast=${rejectToast}`
    );
    await cdp.evaluate(js.closeComposer);
    await sleep(200);

    // 设置里新建三级子标签
    await cdp.evaluate(js.settingsAction('归档/项目', '新建子标签 归档/项目'));
    await sleep(200);
    await cdp.evaluate(js.fill('#tagRenameInput', '待办'));
    await cdp.evaluate(js.click('#tagDialogConfirm'));
    await waitFor(
      cdp,
      `[...document.querySelectorAll('#settingsTree .settings-row')].some((r) => r.dataset.path === '归档/项目/待办')`,
      '新建子标签'
    );
    check('设置面板可新建三级子标签', true, '归档/项目/待办');

    // --- 标签交集与关键词搜索 ---
    await cdp.evaluate(js.click('#settingsClose'));
    await sleep(200);
    await cdp.evaluate(js.click('#dockSearch'));
    await waitFor(cdp, `!document.querySelector('#searchOverlay').hidden`, '打开搜索');
    const workTagId = readDb().tags.find((t) => t.name === '工作' && t.parentId === null).id;
    const archiveTagId = readDb().tags.find((t) => t.name === '归档' && t.parentId === null).id;
    await cdp.evaluate(js.searchTagById(workTagId));
    await sleep(450);
    const singleTagResults = await cdp.evaluate(js.searchResults);
    check(
      '单选父标签命中整棵子树',
      singleTagResults.length === 4,
      `${singleTagResults.length} 条`
    );
    await cdp.evaluate(js.searchTagById(archiveTagId));
    await sleep(450);
    const intersection = await cdp.evaluate(js.searchResults);
    check(
      '多选标签取交集（工作 ∩ 归档 = 1）',
      intersection.length === 1 && intersection[0].includes('跨标签记录'),
      intersection.join(' | ')
    );
    const statusText = await cdp.evaluate(js.searchStatus);
    check('搜索状态行展示筛选条件', statusText.includes('1 条结果'), statusText);

    await cdp.evaluate(js.clickSearchResult('跨标签记录'));
    await waitFor(cdp, js.docsVisible, '搜索结果跳转', 8000);
    await sleep(300);
    const jumped = await cdp.evaluate(js.paper);
    check('点击搜索结果跳到对应正文', jumped.title === '跨标签记录', jumped.title);

    await cdp.evaluate(js.click('#dockSearch'));
    await sleep(300);
    await cdp.evaluate(js.fill('#searchInput', '测试资源不足'));
    await sleep(500);
    const keywordResults = await cdp.evaluate(js.searchResults);
    check(
      '关键词搜索命中正文',
      keywordResults.length === 1 && keywordResults[0].includes('项目排期会议'),
      keywordResults.join(' | ')
    );
    await cdp.evaluate(js.click('#searchClose'));
    await sleep(150);
    await backToCarousel(cdp);

    // --- 重命名与合并 ---
    await cdp.evaluate(js.settingsOpen);
    await waitFor(cdp, `!document.querySelector('#settingsOverlay').hidden`, '打开设置');
    await cdp.evaluate(js.settingsAction('工作', '重命名标签 工作'));
    await sleep(200);
    await cdp.evaluate(js.fill('#tagRenameInput', '职场'));
    await cdp.evaluate(js.click('#tagDialogConfirm'));
    await waitFor(
      cdp,
      `[...document.querySelectorAll('#settingsTree .settings-row')].some((r) => r.dataset.path === '职场/项目/排期')`,
      '父标签重命名'
    );
    rows = await cdp.evaluate(js.settingsRows);
    check(
      '父标签重命名后子路径跟随',
      rows.includes('职场/项目/排期') && rows.includes('职场/杂项') && !rows.some((p) => p.startsWith('工作')),
      rows.join(' | ')
    );

    await cdp.evaluate(js.settingsAction('职场', '合并标签 职场'));
    await sleep(250);
    const mergeTargets = await cdp.evaluate(`[...document.querySelectorAll('#tagMergeList .merge-item')].map((n) => n.textContent.trim())`);
    check(
      '合并目标排除自身下级',
      mergeTargets.some((t) => t.startsWith('归档')) && !mergeTargets.some((t) => t.startsWith('职场/')),
      mergeTargets.join(' | ')
    );
    await cdp.evaluate(`(() => {
      const item = [...document.querySelectorAll('#tagMergeList .merge-item')].find((n) => n.textContent.trim().startsWith('归档'));
      item.click();
      return true;
    })()`);
    await cdp.evaluate(js.click('#tagDialogConfirm'));
    await waitFor(
      cdp,
      `[...document.querySelectorAll('#settingsTree .settings-row')].some((r) => r.dataset.path === '归档/项目/排期')`,
      '子树合并'
    );
    rows = await cdp.evaluate(js.settingsRows);
    check(
      '合并整棵子树且同名子标签递归合并',
      rows.includes('归档/项目/排期') &&
        rows.includes('归档/项目/复盘') &&
        rows.includes('归档/杂项') &&
        !rows.some((p) => p.startsWith('职场')),
      rows.join(' | ')
    );
    await cdp.evaluate(js.click('#settingsClose'));
    await sleep(250);

    names = await cdp.evaluate(js.folderNames);
    const mergedMeta = await cdp.evaluate(js.folderMeta('归档'));
    check(
      '合并后阵列与文件夹计数同步',
      names.includes('归档') && !names.includes('职场') && mergedMeta === '2 个分页签 · 5 条记录',
      `${names.join(' | ')} / ${mergedMeta}`
    );

    // --- 导出 ---
    await openFolderByName(cdp, '归档');
    await cdp.evaluate(js.clickTab('项目'));
    await waitFor(cdp, js.docsVisible, '进入归档/项目', 6000);
    await sleep(250);
    await cdp.evaluate(js.clickL3('排期'));
    await sleep(200);
    await cdp.evaluate(js.clickNoteRow('项目排期会议'));
    await sleep(200);
    const paperTags = await cdp.evaluate(js.paperTags);
    check('记录标签路径已改挂到目标子树', paperTags.includes('#归档/项目/排期'), paperTags.join(' | '));

    await cdp.evaluate(js.click('#docsExport'));
    await waitToast(cdp, '已导出 Markdown');
    await sleep(500);
    const singleFiles = fs.readdirSync(EXPORT_DIR).filter((f) => f.endsWith('.md'));
    const singleContent = singleFiles.length
      ? fs.readFileSync(path.join(EXPORT_DIR, singleFiles[0]), 'utf8')
      : '';
    check(
      '单条导出 .md 落盘且内容正确',
      singleFiles.length === 1 &&
        singleFiles[0].includes('项目排期会议') &&
        singleContent.includes('# 项目排期会议') &&
        singleContent.includes('## 项目排期风险如下') &&
        singleContent.includes('- 接口联调延后') &&
        singleContent.includes('tags: ["归档/项目/排期"]'),
      singleFiles[0] || '无文件'
    );
    check('单条导出含 YAML 头', singleContent.startsWith('---\ntitle:'), singleContent.slice(0, 40));

    await cdp.evaluate(js.click('#dockExport'));
    await sleep(200);
    await cdp.evaluate(js.click('#exportMenu [data-export="all"]'));
    await waitToast(cdp, '已导出');
    await sleep(600);
    const allFiles = listFiles(EXPORT_DIR);
    const inFolder = (prefix) => allFiles.some((f) => f.startsWith(prefix + path.sep) && f.endsWith('.md'));
    check(
      '全量导出按标签层级分目录',
      inFolder(`归档${path.sep}项目${path.sep}排期`) &&
        inFolder(`归档${path.sep}项目${path.sep}复盘`) &&
        inFolder(`归档${path.sep}杂项`) &&
        inFolder('旧标签'),
      allFiles.join(' | ')
    );

    // 筛选导出：当前选中的三级标签「复盘」
    await cdp.evaluate(js.clickL3('复盘'));
    await sleep(200);
    await cdp.evaluate(js.click('#dockExport'));
    await sleep(200);
    await cdp.evaluate(js.click('#exportMenu [data-export="filtered"]'));
    await waitToast(cdp, '已导出');
    await sleep(500);
    const filteredName = fs.readdirSync(EXPORT_DIR).find((f) => f.startsWith('筛选导出-'));
    const filteredContent = filteredName ? fs.readFileSync(path.join(EXPORT_DIR, filteredName), 'utf8') : '';
    check(
      '筛选导出只含选中三级标签的记录',
      Boolean(filteredName) &&
        filteredContent.includes('记录数：1') &&
        filteredContent.includes('复盘记录') &&
        !filteredContent.includes('项目排期会议'),
      filteredName || '无文件'
    );

    await cdp.evaluate(js.click('#dockExport'));
    await sleep(200);
    await cdp.evaluate(js.click('#exportMenu [data-export="json"]'));
    await waitToast(cdp, 'JSON');
    await sleep(400);
    const jsonName = fs.readdirSync(EXPORT_DIR).find((f) => f.startsWith('quicktags-backup-'));
    const backup = jsonName ? JSON.parse(fs.readFileSync(path.join(EXPORT_DIR, jsonName), 'utf8')) : null;
    check(
      'JSON 全量备份内容正确',
      backup && backup.version === 3 && backup.notes.length === 7 && backup.tags.every((t) => 'parentId' in t),
      jsonName || '无文件'
    );

    await cdp.evaluate(js.click('#dockExport'));
    await sleep(200);
    await cdp.evaluate(js.click('#exportMenu [data-export="csv"]'));
    await waitToast(cdp, 'CSV');
    await sleep(400);
    const csvName = fs.readdirSync(EXPORT_DIR).find((f) => f.endsWith('.csv'));
    const csvBuf = csvName ? fs.readFileSync(path.join(EXPORT_DIR, csvName)) : Buffer.alloc(0);
    const csvText = csvBuf.toString('utf8');
    check(
      'CSV 带 UTF-8 BOM 且标签用分号',
      csvBuf[0] === 0xef &&
        csvBuf[1] === 0xbb &&
        csvBuf[2] === 0xbf &&
        csvText.includes('"标题","正文（Markdown）","标签"') &&
        csvText.includes('归档/项目/排期'),
      csvName || '无文件'
    );

    // --- 删除 ---
    await cdp.evaluate(js.click('#backFront'));
    await waitFor(cdp, js.frontVisible, '返回文件夹正面', 6000);
    await cdp.evaluate(js.clickTab('杂项'));
    await waitFor(cdp, js.docsVisible, '打开归档/杂项', 6000);
    await sleep(300);
    const deleteTarget = await cdp.evaluate(js.paper);
    const beforeDelete = readDb().notes.length;
    const clickPromise = cdp
      .send('Runtime.evaluate', {
        expression: js.click('#docsDelete'),
        returnByValue: true,
      })
      .catch(() => null);
    await cdp.waitForEvent('Page.javascriptDialogOpening');
    await cdp.send('Page.handleJavaScriptDialog', { accept: true });
    await clickPromise;
    await sleep(800);
    const afterDelete = readDb().notes.length;
    check(
      '删除记录可用',
      afterDelete === beforeDelete - 1 && deleteTarget.title === '杂项记录',
      `${beforeDelete} → ${afterDelete}（${deleteTarget.title}）`
    );

    // --- 点击标签胶囊：就地改标签（不跳转、不触发搜索） ---
    const tagPathOf = (db, id) => {
      const parts = [];
      let tag = db.tags.find((x) => x.id === id);
      let guard = 0;
      while (tag && guard < 10) {
        parts.unshift(tag.name);
        tag = db.tags.find((x) => x.id === tag.parentId);
        guard += 1;
      }
      return parts.join('/');
    };
    const clickPaperChip = (path) => `(() => {
      const btn = [...document.querySelectorAll('#paperTags button')].find(
        (b) => b.textContent.trim() === ${JSON.stringify('#' + path)}
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`;
    const tagPanelState = `(() => ({
      open: !document.querySelector('#tagEditOverlay').hidden,
      search: !document.querySelector('#searchOverlay').hidden,
      chips: [...document.querySelectorAll('#tagEditChips .chip-text')].map((n) => n.textContent.trim()),
      input: document.querySelector('#tagEditInput').value,
      confirmDisabled: document.querySelector('#tagEditConfirm').disabled
    }))()`;

    await openComposer(cdp);
    await cdp.evaluate(js.fill('#noteTitle', '改标签测试'));
    await cdp.evaluate(js.typeInEditor('用于验证点击胶囊改标签'));
    await addTag(cdp, '归档/项目/待办');
    await saveAndWait(cdp, '改标签测试');
    await sleep(300);

    await cdp.evaluate(clickPaperChip('归档/项目/待办'));
    await sleep(250);
    const panelState = await cdp.evaluate(tagPanelState);
    check(
      '点击标签胶囊打开改标签面板（不再触发搜索）',
      panelState.open &&
        !panelState.search &&
        panelState.chips.includes('#归档/项目/待办') &&
        panelState.input === '归档/项目/待办',
      JSON.stringify(panelState)
    );
    check('未改动时「确定」置灰（空操作）', panelState.confirmDisabled === true, String(panelState.confirmDisabled));

    await cdp.evaluate(js.fill('#tagEditInput', '归档'));
    await sleep(180);
    await cdp.evaluate(js.press('#tagEditInput', 'Escape'));
    await sleep(150);
    const escOnce = await cdp.evaluate(
      `(() => ({ menu: !document.querySelector('#tagEditMenu').hidden, panel: !document.querySelector('#tagEditOverlay').hidden }))()`
    );
    check('面板内 Esc 先收起补全浮层', !escOnce.menu && escOnce.panel, JSON.stringify(escOnce));
    await cdp.evaluate(js.key('Escape'));
    await sleep(250);
    const escTwice = await cdp.evaluate(
      `(() => ({ panel: !document.querySelector('#tagEditOverlay').hidden, docs: document.querySelector('#docsView').classList.contains('show') }))()`
    );
    check('Esc 关闭面板且仍停留在文档页', !escTwice.panel && escTwice.docs, JSON.stringify(escTwice));

    await cdp.evaluate(clickPaperChip('归档/项目/待办'));
    await sleep(220);
    await cdp.evaluate(js.fill('#tagEditInput', '归档/项目/待办/周'));
    await sleep(220);
    const invalidMenu = await cdp.evaluate(`(() => ({
      text: document.querySelector('#tagEditMenu').textContent.trim(),
      items: document.querySelectorAll('#tagEditMenu .tag-menu-item').length
    }))()`);
    check(
      '面板内第四级路径被拦截且无新建项',
      invalidMenu.text.includes('最多支持三级标签') && invalidMenu.items === 0,
      invalidMenu.text
    );
    await cdp.evaluate(js.press('#tagEditInput', 'Enter'));
    await sleep(200);
    const chipAfterInvalid = await cdp.evaluate(
      `document.querySelector('#tagEditChips .chip-text').textContent.trim()`
    );
    check('非法路径回车不改变 chip', chipAfterInvalid === '#归档/项目/待办', chipAfterInvalid);

    await cdp.evaluate(js.click('#tagEditCancel'));
    await sleep(200);
    const afterCancel = await cdp.evaluate(`(() => ({
      panel: !document.querySelector('#tagEditOverlay').hidden,
      chips: [...document.querySelectorAll('#paperTags button')].map((n) => n.textContent.trim())
    }))()`);
    const cancelDb = readDb();
    const cancelNote = cancelDb.notes.find((n) => n.title === '改标签测试');
    check(
      '取消不改动标签与数据',
      !afterCancel.panel &&
        afterCancel.chips.includes('#归档/项目/待办') &&
        Boolean(cancelNote) &&
        cancelNote.tagIds.length === 1 &&
        tagPathOf(cancelDb, cancelNote.tagIds[0]) === '归档/项目/待办',
      JSON.stringify(afterCancel.chips)
    );

    await cdp.evaluate(clickPaperChip('归档/项目/待办'));
    await sleep(220);
    await cdp.evaluate(js.fill('#tagEditInput', '归档/项目/排期'));
    await sleep(220);
    const picked = await cdp.evaluate(`(() => {
      const item = [...document.querySelectorAll('#tagEditMenu .tag-menu-item')].find(
        (n) => n.querySelector('.tag-menu-name').textContent.trim() === '归档/项目/排期'
      );
      if (!item) return false;
      item.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    const chipAfterPick = await cdp.evaluate(
      `document.querySelector('#tagEditChips .chip-text').textContent.trim()`
    );
    check('补全项可选中并替换 chip', picked && chipAfterPick === '#归档/项目/排期', chipAfterPick);

    const crumbsBeforeMove = await cdp.evaluate(js.crumbs);
    await cdp.evaluate(js.click('#tagEditConfirm'));
    const moveToast = await waitToast(cdp, '已改到');
    await sleep(700);
    const afterMove = await cdp.evaluate(`(() => ({
      crumbs: document.querySelector('#crumbs').textContent.trim(),
      panel: !document.querySelector('#tagEditOverlay').hidden,
      chips: [...document.querySelectorAll('#paperTags button')].map((n) => n.textContent.trim()),
      l3: [...document.querySelectorAll('#l3List .l3')].map((b) => ({
        name: b.querySelector('.l3-name').textContent.trim(),
        count: Number(b.querySelector('small').textContent.trim())
      })),
      empty: !document.querySelector('#paperEmpty').hidden,
      title: document.querySelector('#paperTitle').textContent.trim()
    }))()`);
    check(
      '改标签后左列归属与计数立即刷新',
      afterMove.l3.some((r) => r.name === '排期' && r.count === 3) &&
        afterMove.l3.some((r) => r.name === '待办' && r.count === 0),
      JSON.stringify(afterMove.l3)
    );
    check(
      '改到同一分页签不跳转、面包屑不变',
      !afterMove.panel && afterMove.crumbs === crumbsBeforeMove,
      `${crumbsBeforeMove} → ${afterMove.crumbs}`
    );
    check(
      '记录改走后不残留旧正文',
      afterMove.empty && afterMove.title === '',
      `empty=${afterMove.empty}, title=${afterMove.title}`
    );
    check(
      '同分页签移动的成功提示不带「已移出」',
      moveToast.includes('已改到 #归档/项目/排期') && !moveToast.includes('已移出'),
      moveToast
    );

    await cdp.evaluate(js.clickL3('排期'));
    await sleep(200);
    await cdp.evaluate(js.clickNoteRow('改标签测试'));
    await sleep(200);
    const crumbsBeforeCross = await cdp.evaluate(js.crumbs);
    await cdp.evaluate(clickPaperChip('归档/项目/排期'));
    await sleep(220);
    await cdp.evaluate(js.fill('#tagEditInput', '归档/杂项/临时'));
    await sleep(220);
    const newItemText = await cdp.evaluate(`(() => {
      const item = document.querySelector('#tagEditMenu .tag-menu-item.is-new');
      if (!item) return '';
      const text = item.textContent.trim();
      item.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      return text;
    })()`);
    check(
      '面板内可现场新建标签（浮层出现新建项）',
      newItemText.includes('新建') && newItemText.includes('归档/杂项/临时'),
      newItemText
    );
    await cdp.evaluate(js.click('#tagEditConfirm'));
    const crossToast = await waitToast(cdp, '已移出');
    await sleep(800);
    const afterCross = await cdp.evaluate(`(() => ({
      crumbs: document.querySelector('#crumbs').textContent.trim(),
      rows: [...document.querySelectorAll('#l3List .l3-note')].map((b) => b.textContent.trim()),
      l3: [...document.querySelectorAll('#l3List .l3')].map((b) => ({
        name: b.querySelector('.l3-name').textContent.trim(),
        count: Number(b.querySelector('small').textContent.trim())
      }))
    }))()`);
    check(
      '跨分页签改标签不跳转并提示已移出',
      afterCross.crumbs === crumbsBeforeCross &&
        crossToast.includes('已移出当前视图') &&
        crossToast.includes('（新建标签）'),
      `${crossToast} / ${crumbsBeforeCross} → ${afterCross.crumbs}`
    );
    check(
      '跨分页签后当前列表不再包含该条',
      !afterCross.rows.includes('改标签测试') &&
        afterCross.l3.some((r) => r.name === '排期' && r.count === 2),
      JSON.stringify(afterCross.l3)
    );
    const crossDb = readDb();
    const movedNote = crossDb.notes.find((n) => n.title === '改标签测试');
    check(
      '改标签已落库（新建层级按路径创建）',
      Boolean(movedNote) &&
        movedNote.tagIds.length === 1 &&
        tagPathOf(crossDb, movedNote.tagIds[0]) === '归档/杂项/临时',
      JSON.stringify(movedNote?.tagIds)
    );

    // 清理：删掉这条测试记录，恢复后续重启校验的数据口径
    await cdp.evaluate(js.click('#backFront'));
    await waitFor(cdp, js.frontVisible, '返回文件夹正面', 6000);
    await cdp.evaluate(js.clickTab('杂项'));
    await waitFor(cdp, js.docsVisible, '打开归档/杂项', 6000);
    await sleep(300);
    await cdp.evaluate(js.clickL3('临时'));
    await sleep(200);
    await cdp.evaluate(js.clickNoteRow('改标签测试'));
    await sleep(200);
    const cleanupClick = cdp
      .send('Runtime.evaluate', { expression: js.click('#docsDelete'), returnByValue: true })
      .catch(() => null);
    await cdp.waitForEvent('Page.javascriptDialogOpening');
    await cdp.send('Page.handleJavaScriptDialog', { accept: true });
    await cleanupClick;
    await sleep(800);
    check('清理测试记录后记录数回到 6', readDb().notes.length === 6, `${readDb().notes.length} 条`);

    return { notesBeforeRestart: readDb().notes.map((n) => n.title).sort() };
  } finally {
    cdp?.close();
    await stop(child);
  }
}

/* ---------------- 第二阶段：重启 ---------------- */

async function phaseTwo(snapshot) {
  console.log('\n=== 第二阶段：重启验证（文件夹结构 / Markdown / 迁移幂等） ===');
  const child = launch(PORT_B);
  let cdp;
  try {
    cdp = await attach(PORT_B);
    await sleep(500);

    const names = await cdp.evaluate(js.folderNames);
    check(
      '重启后文件夹结构仍在',
      names.includes('归档') && names.includes('旧标签') && names.includes('未归档') && !names.includes('职场'),
      names.join(' | ')
    );

    await openFolderByName(cdp, '归档');
    const tabs = await cdp.evaluate(js.frontTabs);
    check(
      '重启后分页签与条数正确',
      tabs.some((t) => t.name === '项目' && t.count === 4) && tabs.some((t) => t.name === '杂项' && t.count === 0),
      JSON.stringify(tabs)
    );
    await cdp.evaluate(js.clickTab('项目'));
    await waitFor(cdp, js.docsVisible, '重启后进入文档列表', 6000);
    await sleep(300);
    const l3 = await cdp.evaluate(js.l3Rows);
    check(
      '重启后三级标签列表正确',
      l3.some((r) => r.name === '排期' && r.count === 2) && l3.some((r) => r.name === '复盘' && r.count === 1),
      JSON.stringify(l3)
    );

    await cdp.evaluate(js.clickL3('排期'));
    await sleep(200);
    const restartedRows = await cdp.evaluate(js.noteRows);
    check('重启后可展开三级标签的记录', restartedRows.length === 2, JSON.stringify(restartedRows));
    await cdp.evaluate(js.clickNoteRow('项目排期会议')).catch(() => null);
    await sleep(250);
    const paper = await cdp.evaluate(js.paper);
    check(
      '重启后 Markdown 仍正确渲染',
      paper.title === '项目排期会议' && paper.h2 && paper.li && paper.strong,
      JSON.stringify({ title: paper.title, h2: paper.h2, li: paper.li, strong: paper.strong })
    );

    const db = readDb();
    check(
      '重启后记录与迁移幂等',
      db.version === 3 &&
        db.notes.length === 6 &&
        db.tags.filter((t) => t.name === '旧标签').length === 1 &&
        db.notes.every((n) => n.format === 'markdown'),
      `notes=${db.notes.length}, tags=${db.tags.length}, version=${db.version}`
    );
    check(
      '重启后记录数一致',
      JSON.stringify(db.notes.map((n) => n.title).sort()) === JSON.stringify(snapshot.notesBeforeRestart),
      db.notes.map((n) => n.title).join(' | ')
    );
    await cdp.screenshot(path.join(SHOT_DIR, 'restart-docs.png'));
  } finally {
    cdp?.close();
    await stop(child);
  }
}

async function phaseThree() {
  console.log('\n=== 第三阶段：标签删除（子树 / 未归档 / 空壳 / 取消 / 失败） ===');
  const child = launch(PORT_A);
  let cdp;
  let dirLocked = false;

  const tagIdByPath = (db, fullPath) => {
    let parentId = null;
    let found = null;
    for (const name of fullPath.split('/')) {
      found = db.tags.find((t) => t.name === name && (t.parentId ?? null) === parentId) || null;
      if (!found) return null;
      parentId = found.id;
    }
    return found ? found.id : null;
  };
  const tagPathOf = (db, id) => {
    const parts = [];
    let tag = db.tags.find((x) => x.id === id);
    let guard = 0;
    while (tag && guard < 10) {
      parts.unshift(tag.name);
      tag = tag.parentId == null ? null : db.tags.find((x) => x.id === tag.parentId);
      guard += 1;
    }
    return parts.join('/');
  };

  try {
    cdp = await attach(PORT_A);
    await sleep(600);

    const deleteSummary = `[...document.querySelectorAll('#tagDeleteList li')].map((n) => n.textContent.trim())`;
    const dialogVisible = `!document.querySelector('#tagDialogOverlay').hidden`;
    const confirmMeta = `(() => {
      const btn = document.querySelector('#tagDialogConfirm');
      return { text: btn.textContent.trim(), danger: btn.classList.contains('primary--danger') };
    })()`;

    await cdp.evaluate(js.settingsOpen);
    await waitFor(cdp, `!document.querySelector('#settingsOverlay').hidden`, '打开设置');

    const iconMeta = await cdp.evaluate(`(() => {
      const row = [...document.querySelectorAll('#settingsTree .settings-row')].find(
        (r) => r.dataset.path === '归档/项目/排期'
      );
      if (!row) return null;
      const btn = [...row.querySelectorAll('button')].find(
        (b) => b.getAttribute('aria-label') === '删除标签 归档/项目/排期'
      );
      if (!btn) return null;
      const svg = btn.querySelector('svg');
      return {
        svg: Boolean(svg),
        viewBox: svg ? svg.getAttribute('viewBox') : '',
        text: btn.textContent.trim(),
        width: svg ? getComputedStyle(svg).width : '',
        stroke: svg ? getComputedStyle(svg).stroke : ''
      };
    })()`);
    check(
      '删除按钮使用垃圾桶 SVG 图标（12px，无文字）',
      Boolean(iconMeta) &&
        iconMeta.svg &&
        iconMeta.viewBox === '0 0 16 16' &&
        iconMeta.text === '' &&
        iconMeta.width === '12px' &&
        iconMeta.stroke !== 'none',
      JSON.stringify(iconMeta)
    );

    // --- 取消：数字正确且不发请求 ---
    await cdp.evaluate(js.settingsAction('归档/项目/排期', '删除标签 归档/项目/排期'));
    await waitFor(cdp, dialogVisible, '打开删除确认框');
    const firstSummary = await cdp.evaluate(deleteSummary);
    const firstConfirm = await cdp.evaluate(confirmMeta);
    await cdp.evaluate(js.click('#tagDialogCancel'));
    await sleep(200);
    let db = readDb();
    const noteBeforeCancel = db.notes.find((n) => n.title === '项目排期会议');
    check(
      '删除确认框现算影响（三级标签 + 多标签记录）',
      firstSummary.length === 3 &&
        firstSummary[0] === '将删除「归档/项目/排期」' &&
        firstSummary[1] === '1 条记录会失去全部标签，变为未归档' &&
        firstSummary[2] === '1 条记录仍保留其他标签' &&
        firstConfirm.text === '删除' &&
        firstConfirm.danger,
      `${firstSummary.join(' | ')} / ${firstConfirm.text}`
    );
    check(
      '取消删除不发请求、数据不变',
      Boolean(tagIdByPath(db, '归档/项目/排期')) &&
        Boolean(noteBeforeCancel) &&
        noteBeforeCancel.tagIds.length === 1,
      JSON.stringify(noteBeforeCancel?.tagIds)
    );

    // --- 删除三级标签：子树删除、记录保留、部分变未归档 ---
    await cdp.evaluate(js.settingsAction('归档/项目/排期', '删除标签 归档/项目/排期'));
    await waitFor(cdp, dialogVisible, '再次打开删除确认框');
    await cdp.evaluate(js.click('#tagDialogConfirm'));
    const firstToast = await waitToast(cdp, '已删除「归档/项目/排期」');
    await sleep(500);
    db = readDb();
    const noteAfterFirst = db.notes.find((n) => n.title === '项目排期会议');
    const crossNote = db.notes.find((n) => n.title === '跨标签记录');
    check(
      '删除三级标签：标签消失、记录保留、其他标签不动',
      !tagIdByPath(db, '归档/项目/排期') &&
        db.notes.length === 6 &&
        Boolean(noteAfterFirst) &&
        noteAfterFirst.tagIds.length === 0 &&
        Boolean(crossNote) &&
        crossNote.tagIds.length === 1 &&
        tagPathOf(db, crossNote.tagIds[0]) === '归档/项目',
      `${JSON.stringify(noteAfterFirst?.tagIds)} / ${JSON.stringify(crossNote?.tagIds)}`
    );
    check(
      '删除成功提示含未归档条数',
      firstToast.includes('1 条记录已变为未归档'),
      firstToast
    );
    await waitFor(
      cdp,
      `![...document.querySelectorAll('#settingsTree .settings-row')].some((r) => r.dataset.path === '归档/项目/排期')`,
      '设置树移除被删标签'
    );
    const rowsAfterFirst = await cdp.evaluate(js.settingsRows);
    check('设置树与被删标签同步', !rowsAfterFirst.includes('归档/项目/排期'), rowsAfterFirst.join(' | '));
    await waitFor(
      cdp,
      `([...document.querySelectorAll('#carousel .folder')].find((n) => n.dataset.name === '未归档')?.querySelector('.name-plate small')?.textContent || '').includes('2 条记录')`,
      '未归档文件夹计数增加'
    );
    check('只挂被删标签的记录进入未归档', true, '未归档 2 条');

    // --- 删除二级标签：整棵子树 + 全部未归档 ---
    await cdp.evaluate(js.settingsAction('归档/项目', '删除标签 归档/项目'));
    await waitFor(cdp, dialogVisible, '打开二级标签删除确认框');
    const secondSummary = await cdp.evaluate(deleteSummary);
    check(
      '删除二级标签的确认框统计整棵子树',
      secondSummary[0] === '将删除「归档/项目」及 2 个子标签（共 3 个标签）' &&
        secondSummary[1] === '3 条记录会失去全部标签，变为未归档' &&
        secondSummary.length === 2,
      secondSummary.join(' | ')
    );
    await cdp.evaluate(js.click('#tagDialogConfirm'));
    const secondToast = await waitToast(cdp, '已删除「归档/项目」');
    await sleep(500);
    db = readDb();
    const becomeUntagged = ['归档记录', '跨标签记录', '复盘记录'].map((title) =>
      db.notes.find((n) => n.title === title)
    );
    check(
      '删除二级标签：整棵子树删除、记录全部变未归档',
      !tagIdByPath(db, '归档/项目') &&
        !tagIdByPath(db, '归档/项目/复盘') &&
        !tagIdByPath(db, '归档/项目/待办') &&
        db.notes.length === 6 &&
        becomeUntagged.every((n) => n && n.tagIds.length === 0),
      secondToast
    );
    check(
      '删除二级标签的提示含子标签与未归档数',
      secondToast.includes('及 2 个子标签') && secondToast.includes('3 条记录已变为未归档'),
      secondToast
    );

    // --- 删除仅剩子标签的二级标签，一级留下「空文件夹」页签 ---
    await cdp.evaluate(js.settingsAction('归档/杂项', '删除标签 归档/杂项'));
    await waitFor(cdp, dialogVisible, '打开空标签删除确认框');
    const thirdSummary = await cdp.evaluate(deleteSummary);
    check(
      '删除空标签：不出现「0 个子标签」句式',
      thirdSummary[0] === '将删除「归档/杂项」及 1 个子标签（共 2 个标签）' &&
        thirdSummary[1] === '没有记录会变为未归档' &&
        thirdSummary.length === 2,
      thirdSummary.join(' | ')
    );
    await cdp.evaluate(js.click('#tagDialogConfirm'));
    await waitToast(cdp, '已删除「归档/杂项」');
    await sleep(500);
    await cdp.evaluate(js.click('#settingsClose'));
    await sleep(250);
    const namesAfterEmpty = await cdp.evaluate(js.folderNames);
    const emptyMeta = await cdp.evaluate(js.folderMeta('归档'));
    await openFolderByName(cdp, '归档');
    const emptyTabs = await cdp.evaluate(js.frontTabs);
    check(
      '删除后残留的空一级文件夹与「空文件夹」页签保留',
      namesAfterEmpty.includes('归档') &&
        emptyMeta === '1 个分页签 · 0 条记录' &&
        emptyTabs.length === 1 &&
        emptyTabs[0].name === '空文件夹' &&
        emptyTabs[0].count === 0,
      `${emptyMeta} / ${JSON.stringify(emptyTabs)}`
    );
    await backToCarousel(cdp);

    // --- 失败：数据目录只读时不落盘、界面不变、可重试 ---
    await cdp.evaluate(js.settingsOpen);
    await waitFor(cdp, `!document.querySelector('#settingsOverlay').hidden`, '重新打开设置');
    await cdp.evaluate(js.settingsAction('旧标签', '删除标签 旧标签'));
    await waitFor(cdp, dialogVisible, '打开旧标签删除确认框');
    fs.chmodSync(DATA_DIR, 0o555);
    dirLocked = true;
    await cdp.evaluate(js.click('#tagDialogConfirm'));
    const failToast = await waitToast(cdp, '删除标签失败');
    await sleep(500);
    db = readDb();
    const legacyNote = db.notes.find((n) => n.title === '迁移旧记录');
    const stillOpen = await cdp.evaluate(dialogVisible);
    const rowsAfterFail = await cdp.evaluate(js.settingsRows);
    check(
      '落库失败：数据与界面不变、确认框保持打开',
      failToast.includes('删除标签失败，请重试') &&
        Boolean(tagIdByPath(db, '旧标签')) &&
        Boolean(legacyNote) &&
        legacyNote.tagIds.length === 1 &&
        stillOpen &&
        rowsAfterFail.includes('旧标签'),
      `${failToast} / open=${stillOpen}`
    );

    fs.chmodSync(DATA_DIR, 0o755);
    dirLocked = false;
    await cdp.evaluate(js.click('#tagDialogConfirm'));
    const retryToast = await waitToast(cdp, '已删除「旧标签」');
    await sleep(500);
    db = readDb();
    const legacyAfter = db.notes.find((n) => n.title === '迁移旧记录');
    check(
      '恢复可写后可重试成功',
      retryToast.includes('1 条记录已变为未归档') &&
        !tagIdByPath(db, '旧标签') &&
        Boolean(legacyAfter) &&
        legacyAfter.tagIds.length === 0 &&
        db.notes.length === 6,
      retryToast
    );
    await waitFor(
      cdp,
      `([...document.querySelectorAll('#carousel .folder')].find((n) => n.dataset.name === '未归档')?.querySelector('.name-plate small')?.textContent || '').includes('6 条记录')`,
      '未归档文件夹包含全部记录'
    );
    check('删除后未归档文件夹包含全部 6 条记录', true, '未归档 6 条');
  } finally {
    if (dirLocked) {
      try {
        fs.chmodSync(DATA_DIR, 0o755);
      } catch {
        /* 忽略 */
      }
    }
    cdp?.close();
    await stop(child);
  }

  const finalDb = readDb();
  check(
    '删除结果已持久化',
    finalDb.tags.length === 1 &&
      finalDb.tags[0].name === '归档' &&
      finalDb.notes.length === 6 &&
      finalDb.notes.every((n) => (n.tagIds || []).length === 0),
    `tags=${finalDb.tags.map((t) => t.name).join('|')}, notes=${finalDb.notes.length}`
  );

  const restarted = launch(PORT_B);
  let cdp2;
  try {
    cdp2 = await attach(PORT_B);
    await sleep(600);
    const restartedNames = await cdp2.evaluate(js.folderNames);
    await cdp2.evaluate(js.settingsOpen);
    await waitFor(cdp2, `!document.querySelector('#settingsOverlay').hidden`, '重启后打开设置');
    const restartedRows = await cdp2.evaluate(js.settingsRows);
    check(
      '重启后被删标签不再出现、记录仍可浏览',
      restartedNames.includes('归档') &&
        restartedNames.includes('未归档') &&
        !restartedRows.some((p) => p.startsWith('旧标签') || p.startsWith('归档/')) &&
        restartedRows.includes('归档'),
      `${restartedNames.join(' | ')} / ${restartedRows.join(' | ')}`
    );
  } finally {
    cdp2?.close();
    await stop(restarted);
  }
}

async function main() {
  console.log(`临时目录：${TMP}`);
  try {
    const snapshot = await phaseOne();
    await sleep(600);
    await phaseTwo(snapshot);
    await sleep(600);
    await phaseThree();
  } finally {
    console.log('\n=== 验证结果 ===');
    const passed = results.filter((r) => r.ok).length;
    console.log(`${passed}/${results.length} 项通过，${failures} 项失败`);
    console.log(`截图：${SHOT_DIR}`);
    if (failures > 0) {
      console.log('\n失败项：');
      for (const r of results.filter((x) => !x.ok)) console.log(`- ${r.name}（${r.detail}）`);
      process.exitCode = 1;
    }
    fs.rmSync(TMP, { recursive: true, force: true });
    console.log('临时数据与导出产物已清理。');
  }
}

main().catch((err) => {
  console.error('验证脚本异常：', err);
  process.exitCode = 1;
});
