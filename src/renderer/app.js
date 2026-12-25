'use strict';

/* 视图层：文件夹阵列 → 文件夹正面 → 文档列表。
 * 一级标签 = 文件夹，二级标签 = 分页签，三级标签 = 左侧文档列表的标签列表，
 * 记录正文 = 右侧 Markdown 排版页。数据全部来自 window.api（IPC 直连 store）。
 */

const els = {
  stage: document.getElementById('stage'),
  carousel: document.getElementById('carousel'),
  stageHint: document.getElementById('stageHint'),
  modeHint: document.getElementById('modeHint'),
  storageInfo: document.getElementById('storageInfo'),

  frontView: document.getElementById('frontView'),
  frontTabs: document.getElementById('frontTabs'),
  frontName: document.getElementById('frontName'),
  frontDesc: document.getElementById('frontDesc'),
  frontMeta: document.getElementById('frontMeta'),
  frontPreview: document.getElementById('frontPreview'),
  backCarousel: document.getElementById('backCarousel'),
  frontAdd: document.getElementById('frontAdd'),

  docsView: document.getElementById('docsView'),
  backFront: document.getElementById('backFront'),
  crumbs: document.getElementById('crumbs'),
  docsAdd: document.getElementById('docsAdd'),
  docsEdit: document.getElementById('docsEdit'),
  docsExport: document.getElementById('docsExport'),
  docsDelete: document.getElementById('docsDelete'),
  l3List: document.getElementById('l3List'),
  paperScroll: document.getElementById('paperScroll'),
  paperHead: document.getElementById('paperHead'),
  paperTitle: document.getElementById('paperTitle'),
  paperTime: document.getElementById('paperTime'),
  paperTags: document.getElementById('paperTags'),
  paper: document.getElementById('paper'),
  paperEmpty: document.getElementById('paperEmpty'),

  dockNew: document.getElementById('dockNew'),
  dockSearch: document.getElementById('dockSearch'),
  dockExport: document.getElementById('dockExport'),
  dockSettings: document.getElementById('dockSettings'),
  exportMenu: document.getElementById('exportMenu'),

  composerOverlay: document.getElementById('composerOverlay'),
  composerTitle: document.getElementById('composerTitle'),
  composerContext: document.getElementById('composerContext'),
  composerClose: document.getElementById('composerClose'),
  noteTitle: document.getElementById('noteTitle'),
  noteEditor: document.getElementById('noteEditor'),
  editorToolbar: document.getElementById('editorToolbar'),
  blockSelect: document.getElementById('blockSelect'),
  linkPopover: document.getElementById('linkPopover'),
  linkUrl: document.getElementById('linkUrl'),
  linkApply: document.getElementById('linkApply'),
  draftTags: document.getElementById('draftTags'),
  tagInput: document.getElementById('tagInput'),
  tagMenu: document.getElementById('tagMenu'),
  suggestRow: document.getElementById('suggestRow'),
  suggestChips: document.getElementById('suggestChips'),
  draftStatus: document.getElementById('draftStatus'),
  saveNote: document.getElementById('saveNote'),
  cancelEdit: document.getElementById('cancelEdit'),

  searchOverlay: document.getElementById('searchOverlay'),
  searchClose: document.getElementById('searchClose'),
  searchClose2: document.getElementById('searchClose2'),
  searchInput: document.getElementById('searchInput'),
  searchTagList: document.getElementById('searchTagList'),
  searchResults: document.getElementById('searchResults'),
  searchStatus: document.getElementById('searchStatus'),
  searchExport: document.getElementById('searchExport'),

  settingsOverlay: document.getElementById('settingsOverlay'),
  settingsClose: document.getElementById('settingsClose'),
  settingsClose2: document.getElementById('settingsClose2'),
  settingsTree: document.getElementById('settingsTree'),
  settingsStatus: document.getElementById('settingsStatus'),

  tagDialogOverlay: document.getElementById('tagDialogOverlay'),
  tagDialogTitle: document.getElementById('tagDialogTitle'),
  tagDialogHint: document.getElementById('tagDialogHint'),
  tagDialogClose: document.getElementById('tagDialogClose'),
  tagDialogCancel: document.getElementById('tagDialogCancel'),
  tagDialogConfirm: document.getElementById('tagDialogConfirm'),
  tagRenameRow: document.getElementById('tagRenameRow'),
  tagRenameInput: document.getElementById('tagRenameInput'),
  tagMergeRow: document.getElementById('tagMergeRow'),
  tagMergeSearch: document.getElementById('tagMergeSearch'),
  tagMergeList: document.getElementById('tagMergeList'),
  tagDeleteRow: document.getElementById('tagDeleteRow'),
  tagDeleteList: document.getElementById('tagDeleteList'),

  tagEditOverlay: document.getElementById('tagEditOverlay'),
  tagEditHint: document.getElementById('tagEditHint'),
  tagEditChips: document.getElementById('tagEditChips'),
  tagEditInput: document.getElementById('tagEditInput'),
  tagEditMenu: document.getElementById('tagEditMenu'),
  tagEditClose: document.getElementById('tagEditClose'),
  tagEditCancel: document.getElementById('tagEditCancel'),
  tagEditConfirm: document.getElementById('tagEditConfirm'),

  toast: document.getElementById('toast'),
};

/* ---------- Markdown（渲染 / 所见即所得序列化） ---------- */

const markedOptions = { gfm: true, breaks: true };

const turndown = new TurndownService({
  headingStyle: 'atx',
  hr: '---',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  emDelimiter: '*',
  strongDelimiter: '**',
  linkStyle: 'inlined',
});

const BLOCKED_TAGS = new Set([
  'SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'FORM', 'INPUT', 'BUTTON',
]);

// marked 不做消毒，这里做一层最小化处理：去掉可执行标签、事件属性与 javascript: 链接
function sanitizeHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('*').forEach((node) => {
    if (BLOCKED_TAGS.has(node.tagName)) {
      node.remove();
      return;
    }
    [...node.attributes].forEach((attr) => {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) node.removeAttribute(attr.name);
      else if ((name === 'href' || name === 'src') && /^\s*javascript:/i.test(attr.value)) {
        node.removeAttribute(attr.name);
      }
    });
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noreferrer noopener');
    }
  });
  return template.innerHTML;
}

function renderMarkdown(markdown) {
  return sanitizeHtml(marked.parse(String(markdown || ''), markedOptions));
}

// Chrome 的 contenteditable 常用 div 表示段落，统一成 p 以便 Markdown 序列化稳定
function normalizeEditorDom(root) {
  [...root.querySelectorAll('div')].reverse().forEach((div) => {
    const p = document.createElement('p');
    p.innerHTML = div.innerHTML;
    div.replaceWith(p);
  });
  root.querySelectorAll('pre').forEach((pre) => {
    if (!pre.querySelector('code')) {
      const code = document.createElement('code');
      code.textContent = pre.textContent;
      pre.textContent = '';
      pre.append(code);
    }
  });
  root.querySelectorAll('p').forEach((p) => {
    if (!p.textContent.trim() && !p.querySelector('img')) p.remove();
  });
}

function getEditorMarkdown() {
  const clone = els.noteEditor.cloneNode(true);
  normalizeEditorDom(clone);
  return turndown
    .turndown(clone.innerHTML || '')
    .replace(/^(\s*)[-*+]\s+/gm, '$1- ') // 统一列表符号与缩进，保证往返稳定
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function setEditorMarkdown(markdown) {
  els.noteEditor.innerHTML = markdown ? renderMarkdown(markdown) : '';
}

function editorPlainText() {
  return els.noteEditor.innerText.replace(/\u00a0/g, ' ').trim();
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ---------- 状态 ---------- */

const state = {
  mode: 'carousel',

  tags: [],
  tagByPath: new Map(),
  allNotes: [],
  folders: [],

  folderIndex: 0,
  folderKind: null,
  folderId: null,
  frontNotes: [],

  tabIndex: 0,
  tabKind: null,
  tabId: null,
  tabNotes: [],

  groups: [],
  groupIndex: 0,
  groupKey: '',
  noteId: null,

  editingId: null,
  draftTags: [],
  suggestions: [],
  composerBaseline: '',

  suggestTimer: null,
  suggestSeq: 0,

  search: { keyword: '', tagIds: new Set(), results: [] },
  searchSeq: 0,
  searchTimer: null,

  tagDialog: { mode: 'rename', tagId: null, mergeTargetId: null },
  tagEdit: { noteId: null, oldPath: '', path: '', busy: false },
  savedRange: null,
  exportBusy: false,
  toastTimer: null,
  suppressClick: false,
  dragNote: null,
  dropEl: null,
  moveBusy: false,
};

/* ---------- 通用工具 ---------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function basename(p) {
  return String(p || '').split('/').filter(Boolean).pop() || p;
}

function formatTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function excerpt(markdown, length = 28) {
  const plain = String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~\-[\]()!|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.slice(0, length) || '无标题记录';
}

function toast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.classList.toggle('is-error', isError);
  els.toast.classList.add('is-visible');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 2400);
}

function normalizeTag(name) {
  const cleaned = String(name || '').replace(/^#+/, '').trim();
  if (!cleaned) return '';
  return cleaned
    .split('/')
    .map((segment) => segment.trim().replace(/\s+/g, ' ').slice(0, 24))
    .join('/');
}

function tagSegments(name) {
  return String(name || '').split('/');
}

function sameTag(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}

function tagPathError(name) {
  const segments = tagSegments(name);
  if (segments.length > 3) return '最多支持三级标签';
  if (segments.some((segment) => !segment.trim())) return '标签路径不能有空层级';
  return '';
}

function tagById(id) {
  return state.tags.find((tag) => tag.id === id) || null;
}

function ancestors(tag) {
  const chain = [];
  let current = tag;
  let guard = 0;
  while (current && guard < 10) {
    chain.unshift(current);
    const parentId = current.parentId;
    current = parentId == null ? null : tagById(parentId);
    guard += 1;
  }
  return chain;
}

function groupKeyOf(group) {
  return `${group.kind}:${group.id == null ? '' : group.id}`;
}

/* ---------- 数据加载 ---------- */

async function refreshData() {
  const [tags, notes] = await Promise.all([window.api.listTags(), window.api.listNotes({})]);
  state.tags = tags;
  state.allNotes = notes;
  state.tagByPath = new Map(tags.map((tag) => [tag.path, tag]));
  state.folders = buildFolders();

  // 标签重命名/合并后，搜索里可能残留已删除的标签
  const alive = new Set(tags.map((tag) => tag.id));
  for (const id of [...state.search.tagIds]) {
    if (!alive.has(id)) state.search.tagIds.delete(id);
  }
  syncFolderIndex();
}

// 一级标签 → 文件夹；二级标签 → 分页签；一级/二级上的“未分页”记录单独成页
function buildFolders() {
  const byParent = new Map();
  for (const tag of state.tags) {
    const key = tag.parentId == null ? 'root' : String(tag.parentId);
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(tag);
  }

  const folders = [];
  for (const tag of byParent.get('root') || []) {
    const tabs = (byParent.get(String(tag.id)) || []).map((child) => ({
      kind: 'tag',
      id: child.id,
      name: child.name,
      path: child.path,
      count: child.totalCount,
    }));
    if (tag.count > 0) {
      tabs.push({ kind: 'direct', id: tag.id, name: '未分页', path: tag.path, count: tag.count });
    }
    if (!tabs.length) {
      tabs.push({ kind: 'direct', id: tag.id, name: '空文件夹', path: tag.path, count: 0 });
    }
    folders.push({
      kind: 'tag',
      id: tag.id,
      name: tag.name,
      path: tag.path,
      count: tag.totalCount,
      tabs,
    });
  }

  const untagged = state.allNotes.filter((note) => !note.tags.length);
  if (untagged.length || !folders.length) {
    folders.push({
      kind: 'untagged',
      id: null,
      name: '未归档',
      path: '',
      count: untagged.length,
      tabs: [{ kind: 'untagged', id: null, name: '未归档', path: '', count: untagged.length }],
    });
  }
  return folders;
}

function syncFolderIndex() {
  if (!state.folders.length) {
    state.folderIndex = 0;
    state.folderKind = null;
    state.folderId = null;
    return;
  }
  let index = state.folders.findIndex(
    (folder) => folder.kind === state.folderKind && (folder.id ?? null) === (state.folderId ?? null)
  );
  if (index < 0) index = Math.min(Math.max(state.folderIndex, 0), state.folders.length - 1);
  state.folderIndex = index;
  syncFolderRefs();
}

function syncFolderRefs() {
  const folder = state.folders[state.folderIndex] || null;
  state.folderKind = folder ? folder.kind : null;
  state.folderId = folder ? folder.id ?? null : null;
}

function syncTabRefs() {
  const folder = currentFolder();
  if (!folder) return;
  let index = folder.tabs.findIndex(
    (tab) => tab.kind === state.tabKind && (tab.id ?? null) === (state.tabId ?? null)
  );
  if (index < 0) index = Math.min(Math.max(state.tabIndex, 0), folder.tabs.length - 1);
  state.tabIndex = Math.max(0, index);
  const tab = folder.tabs[state.tabIndex];
  state.tabKind = tab ? tab.kind : null;
  state.tabId = tab ? tab.id ?? null : null;
}

function currentFolder() {
  return state.folders[state.folderIndex] || null;
}

function currentTab() {
  const folder = currentFolder();
  return folder ? folder.tabs[state.tabIndex] || null : null;
}

function currentGroup() {
  return state.groups[state.groupIndex] || null;
}

function currentNote() {
  return state.tabNotes.find((note) => note.id === state.noteId) || null;
}

async function loadFrontNotes() {
  const folder = currentFolder();
  if (!folder) {
    state.frontNotes = [];
    return;
  }
  if (folder.kind === 'untagged') {
    state.frontNotes = state.allNotes.filter((note) => !note.tags.length);
    return;
  }
  state.frontNotes = await window.api.listNotes({ tagIds: [folder.id] });
}

async function loadTabNotes() {
  const tab = currentTab();
  if (!tab) {
    state.tabNotes = [];
    return;
  }
  if (tab.kind === 'untagged') {
    state.tabNotes = state.allNotes.filter((note) => !note.tags.length);
    return;
  }
  const notes = await window.api.listNotes({ tagIds: [tab.id] });
  if (tab.kind === 'direct') {
    // “未分页”只包含直接挂在这一级、没有更细标签的记录
    state.tabNotes = notes.filter(
      (note) => note.tags.includes(tab.path) && !note.tags.some((p) => p.startsWith(`${tab.path}/`))
    );
    return;
  }
  state.tabNotes = notes;
}

/* ---------- 一、文件夹阵列 ---------- */

function renderCarousel() {
  els.carousel.textContent = '';
  els.stageHint.hidden = state.allNotes.length > 0;

  state.folders.forEach((folder, index) => {
    const node = el('div', 'folder');
    node.dataset.index = String(index);
    node.dataset.name = folder.name;
    node.dataset.kind = folder.kind;
    node.innerHTML = `
      <div class="back"></div>
      <div class="papers"><i></i><i></i><i></i></div>
      <div class="thick"></div>
      <div class="front"></div>
      <div class="fold"></div>
      <div class="name-plate">${escapeHtml(folder.name)}<small>${folder.tabs.length} 个分页签 · ${folder.count} 条记录</small></div>`;
    node.addEventListener('click', () => {
      if (state.mode !== 'carousel' || state.suppressClick) return;
      if (state.folderIndex === index) openFolder(index);
      else {
        state.folderIndex = index;
        syncFolderRefs();
        layoutCarousel();
      }
    });
    els.carousel.append(node);
  });

  if (state.folderIndex >= state.folders.length) state.folderIndex = Math.max(0, state.folders.length - 1);
  layoutCarousel();
}

function layoutCarousel() {
  [...els.carousel.children].forEach((node, index) => {
    node.classList.remove('active', 'opening', 'exit-left', 'exit-right');
    const offset = index - state.folderIndex;
    const x = offset * 300;
    const y = offset === 0 ? -26 : 26 + Math.abs(offset) * 16;
    const z = -Math.abs(offset) * 200;
    const rotate = offset === 0 ? 0 : offset > 0 ? -30 : 30;
    node.style.transform = `translate3d(${x}px, ${y}px, ${z}px) rotateY(${rotate}deg)`;
    node.style.opacity = Math.abs(offset) > 2 ? '0' : '1';
    node.style.zIndex = String(10 - Math.abs(offset));
    if (offset === 0) node.classList.add('active');
    node.setAttribute('aria-hidden', String(Math.abs(offset) > 2));
  });
}

function stepFolder(delta) {
  if (state.mode !== 'carousel' || !state.folders.length) return;
  const next = Math.min(state.folders.length - 1, Math.max(0, state.folderIndex + delta));
  if (next === state.folderIndex) return;
  state.folderIndex = next;
  syncFolderRefs();
  layoutCarousel();
}

/* ---------- 二、文件夹正面 ---------- */

async function openFolder(index, options = {}) {
  const { instant = false } = options;
  if (state.mode !== 'carousel' && !options.force) return;
  if (!state.folders.length) return;
  state.folderIndex = Math.max(0, Math.min(index, state.folders.length - 1));
  syncFolderRefs();
  state.mode = 'front';
  state.tabIndex = 0;
  state.tabKind = null;
  state.tabId = null;
  try {
    await loadFrontNotes();
  } catch (err) {
    toast(err?.message || '读取文件夹失败', true);
    state.mode = 'carousel';
    return;
  }
  syncTabRefs();
  renderFront();

  const nodes = [...els.carousel.children];
  nodes.forEach((node, i) => {
    node.classList.remove('active', 'opening', 'exit-left', 'exit-right');
    node.style.transform = '';
    node.style.opacity = '';
    node.classList.add(i === state.folderIndex ? 'opening' : i < state.folderIndex ? 'exit-left' : 'exit-right');
  });

  const show = () => {
    if (state.mode !== 'front') return;
    els.frontView.classList.add('show');
    nodes.forEach((node) => {
      node.style.opacity = '0';
    });
  };
  if (instant) show();
  else setTimeout(show, 380);
  updateModeHint();
}

function renderFront() {
  const folder = currentFolder();
  if (!folder) return;

  els.frontTabs.textContent = '';
  folder.tabs.forEach((tab, index) => {
    const btn = el('button', `tab${index === state.tabIndex ? ' active' : ''}`);
    btn.type = 'button';
    btn.dataset.tabKind = tab.kind;
    btn.dataset.tabId = tab.id == null ? '' : String(tab.id);
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(index === state.tabIndex));
    btn.append(el('span', 'tab-name', tab.name), el('span', 'tab-count', String(tab.count)));
    btn.addEventListener('click', () => {
      openDocs(index);
    });
    els.frontTabs.append(btn);
  });

  els.frontName.textContent = folder.name;
  const label = folder.kind === 'tag' ? '一级标签' : '未打标签';
  els.frontMeta.textContent = `${label} · ${folder.tabs.length} 个分页签 · ${folder.count} 条记录`;

  const recent = state.frontNotes.slice().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
  els.frontDesc.textContent = recent
    ? `最近更新：${recent.title || excerpt(recent.content)} · ${formatTime(recent.updatedAt)}`
    : '这个文件夹还空着，点「新增记录」写第一条。';

  els.frontPreview.textContent = '';
  const preview = state.frontNotes.slice(0, 3);
  if (!preview.length) {
    els.frontPreview.append(el('p', 'preview-empty', '暂无记录'));
  } else {
    preview.forEach((note) => {
      const row = el('button', 'preview-row');
      row.type = 'button';
      row.title = '打开这条记录';
      row.append(
        el('span', 'preview-title', note.title || excerpt(note.content, 40)),
        el('span', 'preview-time', formatTime(note.updatedAt))
      );
      row.addEventListener('click', () => revealNote(note));
      els.frontPreview.append(row);
    });
  }
}

async function backToCarousel() {
  if (state.mode === 'carousel') return;
  closeExportMenu();
  els.frontView.classList.remove('show');
  els.docsView.classList.remove('show');
  state.mode = 'carousel';
  // 期间可能新增/删除记录或调整标签，回到阵列时按最新数据重建文件夹
  renderCarousel();
  updateModeHint();
}

/* ---------- 三、文档列表 ---------- */

async function openDocs(tabIndex, options = {}) {
  const { instant = false, noteId = null } = options;
  const folder = currentFolder();
  if (!folder) return;
  const index = Math.max(0, Math.min(tabIndex, folder.tabs.length - 1));
  const tab = folder.tabs[index];
  state.tabIndex = index;
  state.tabKind = tab.kind;
  state.tabId = tab.id ?? null;
  state.mode = 'docs';

  try {
    await loadTabNotes();
  } catch (err) {
    toast(err?.message || '读取记录失败', true);
    return;
  }

  buildGroups();
  let gi = state.groups.findIndex((group) => groupKeyOf(group) === state.groupKey);
  if (gi < 0) gi = state.groups.findIndex((group) => group.notes.length);
  if (gi < 0) gi = 0;
  setGroup(gi);

  if (noteId != null) {
    const target = state.groups.findIndex((group) => group.notes.some((note) => note.id === noteId));
    if (target >= 0) setGroup(target, noteId);
  }

  renderDocs();
  if (!instant) spawnFlyPapers();

  const show = () => {
    if (state.mode !== 'docs') return;
    els.frontView.classList.remove('show');
    els.docsView.classList.add('show');
    els.paperScroll.scrollTop = 0;
  };
  if (instant) show();
  else setTimeout(show, 420);
  updateModeHint();
}

// 记录按三级标签分组；直接挂在分页签上的记录归入“直接归档”组
function buildGroups() {
  const tab = currentTab();
  state.groups = [];
  if (!tab) return;

  if (tab.kind === 'untagged') {
    state.groups = [
      {
        kind: 'untagged',
        id: null,
        name: '未归档',
        path: '',
        count: state.tabNotes.length,
        notes: state.tabNotes.slice(),
      },
    ];
    return;
  }

  if (tab.kind === 'direct') {
    state.groups = [
      {
        kind: 'direct',
        id: tab.id ?? null,
        name: '直接归档',
        path: tab.path,
        count: state.tabNotes.length,
        notes: state.tabNotes.slice(),
      },
    ];
    return;
  }

  const children = state.tags.filter((tag) => tag.parentId === tab.id);
  const groups = children.map((tag) => ({
    kind: 'tag',
    id: tag.id,
    name: tag.name,
    path: tag.path,
    count: 0,
    notes: [],
  }));
  const byId = new Map(groups.map((group) => [group.id, group]));
  const direct = { kind: 'direct', id: tab.id, name: '直接归档', path: tab.path, count: 0, notes: [] };

  for (const note of state.tabNotes) {
    for (const path of note.tags) {
      const tag = state.tagByPath.get(path);
      if (!tag || tag.parentId !== tab.id) continue;
      const group = byId.get(tag.id);
      if (group && !group.notes.includes(note)) group.notes.push(note);
    }
    if (note.tags.includes(tab.path) && !note.tags.some((p) => p.startsWith(`${tab.path}/`))) {
      direct.notes.push(note);
    }
  }

  if (direct.notes.length) groups.push(direct);
  if (!groups.length) groups.push(direct);
  for (const group of groups) group.count = group.notes.length;
  state.groups = groups;
}

function setGroup(index, noteId) {
  if (!state.groups.length) {
    state.groupIndex = 0;
    state.groupKey = '';
    state.noteId = null;
    return;
  }
  state.groupIndex = Math.max(0, Math.min(index, state.groups.length - 1));
  const group = state.groups[state.groupIndex];
  state.groupKey = groupKeyOf(group);
  state.noteId = noteId !== undefined ? noteId : group.notes[0]?.id ?? null;
}

/* ---------- 条目拖动：改挂三级标签 ---------- */

function setDropTarget(node) {
  if (state.dropEl === node) return;
  if (state.dropEl) state.dropEl.classList.remove('is-drop-target');
  state.dropEl = node || null;
  if (state.dropEl) state.dropEl.classList.add('is-drop-target');
}

function clearDropHighlight() {
  setDropTarget(null);
}

// 计算移动后的标签路径数组；无需变更时返回 null（空操作）
function nextTagsForMove(note, sourcePath, targetGroup) {
  const tab = currentTab();
  const lower = (s) => String(s || '').toLowerCase();
  const same = (a, b) => lower(a) === lower(b);

  if (!tab || !targetGroup || !targetGroup.path) return null;
  const rest = note.tags.filter((path) => !same(path, sourcePath));
  if (rest.length === note.tags.length) return null; // 源路径不在这条记录上：不动

  const next = rest.slice();
  if (targetGroup.kind === 'direct') {
    // 只有本二级下已无更深的标签时，才补二级路径，记录才会落回「直接归档」
    const deeper = next.some((path) => path.startsWith(`${tab.path}/`));
    if (!deeper && !next.some((path) => same(path, tab.path))) next.push(tab.path);
  } else if (!next.some((path) => same(path, targetGroup.path))) {
    next.push(targetGroup.path);
  }

  const key = (list) => list.map(lower).sort().join('\u0000');
  return key(next) === key(note.tags) ? null : next;
}

function canDropOnGroup(group) {
  const drag = state.dragNote;
  if (!drag || state.moveBusy) return false;
  if (!group || group.kind === 'untagged') return false;
  if (groupKeyOf(group) === drag.sourceKey) return false;
  const note = state.tabNotes.find((item) => item.id === drag.noteId);
  if (!note) return false;
  return Boolean(nextTagsForMove(note, drag.sourcePath, group));
}

async function moveNoteToGroup(note, sourceGroup, targetGroup) {
  if (state.moveBusy || !note || !sourceGroup || !targetGroup) return;
  const tab = currentTab();
  const next = nextTagsForMove(note, sourceGroup.path, targetGroup);
  if (!tab || !next) return;

  const wasSelected = state.noteId === note.id;
  const scrollTop = els.l3List.scrollTop;
  const tabKind = tab.kind;
  const tabId = tab.id ?? null;
  const row = els.l3List.querySelector(`.l3-note[data-note-id="${note.id}"]`);

  state.moveBusy = true;
  state.dragNote = null;
  state.suppressClick = true;
  setTimeout(() => {
    state.suppressClick = false;
  }, 260);
  clearDropHighlight();
  row?.classList.remove('is-dragging');
  row?.classList.add('is-busy');
  row?.setAttribute('aria-busy', 'true');

  try {
    await window.api.updateNote(note.id, {
      title: note.title,
      content: note.content,
      tags: next,
    });
  } catch {
    // 落库失败：不做任何乐观改动，条目仍在原位
    row?.classList.remove('is-busy');
    row?.removeAttribute('aria-busy');
    toast('移动失败，请重试', true);
    state.moveBusy = false;
    return;
  }

  try {
    await refreshData();
    const folder = currentFolder();
    let tabIndex = state.tabIndex;
    if (folder) {
      const found = folder.tabs.findIndex((item) =>
        tabKind === 'tag'
          ? item.kind === 'tag' && item.id === tabId
          : item.kind === tabKind && (item.id ?? null) === tabId
      );
      if (found >= 0) tabIndex = found;
    }
    if (wasSelected) state.groupKey = groupKeyOf(targetGroup);
    await openDocs(tabIndex, { instant: true, noteId: wasSelected ? note.id : state.noteId });
    els.l3List.scrollTop = scrollTop;
  } catch (err) {
    toast(err?.message || '读取记录失败', true);
  } finally {
    state.moveBusy = false;
  }
}

function renderDocs() {
  const folder = currentFolder();
  const tab = currentTab();
  const group = currentGroup();

  // 面包屑：文件夹 / 分页签 / 三级标签
  els.crumbs.textContent = '';
  if (folder) {
    els.crumbs.append(el('b', '', folder.name));
    if (tab && tab.name !== folder.name) els.crumbs.append(document.createTextNode(` / ${tab.name}`));
    if (group && group.name !== tab?.name) els.crumbs.append(document.createTextNode(` / ${group.name}`));
  }

  // 左列：三级标签 + 展开后的记录
  els.l3List.textContent = '';
  if (!state.groups.length) {
    els.l3List.append(el('li', 'l3-note-empty', '这里还没有三级标签'));
  }
  state.groups.forEach((item, index) => {
    const li = el('li', 'l3-item');
    const btn = el('button', `l3${index === state.groupIndex ? ' active' : ''}`);
    btn.type = 'button';
    btn.dataset.l3Kind = item.kind;
    btn.dataset.l3Id = item.id == null ? '' : String(item.id);
    btn.title = item.name;
    btn.setAttribute('aria-pressed', String(index === state.groupIndex));
    btn.append(el('i'), el('span', 'l3-name', item.name), el('small', '', String(item.count)));
    btn.addEventListener('click', () => {
      setGroup(index);
      renderDocs();
    });

    // 放置目标：三级标签行与「直接归档」行（「未归档」不是标签，不接受放置）
    if (item.kind !== 'untagged') {
      btn.addEventListener('dragover', (event) => {
        if (!canDropOnGroup(item)) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        setDropTarget(btn);
      });
      btn.addEventListener('dragleave', (event) => {
        if (event.relatedTarget && btn.contains(event.relatedTarget)) return;
        if (state.dropEl === btn) clearDropHighlight();
      });
      btn.addEventListener('drop', (event) => {
        if (!canDropOnGroup(item)) return;
        event.preventDefault();
        const drag = state.dragNote;
        if (!drag) return;
        const sourceGroup = state.groups.find((group) => groupKeyOf(group) === drag.sourceKey) || null;
        const dragged = state.tabNotes.find((note) => note.id === drag.noteId);
        if (!sourceGroup || !dragged) return;
        moveNoteToGroup(dragged, sourceGroup, item);
      });
    }
    li.append(btn);

    if (index === state.groupIndex) {
      const notes = el('ul', 'l3-notes');
      item.notes.forEach((note) => {
        const row = el('li');
        const noteBtn = el('button', `l3-note${note.id === state.noteId ? ' active' : ''}`);
        noteBtn.type = 'button';
        noteBtn.draggable = true;
        noteBtn.dataset.noteId = String(note.id);
        noteBtn.title = note.title || excerpt(note.content, 60);
        noteBtn.append(el('span', 'l3-note-title', note.title || excerpt(note.content, 22)));
        noteBtn.addEventListener('click', () => {
          state.noteId = note.id;
          renderDocs();
        });
        noteBtn.addEventListener('dragstart', (event) => {
          if (state.moveBusy) {
            event.preventDefault();
            return;
          }
          state.dragNote = {
            noteId: note.id,
            sourceKey: groupKeyOf(item),
            sourcePath: item.path,
          };
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', String(note.id));
          }
          noteBtn.classList.add('is-dragging');
        });
        noteBtn.addEventListener('dragend', () => {
          noteBtn.classList.remove('is-dragging');
          state.dragNote = null;
          clearDropHighlight();
        });
        row.append(noteBtn);
        notes.append(row);
      });
      if (!item.notes.length) notes.append(el('li', 'l3-note-empty', '这条标签下还没有记录'));
      li.append(notes);
    }

    els.l3List.append(li);
  });

  // 右侧：选中记录的 Markdown 正文
  const note = currentNote();
  const hasNote = Boolean(note);
  els.paperHead.hidden = !hasNote;
  els.paperEmpty.hidden = hasNote;
  els.paper.textContent = '';
  els.paperTags.textContent = '';
  els.paperTitle.textContent = hasNote ? note.title || '无标题记录' : '';
  if (hasNote) {
    els.paperTime.textContent = formatTime(note.createdAt);
    els.paperTime.dateTime = note.createdAt;
    for (const path of note.tags) {
      const chip = el('button', '', `#${path}`);
      chip.type = 'button';
      chip.title = '修改这条记录的标签';
      chip.setAttribute('aria-label', `修改标签 ${path}`);
      chip.addEventListener('click', () => openTagEdit(note, path));
      els.paperTags.append(chip);
    }
    els.paper.innerHTML = renderMarkdown(note.content);
  } else {
    els.paperTime.textContent = '';
    els.paperTime.removeAttribute('datetime');
  }

  els.docsEdit.disabled = !hasNote;
  els.docsDelete.disabled = !hasNote;
  els.docsExport.disabled = !hasNote;
}

function spawnFlyPapers() {
  for (let k = 0; k < 3; k += 1) {
    const paper = el('div', 'fly-paper');
    paper.style.animationDelay = `${k * 60}ms`;
    els.frontView.append(paper);
    setTimeout(() => paper.remove(), 900);
  }
}

async function backToFront() {
  if (state.mode !== 'docs') return;
  state.mode = 'front';
  els.docsView.classList.remove('show');
  try {
    await loadFrontNotes();
  } catch {
    /* 读取失败时保留旧数据 */
  }
  if (state.mode !== 'front') return; // 期间可能已经返回阵列
  renderFront();
  els.frontView.classList.add('show');
  updateModeHint();
}

/* ---------- 跳转到某条记录（搜索结果 / 预览行） ---------- */

async function revealNote(note) {
  if (!note) return;
  try {
    closeSearch();
    await refreshData();

    let folderKind = 'untagged';
    let folderId = null;
    let tabId = null;
    let groupKey = '';
    for (const path of note.tags) {
      const tag = state.tagByPath.get(path);
      if (!tag) continue;
      const chain = ancestors(tag);
      folderKind = 'tag';
      folderId = chain[0].id;
      if (chain[1]) {
        tabId = chain[1].id;
        groupKey = chain[2] ? `tag:${chain[2].id}` : `direct:${chain[1].id}`;
      }
      break;
    }

    let fi = state.folders.findIndex(
      (folder) => folder.kind === folderKind && (folder.id ?? null) === folderId
    );
    if (fi < 0) fi = 0;
    state.folderIndex = fi;
    syncFolderRefs();

    const folder = currentFolder();
    let ti = 0;
    if (folder) {
      if (tabId != null) {
        const found = folder.tabs.findIndex((tab) => tab.kind === 'tag' && tab.id === tabId);
        if (found >= 0) ti = found;
      } else if (folder.kind === 'tag') {
        const found = folder.tabs.findIndex((tab) => tab.kind === 'direct');
        if (found >= 0) ti = found;
      }
    }

    state.groupKey = groupKey;
    await openDocs(ti, { instant: true, noteId: note.id });
  } catch (err) {
    toast(err?.message || '打开记录失败', true);
  }
}

/* ---------- 录入 / 编辑 ---------- */

function contextTagPaths() {
  if (state.mode === 'docs') {
    const group = currentGroup();
    if (group && group.kind === 'tag' && group.id != null) {
      const tag = tagById(group.id);
      if (tag) return [tag.path];
    }
    const tab = currentTab();
    if (tab && tab.kind === 'tag' && tab.id != null) {
      const tag = tagById(tab.id);
      if (tag) return [tag.path];
    }
    return [];
  }
  if (state.mode === 'front') {
    const folder = currentFolder();
    if (folder && folder.kind === 'tag') return [folder.path];
  }
  return [];
}

function resetComposer() {
  state.editingId = null;
  state.draftTags = [];
  state.suggestions = [];
  state.composerBaseline = '';
  els.noteTitle.value = '';
  els.noteEditor.innerHTML = '';
  els.tagInput.value = '';
  els.blockSelect.value = 'p';
  els.composerTitle.textContent = '新建记录';
  els.saveNote.textContent = '保存记录';
  els.cancelEdit.hidden = true;
  hideLinkPopover();
  renderDraftTags();
  renderSuggestions();
  composerPicker?.hide();
}

function composerDirty() {
  if (els.composerOverlay.hidden) return false;
  const snapshot = JSON.stringify({
    title: els.noteTitle.value.trim(),
    content: getEditorMarkdown(),
    tags: state.draftTags,
  });
  return snapshot !== state.composerBaseline;
}

function openComposer(note) {
  resetComposer();
  if (note) {
    state.editingId = note.id;
    state.draftTags = [...note.tags];
    els.noteTitle.value = note.title;
    setEditorMarkdown(note.content);
    els.composerTitle.textContent = '编辑记录';
    els.saveNote.textContent = '保存修改';
    els.cancelEdit.hidden = false;
    els.composerContext.textContent = note.tags.length
      ? `当前标签：${note.tags.map((t) => `#${t}`).join(' ')}`
      : '这条记录没有标签，保存后会进入「未归档」。';
  } else {
    const prefill = contextTagPaths();
    state.draftTags = prefill;
    els.composerTitle.textContent = '新建记录';
    els.composerContext.textContent = prefill.length
      ? `保存后归档到：${prefill.map((t) => `#${t}`).join(' ')}（可增删标签）`
      : '没有标签的记录会进入「未归档」文件夹。';
  }
  renderDraftTags();
  renderSuggestions();
  els.composerOverlay.hidden = false;
  state.composerBaseline = JSON.stringify({
    title: els.noteTitle.value.trim(),
    content: getEditorMarkdown(),
    tags: state.draftTags,
  });
  els.noteEditor.focus();
  if (note) placeCaretAtEnd(els.noteEditor);
}

function closeComposer(force = false) {
  if (els.composerOverlay.hidden) return true;
  if (!force && composerDirty()) {
    // 避免误点遮罩丢掉已写内容
    if (!window.confirm('放弃未保存的内容？')) return false;
  }
  els.composerOverlay.hidden = true;
  resetComposer();
  return true;
}

function placeCaretAtEnd(node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

function renderDraftTags() {
  els.draftTags.textContent = '';
  for (const name of state.draftTags) {
    const li = el('li', 'chip');
    li.append(el('span', 'chip-text', `#${name}`));
    const x = el('button', 'chip-x', '×');
    x.type = 'button';
    x.title = '移除标签';
    x.setAttribute('aria-label', `移除标签 ${name}`);
    x.addEventListener('click', () => removeDraftTag(name));
    li.append(x);
    els.draftTags.append(li);
  }
  els.draftStatus.textContent = state.draftTags.length ? `${state.draftTags.length} 个标签` : '';
}

function addDraftTag(raw) {
  const name = normalizeTag(raw);
  if (!name) return;
  const error = tagPathError(name);
  if (error) {
    toast(error, true);
    return;
  }
  if (state.draftTags.some((tag) => sameTag(tag, name))) {
    toast(`「${name}」已经加过了`);
    return;
  }
  if (state.draftTags.length >= 12) {
    toast('一条记录最多 12 个标签', true);
    return;
  }
  const existing = state.tags.find((tag) => sameTag(tag.path, name));
  state.draftTags.push(existing ? existing.path : name);
  renderDraftTags();
  renderSuggestions();
}

function removeDraftTag(name) {
  state.draftTags = state.draftTags.filter((tag) => !sameTag(tag, name));
  renderDraftTags();
  renderSuggestions();
}

function renderSuggestions() {
  const visible = state.suggestions.filter(
    (name) => !state.draftTags.some((tag) => sameTag(tag, name))
  );
  els.suggestChips.textContent = '';
  els.suggestRow.hidden = visible.length === 0;

  for (const name of visible) {
    const li = el('li', 'chip');
    const add = el('button', 'suggest-chip-add');
    add.type = 'button';
    add.title = `添加标签「${name}」`;
    add.append(el('span', 'plus', '+'), el('span', '', name));
    add.addEventListener('click', () => {
      addDraftTag(name);
      els.tagInput.focus();
    });

    const x = el('button', 'chip-x', '×');
    x.type = 'button';
    x.title = '忽略这个候选';
    x.setAttribute('aria-label', `忽略候选标签 ${name}`);
    x.addEventListener('click', () => {
      state.suggestions = state.suggestions.filter((s) => !sameTag(s, name));
      renderSuggestions();
    });

    li.append(add, x);
    els.suggestChips.append(li);
  }
}

function scheduleSuggestions() {
  clearTimeout(state.suggestTimer);
  const plain = editorPlainText();
  if (!plain) {
    state.suggestions = [];
    renderSuggestions();
    return;
  }
  state.suggestTimer = setTimeout(async () => {
    const seq = ++state.suggestSeq;
    try {
      const suggestions = await window.api.suggestTags(plain);
      if (seq !== state.suggestSeq) return; // 丢弃过期结果
      state.suggestions = suggestions;
      renderSuggestions();
    } catch (err) {
      console.error('生成标签建议失败', err);
    }
  }, 450);
}

async function saveNote() {
  const content = getEditorMarkdown();
  if (!content) {
    toast('正文不能为空', true);
    els.noteEditor.focus();
    return;
  }
  const payload = {
    title: els.noteTitle.value.trim(),
    content,
    tags: state.draftTags,
  };

  els.saveNote.disabled = true;
  try {
    let saved;
    if (state.editingId) {
      saved = await window.api.updateNote(state.editingId, payload);
      toast('已保存修改');
    } else {
      saved = await window.api.createNote(payload);
      toast('已保存');
    }
    closeComposer(true);
    await revealNote(saved);
  } catch (err) {
    toast(err?.message || '保存失败', true);
  } finally {
    els.saveNote.disabled = false;
  }
}

async function deleteCurrentNote() {
  const note = currentNote();
  if (!note) return;
  const label = note.title ? `「${note.title}」` : '这条记录';
  if (!window.confirm(`删除${label}？此操作不可撤销。`)) return;
  try {
    await window.api.deleteNote(note.id);
    if (state.editingId === note.id) closeComposer(true);
    toast('已删除');
    await refreshData();
    await openDocs(state.tabIndex, { instant: true });
  } catch (err) {
    toast(err?.message || '删除失败', true);
  }
}

/* ---------- 点击标签胶囊：就地改这一条标签 ---------- */

function openTagEdit(note, oldPath) {
  if (!note || !oldPath) return;
  state.tagEdit = { noteId: note.id, oldPath, path: oldPath, busy: false };
  els.tagEditInput.value = oldPath;
  els.tagEditOverlay.hidden = false;
  renderTagEdit();
  els.tagEditInput.focus();
  els.tagEditInput.select();
  // 预填的就是当前值，先不弹补全浮层，等用户输入时再出现
  tagEditPicker?.hide();
}

function renderTagEdit() {
  const t = state.tagEdit;
  if (els.tagEditOverlay.hidden) return;
  const note = state.tabNotes.find((item) => item.id === t.noteId);
  const others = (note?.tags || []).filter((path) => !sameTag(path, t.oldPath));
  els.tagEditHint.textContent = others.length
    ? `只改这一条标签，其他标签将保留：${others.map((path) => `#${path}`).join(' ')}`
    : '只改这一条标签，点「确定」立即生效。';

  els.tagEditChips.textContent = '';
  if (t.path) {
    const li = el('li', 'chip');
    li.append(el('span', 'chip-text', `#${t.path}`));
    els.tagEditChips.append(li);
  }

  els.tagEditConfirm.disabled = t.busy || !t.path || sameTag(t.path, t.oldPath);
  els.tagEditCancel.disabled = t.busy;
}

// 选中 / 新建某个路径后替换唯一一条 chip（不追加、不删除）
function setTagEditPath(raw) {
  const name = normalizeTag(raw);
  if (!name) return;
  const error = tagPathError(name);
  if (error) {
    toast(error, true);
    return;
  }
  const existing = state.tags.find((tag) => sameTag(tag.path, name));
  state.tagEdit.path = existing ? existing.path : name;
  renderTagEdit();
}

function closeTagEdit() {
  if (els.tagEditOverlay.hidden) return;
  els.tagEditOverlay.hidden = true;
  els.tagEditInput.value = '';
  tagEditPicker?.hide();
  state.tagEdit = { noteId: null, oldPath: '', path: '', busy: false };
}

// 新路径是否仍落在该分页签的可浏览子树内
function pathStaysInTab(path, tab) {
  if (!tab || !path) return false;
  if (tab.kind === 'tag') {
    const lower = path.toLowerCase();
    return sameTag(path, tab.path) || lower.startsWith(`${tab.path.toLowerCase()}/`);
  }
  if (tab.kind === 'direct') return sameTag(path, tab.path);
  return false;
}

async function commitTagEdit() {
  const t = state.tagEdit;
  const note = state.tabNotes.find((item) => item.id === t.noteId);
  if (!note || !t.path || t.busy || sameTag(t.path, t.oldPath)) return;

  const oldPath = t.oldPath;
  const newPath = t.path;
  const next = note.tags.filter((path) => !sameTag(path, oldPath));
  if (!next.some((path) => sameTag(path, newPath))) next.push(newPath);

  const existed = state.tags.some((tag) => sameTag(tag.path, newPath));
  const stays = pathStaysInTab(newPath, currentTab());
  const scrollTop = els.l3List.scrollTop;

  t.busy = true;
  renderTagEdit();
  try {
    await window.api.updateNote(note.id, {
      title: note.title,
      content: note.content,
      tags: next,
    });
  } catch {
    t.busy = false;
    renderTagEdit();
    toast('修改标签失败，请重试', true);
    return;
  }

  closeTagEdit();
  let message = `已改到 #${newPath}`;
  if (!existed) message += '（新建标签）';
  if (!stays) message += '，已移出当前视图';
  toast(message);

  try {
    // 不跳转：沿用当前文件夹 / 分页签，仅重载当前视图并刷新计数
    await refreshData();
    syncTabRefs();
    await openDocs(state.tabIndex, { instant: true });
    els.l3List.scrollTop = scrollTop;
  } catch (err) {
    toast(err?.message || '读取记录失败', true);
  }
}

/* ---------- 搜索 ---------- */

function openSearch() {
  state.search.keyword = '';
  state.search.tagIds.clear();
  els.searchInput.value = '';
  renderSearchTags();
  els.searchOverlay.hidden = false;
  runSearch();
  setTimeout(() => els.searchInput.focus(), 30);
}

function closeSearch() {
  els.searchOverlay.hidden = true;
}

function renderSearchTags() {
  els.searchTagList.textContent = '';
  if (!state.tags.length) {
    els.searchTagList.append(el('span', 'sheet-status', '还没有标签'));
    return;
  }
  for (const tag of state.tags) {
    const btn = el('button', `search-tag${state.search.tagIds.has(tag.id) ? ' is-active' : ''}`);
    btn.type = 'button';
    btn.dataset.tagId = String(tag.id);
    btn.dataset.depth = String(tag.depth);
    btn.setAttribute('aria-pressed', String(state.search.tagIds.has(tag.id)));
    btn.title = tag.depth === 1 ? tag.path : `${tag.path}（含下级 ${tag.totalCount} 条）`;
    btn.append(document.createTextNode(tag.name), el('small', '', String(tag.totalCount)));
    btn.addEventListener('click', () => {
      if (state.search.tagIds.has(tag.id)) state.search.tagIds.delete(tag.id);
      else state.search.tagIds.add(tag.id);
      renderSearchTags();
      runSearch();
    });
    els.searchTagList.append(btn);
  }
}

async function runSearch() {
  const seq = ++state.searchSeq;
  const filter = { tagIds: [...state.search.tagIds], keyword: state.search.keyword };
  try {
    const notes = await window.api.listNotes(filter);
    if (seq !== state.searchSeq) return;
    state.search.results = notes;
    renderSearchResults();
  } catch (err) {
    toast(err?.message || '搜索失败', true);
  }
}

function renderSearchResults() {
  const results = state.search.results;
  els.searchResults.textContent = '';
  const activeTags = state.tags.filter((tag) => state.search.tagIds.has(tag.id));
  const meta = [`${results.length} 条结果`];
  if (activeTags.length) meta.push(activeTags.map((tag) => `#${tag.path}`).join(' '));
  if (state.search.keyword) meta.push(`“${state.search.keyword}”`);
  els.searchStatus.textContent = meta.join(' · ');

  if (!results.length) {
    els.searchResults.append(el('p', 'search-empty', '没有匹配的记录，换个关键词或减少标签。'));
    return;
  }
  results.slice(0, 80).forEach((note) => {
    const btn = el('button', 'search-result');
    btn.type = 'button';
    btn.dataset.noteId = String(note.id);
    btn.append(el('span', '', note.title || excerpt(note.content, 30)));
    btn.append(el('small', '', `${note.tags.join(' · ') || '未归档'} · ${formatTime(note.createdAt)}`));
    btn.addEventListener('click', () => revealNote(note));
    els.searchResults.append(btn);
  });
}

/* ---------- 设置 · 标签管理 ---------- */

function openSettings() {
  renderSettings();
  els.settingsOverlay.hidden = false;
}

function closeSettings() {
  els.settingsOverlay.hidden = true;
}

function renderSettings() {
  els.settingsTree.textContent = '';
  els.settingsStatus.textContent = `${state.tags.length} 个标签 · ${state.allNotes.length} 条记录`;
  if (!state.tags.length) {
    els.settingsTree.append(el('p', 'settings-empty', '还没有标签。保存一条带标签的记录后，这里会出现标签树。'));
    return;
  }

  for (const tag of state.tags) {
    const row = el('div', 'settings-row');
    row.dataset.path = tag.path;
    row.dataset.tagId = String(tag.id);
    row.style.paddingLeft = `${(tag.depth - 1) * 16 + 10}px`;
    row.title = tag.path;

    const name = el('span', 'settings-name', tag.name);
    row.append(name, el('span', 'settings-count', String(tag.count)));
    if (tag.totalCount > tag.count) {
      const agg = el('span', 'settings-count settings-count--agg', `共${tag.totalCount}`);
      agg.title = `含下级合计 ${tag.totalCount} 条`;
      row.append(agg);
    }

    const actions = el('span', 'settings-actions');
    const childBtn = el('button', 'icon-btn icon-btn--tiny', '＋');
    childBtn.type = 'button';
    childBtn.title = tag.depth >= 3 ? '最多支持三级标签' : '新建子标签';
    childBtn.setAttribute('aria-label', `新建子标签 ${tag.path}`);
    childBtn.disabled = tag.depth >= 3;
    childBtn.addEventListener('click', () => openTagChild(tag));

    const renameBtn = el('button', 'icon-btn icon-btn--tiny', '✎');
    renameBtn.type = 'button';
    renameBtn.title = '重命名';
    renameBtn.setAttribute('aria-label', `重命名标签 ${tag.path}`);
    renameBtn.addEventListener('click', () => openTagRename(tag));

    const mergeBtn = el('button', 'icon-btn icon-btn--tiny', '⇄');
    mergeBtn.type = 'button';
    mergeBtn.title = '合并到其他标签';
    mergeBtn.setAttribute('aria-label', `合并标签 ${tag.path}`);
    mergeBtn.disabled = state.tags.length < 2;
    mergeBtn.addEventListener('click', () => openTagMerge(tag));

    const deleteBtn = el('button', 'icon-btn icon-btn--tiny icon-btn--danger');
    deleteBtn.type = 'button';
    deleteBtn.title = '删除标签';
    deleteBtn.setAttribute('aria-label', `删除标签 ${tag.path}`);
    deleteBtn.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3.2h4v1.3M4.3 4.5l.6 8.2h6.2l.6-8.2M6.7 7v3.4M9.3 7v3.4" /></svg>';
    deleteBtn.addEventListener('click', () => openTagDelete(tag));

    actions.append(childBtn, renameBtn, mergeBtn, deleteBtn);
    row.append(actions);
    els.settingsTree.append(row);
  }
}

function openTagRename(tag) {
  state.tagDialog = { mode: 'rename', tagId: tag.id, mergeTargetId: null };
  els.tagDialogTitle.textContent = '重命名标签';
  els.tagDialogHint.textContent = `#${tag.path} · ${tag.count} 条记录（含下级 ${tag.totalCount} 条）`;
  els.tagRenameRow.hidden = false;
  els.tagMergeRow.hidden = true;
  els.tagDeleteRow.hidden = true;
  els.tagDialogConfirm.classList.remove('primary--danger');
  els.tagRenameInput.value = tag.name;
  els.tagRenameInput.placeholder = '新的标签名';
  els.tagDialogConfirm.textContent = '保存';
  els.tagDialogOverlay.hidden = false;
  els.tagRenameInput.focus();
  els.tagRenameInput.select();
}

function openTagChild(tag) {
  if (tag.depth >= 3) {
    toast('最多支持三级标签', true);
    return;
  }
  state.tagDialog = { mode: 'create-child', tagId: tag.id, mergeTargetId: null };
  els.tagDialogTitle.textContent = '新建子标签';
  els.tagDialogHint.textContent = `在「${tag.path}」下新建第 ${tag.depth + 1} 级标签`;
  els.tagRenameRow.hidden = false;
  els.tagMergeRow.hidden = true;
  els.tagDeleteRow.hidden = true;
  els.tagDialogConfirm.classList.remove('primary--danger');
  els.tagRenameInput.value = '';
  els.tagRenameInput.placeholder = '子标签名';
  els.tagDialogConfirm.textContent = '创建';
  els.tagDialogOverlay.hidden = false;
  els.tagRenameInput.focus();
}

function isDescendantId(tagId, ancestorId) {
  let current = tagById(tagId);
  let guard = 0;
  while (current?.parentId != null && guard < 10) {
    if (current.parentId === ancestorId) return true;
    current = tagById(current.parentId);
    guard += 1;
  }
  return false;
}

function openTagMerge(tag) {
  const candidates = state.tags.filter((item) => item.id !== tag.id && !isDescendantId(item.id, tag.id));
  if (!candidates.length) {
    toast('没有可合并的目标标签', true);
    return;
  }
  state.tagDialog = { mode: 'merge', tagId: tag.id, mergeTargetId: null };
  els.tagDialogTitle.textContent = '合并标签';
  els.tagDialogHint.textContent = `把「${tag.path}」的 ${tag.count} 条记录及整棵子树合并到目标标签；同名子标签会递归合并，原标签随后删除。`;
  els.tagRenameRow.hidden = true;
  els.tagMergeRow.hidden = false;
  els.tagDeleteRow.hidden = true;
  els.tagDialogConfirm.classList.remove('primary--danger');
  els.tagMergeSearch.value = '';
  els.tagDialogConfirm.textContent = '合并';
  renderMergeList('');
  els.tagDialogOverlay.hidden = false;
  els.tagMergeSearch.focus();
}

async function openTagDelete(tag) {
  let info;
  try {
    info = await window.api.previewTagDelete(tag.id);
  } catch (err) {
    toast(err?.message || '读取删除影响失败', true);
    return;
  }
  state.tagDialog = { mode: 'delete', tagId: tag.id, mergeTargetId: null };
  els.tagDialogTitle.textContent = '删除标签';
  els.tagDialogHint.textContent = `#${info.path} · 删除后不可撤销`;
  els.tagRenameRow.hidden = true;
  els.tagMergeRow.hidden = true;
  els.tagDeleteRow.hidden = false;
  renderDeleteSummary(info);
  els.tagDialogConfirm.textContent = '删除';
  els.tagDialogConfirm.classList.add('primary--danger');
  els.tagDialogOverlay.hidden = false;
  els.tagDialogCancel.focus();
}

function renderDeleteSummary(info) {
  const { path, descendantCount, affected, untagged } = info;
  const items = [];
  items.push(
    descendantCount > 0
      ? `将删除「${path}」及 ${descendantCount} 个子标签（共 ${descendantCount + 1} 个标签）`
      : `将删除「${path}」`
  );
  items.push(
    untagged > 0 ? `${untagged} 条记录会失去全部标签，变为未归档` : '没有记录会变为未归档'
  );
  const kept = affected - untagged;
  if (kept > 0) items.push(`${kept} 条记录仍保留其他标签`);

  els.tagDeleteList.textContent = '';
  for (const text of items) els.tagDeleteList.append(el('li', '', text));
}

function deletionToast(result) {
  const head =
    result.descendantCount > 0
      ? `已删除「${result.removedPath}」及 ${result.descendantCount} 个子标签`
      : `已删除「${result.removedPath}」`;
  return result.untagged > 0 ? `${head}，${result.untagged} 条记录已变为未归档` : head;
}

function renderMergeList(keyword) {
  const { tagId } = state.tagDialog;
  const lower = String(keyword || '').trim().toLowerCase();
  const candidates = state.tags.filter(
    (tag) =>
      tag.id !== tagId &&
      !isDescendantId(tag.id, tagId) &&
      (!lower || tag.path.toLowerCase().includes(lower))
  );
  els.tagMergeList.textContent = '';
  if (!candidates.length) {
    els.tagMergeList.append(el('li', 'merge-empty', '没有匹配的标签'));
    state.tagDialog.mergeTargetId = null;
    return;
  }
  if (
    !state.tagDialog.mergeTargetId ||
    !candidates.some((tag) => tag.id === state.tagDialog.mergeTargetId)
  ) {
    state.tagDialog.mergeTargetId = candidates[0].id;
  }
  for (const tag of candidates) {
    const li = el('li');
    const btn = el('button', 'merge-item');
    btn.type = 'button';
    btn.setAttribute('aria-selected', String(state.tagDialog.mergeTargetId === tag.id));
    btn.append(el('span', '', tag.path), el('span', 'merge-count', String(tag.totalCount)));
    btn.addEventListener('click', () => {
      state.tagDialog.mergeTargetId = tag.id;
      renderMergeList(els.tagMergeSearch.value);
    });
    li.append(btn);
    els.tagMergeList.append(li);
  }
}

function closeTagDialog() {
  els.tagDialogOverlay.hidden = true;
  state.tagDialog = { mode: 'rename', tagId: null, mergeTargetId: null };
}

function selectedTagIdsAfterMerge(removedId, targetId) {
  if (!state.search.tagIds.has(removedId)) return;
  state.search.tagIds.delete(removedId);
  state.search.tagIds.add(targetId);
}

async function confirmTagDialog() {
  const { mode, tagId, mergeTargetId } = state.tagDialog;
  els.tagDialogConfirm.disabled = true;
  try {
    if (mode === 'rename') {
      const name = normalizeTag(els.tagRenameInput.value);
      if (!name) {
        toast('标签名不能为空', true);
        return;
      }
      if (name.includes('/')) {
        toast('标签名不能包含 /', true);
        return;
      }
      const result = await window.api.renameTag(tagId, name);
      if (result.merged) {
        selectedTagIdsAfterMerge(result.removedId, result.targetId);
        toast(`已合并到「${result.targetName}」`);
      } else if (result.unchanged) {
        toast('标签名未变化');
      } else {
        toast('标签已重命名');
      }
    } else if (mode === 'create-child') {
      const name = normalizeTag(els.tagRenameInput.value);
      if (!name) {
        toast('子标签名不能为空', true);
        return;
      }
      if (name.includes('/')) {
        toast('标签名不能包含 /', true);
        return;
      }
      const created = await window.api.createChildTag(tagId, name);
      toast(`已新建「${created.path}」`);
    } else if (mode === 'delete') {
      try {
        const result = await window.api.deleteTag(tagId);
        toast(deletionToast(result));
      } catch {
        toast('删除标签失败，请重试', true);
        return;
      }
    } else {
      if (!mergeTargetId) {
        toast('请选择目标标签', true);
        return;
      }
      const result = await window.api.mergeTag(tagId, mergeTargetId);
      selectedTagIdsAfterMerge(result.removedId, result.targetId);
      toast(`「${result.removedName}」已合并到「${result.targetName}」`);
    }
    closeTagDialog();
    await refreshData();
    renderSettings();
    await refreshView();
  } catch (err) {
    toast(err?.message || '操作失败', true);
  } finally {
    els.tagDialogConfirm.disabled = false;
  }
}

async function refreshView() {
  if (state.mode === 'carousel') {
    renderCarousel();
    return;
  }
  if (state.mode === 'front') {
    await loadFrontNotes();
    renderFront();
    return;
  }
  syncTabRefs();
  await openDocs(state.tabIndex, { instant: true });
}

/* ---------- 标签路径补全（录入面板 / 改标签面板共用） ---------- */

// 补全逻辑收进 picker：浮层渲染、上下键、回车提交、Esc 收起、失焦收起都由它负责。
// onPick(name) 由调用方决定"追加到已选标签"还是"替换唯一一条"，补全本身不关心。
function createTagPicker({ input, menu, getExcluded, onPick, onBackspaceEmpty = null, stopEscape = false }) {
  const picker = { input, menu, items: [], index: -1 };

  function hide() {
    menu.hidden = true;
    menu.textContent = '';
    picker.items = [];
    picker.index = -1;
  }

  function setIndex(index) {
    picker.index = index;
    [...menu.querySelectorAll('.tag-menu-item')].forEach((node, i) => {
      node.classList.toggle('is-active', i === index);
    });
  }

  function commit(index) {
    const item = picker.items[index];
    if (!item) return;
    onPick(item.name);
    input.value = '';
    hide();
    input.focus();
  }

  function show(query) {
    const q = normalizeTag(query);
    const lower = q.toLowerCase();
    const chosen = new Set((getExcluded() || []).map((tag) => String(tag).toLowerCase()));

    const matches = state.tags
      .filter((tag) => !chosen.has(tag.path.toLowerCase()))
      .filter((tag) => (lower ? tag.path.toLowerCase().includes(lower) : true))
      .slice(0, 6);

    const exact = state.tags.find((tag) => sameTag(tag.path, q));
    const items = matches.map((tag) => ({ type: 'existing', name: tag.path, count: tag.totalCount }));
    if (q && !exact && !chosen.has(lower) && !tagPathError(q)) {
      items.push({ type: 'new', name: q, count: 0 });
    }

    picker.items = items;
    picker.index = items.length ? 0 : -1;
    menu.textContent = '';

    if (!items.length) {
      menu.append(el('div', 'tag-menu-empty', tagPathError(normalizeTag(query)) || '输入新标签后按回车创建'));
    } else {
      items.forEach((item, index) => {
        const btn = el('button', `tag-menu-item${item.type === 'new' ? ' is-new' : ''}`);
        btn.type = 'button';
        btn.setAttribute('role', 'option');
        btn.append(el('span', 'tag-menu-name', item.type === 'new' ? `新建「${item.name}」` : item.name));
        if (item.type === 'existing') btn.append(el('span', 'tag-menu-count', String(item.count)));
        btn.addEventListener('mouseenter', () => setIndex(index));
        btn.addEventListener('mousedown', (event) => {
          event.preventDefault();
          commit(index);
        });
        menu.append(btn);
      });
      setIndex(0);
    }

    menu.hidden = false;
  }

  function bind() {
    input.addEventListener('input', () => show(input.value));
    input.addEventListener('focus', () => show(input.value));
    input.addEventListener('blur', () => setTimeout(hide, 120));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' && !menu.hidden) {
        event.preventDefault();
        if (!picker.items.length) return;
        setIndex((picker.index + 1) % picker.items.length);
      } else if (event.key === 'ArrowUp' && !menu.hidden) {
        event.preventDefault();
        if (!picker.items.length) return;
        setIndex((picker.index - 1 + picker.items.length) % picker.items.length);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        if (!menu.hidden && picker.index >= 0) commit(picker.index);
        else if (input.value.trim()) {
          onPick(input.value);
          input.value = '';
          hide();
        }
      } else if (event.key === 'Escape') {
        const wasOpen = !menu.hidden;
        hide();
        // 改标签面板里 Esc 只收浮层，不让它继续冒泡去关面板
        if (wasOpen && stopEscape) event.stopPropagation();
      } else if (event.key === 'Backspace' && !input.value && onBackspaceEmpty) {
        onBackspaceEmpty();
      }
    });
  }

  return { show, hide, bind, contains: (node) => input.parentElement.contains(node) };
}

let composerPicker = null;
let tagEditPicker = null;

/* ---------- 编辑器工具栏 ---------- */

function exec(command, value = null) {
  els.noteEditor.focus();
  document.execCommand(command, false, value);
}

function currentBlockTag() {
  const value = String(document.queryCommandValue('formatBlock') || 'p').toLowerCase();
  if (value === 'h1' || value === 'h2' || value === 'h3' || value === 'blockquote' || value === 'pre') {
    return value;
  }
  return 'p';
}

function updateToolbarState() {
  els.editorToolbar.querySelectorAll('[data-cmd]').forEach((btn) => {
    const cmd = btn.dataset.cmd;
    let active = false;
    if (cmd === 'bold') active = document.queryCommandState('bold');
    else if (cmd === 'italic') active = document.queryCommandState('italic');
    else if (cmd === 'ul') active = document.queryCommandState('insertUnorderedList');
    else if (cmd === 'ol') active = document.queryCommandState('insertOrderedList');
    else if (cmd === 'blockquote') active = currentBlockTag() === 'blockquote';
    else if (cmd === 'codeBlock') active = currentBlockTag() === 'pre';
    btn.classList.toggle('is-active', Boolean(active));
  });
  const block = currentBlockTag();
  if (block === 'h2' || block === 'h3' || block === 'p') els.blockSelect.value = block;
}

function toggleBlock(tagName) {
  const current = currentBlockTag();
  exec('formatBlock', current === tagName ? '<p>' : `<${tagName}>`);
}

function applyInlineCode() {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const text = sel.toString();
  if (!text) {
    toast('先选中要设为代码的文字');
    return;
  }
  document.execCommand('insertHTML', false, `<code>${escapeHtml(text)}</code>`);
}

function openLinkPopover() {
  const sel = window.getSelection();
  state.savedRange = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  els.linkUrl.value = '';
  els.linkPopover.hidden = false;
  els.linkUrl.focus();
}

function hideLinkPopover() {
  els.linkPopover.hidden = true;
  state.savedRange = null;
}

function applyLink() {
  let url = els.linkUrl.value.trim();
  if (!url) {
    hideLinkPopover();
    return;
  }
  if (!/^(https?:|mailto:)/i.test(url)) {
    url = /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(url) ? `mailto:${url}` : `https://${url}`;
  }
  const range = state.savedRange;
  hideLinkPopover();
  els.noteEditor.focus();
  if (range) {
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
  if (els.noteEditor.innerText.trim() && String(window.getSelection()).length) {
    document.execCommand('createLink', false, url);
  } else {
    document.execCommand('insertHTML', false, `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`);
  }
}

function handleToolbarCommand(cmd) {
  switch (cmd) {
    case 'bold':
      exec('bold');
      break;
    case 'italic':
      exec('italic');
      break;
    case 'ul':
      exec('insertUnorderedList');
      break;
    case 'ol':
      exec('insertOrderedList');
      break;
    case 'blockquote':
      toggleBlock('blockquote');
      break;
    case 'codeBlock':
      toggleBlock('pre');
      break;
    case 'inlineCode':
      applyInlineCode();
      break;
    case 'link':
      openLinkPopover();
      return;
    case 'clear':
      exec('removeFormat');
      exec('formatBlock', '<p>');
      break;
    default:
      break;
  }
  updateToolbarState();
}

/* ---------- 导出 ---------- */

function closeExportMenu() {
  els.exportMenu.hidden = true;
  els.dockExport.setAttribute('aria-expanded', 'false');
}

function toggleExportMenu() {
  const willOpen = els.exportMenu.hidden;
  els.exportMenu.hidden = !willOpen;
  els.dockExport.setAttribute('aria-expanded', String(willOpen));
}

// 当前视图对应的标签范围：文档列表优先用选中的三级标签，其次分页签；文件夹正面用一级标签
function currentExportFilter() {
  if (state.mode === 'docs') {
    const group = currentGroup();
    if (group && group.kind === 'tag' && group.id != null) return { tagIds: [group.id], keyword: '' };
    const tab = currentTab();
    if (tab && tab.kind === 'tag' && tab.id != null) return { tagIds: [tab.id], keyword: '' };
    return null;
  }
  if (state.mode === 'front') {
    const folder = currentFolder();
    if (folder && folder.kind === 'tag' && folder.id != null) return { tagIds: [folder.id], keyword: '' };
    return null;
  }
  return null;
}

async function exportFiltered(filter) {
  const res = await window.api.exportFiltered(filter);
  if (res?.canceled) return;
  toast(`已导出 ${res.count} 条筛选结果`);
}

async function runExport(kind) {
  if (state.exportBusy) return;
  closeExportMenu();
  state.exportBusy = true;
  els.dockExport.disabled = true;
  try {
    if (kind === 'filtered') {
      const filter = currentExportFilter();
      if (!filter) {
        toast('当前视图没有标签维度，请改用「全部记录」导出', true);
        return;
      }
      await exportFiltered(filter);
    } else if (kind === 'all') {
      const res = await window.api.exportAll();
      if (res?.canceled) return;
      toast(`已导出 ${res.count} 条记录到「${basename(res.dir)}」`);
    } else if (kind === 'json') {
      const res = await window.api.exportJson();
      if (res?.canceled) return;
      toast('已导出 JSON 备份');
    } else if (kind === 'csv') {
      const res = await window.api.exportCsv();
      if (res?.canceled) return;
      toast(`已导出 CSV（${res.count} 条）`);
    }
  } catch (err) {
    toast(err?.message || '导出失败', true);
  } finally {
    state.exportBusy = false;
    els.dockExport.disabled = false;
  }
}

async function exportCurrentNote() {
  const note = currentNote();
  if (!note) {
    toast('先选中一条记录', true);
    return;
  }
  els.docsExport.disabled = true;
  try {
    const res = await window.api.exportNote(note.id);
    if (res?.canceled) return;
    toast('已导出 Markdown');
  } catch (err) {
    toast(err?.message || '导出失败', true);
  } finally {
    els.docsExport.disabled = false;
  }
}

async function exportSearchResults() {
  const filter = { tagIds: [...state.search.tagIds], keyword: state.search.keyword };
  if (!filter.tagIds.length && !filter.keyword) {
    toast('先选标签或输入关键词，再导出筛选结果', true);
    return;
  }
  try {
    await exportFiltered(filter);
  } catch (err) {
    toast(err?.message || '导出失败', true);
  }
}

/* ---------- 覆盖层与快捷键 ---------- */

function anyOverlayOpen() {
  return [...document.querySelectorAll('.overlay')].some((overlay) => !overlay.hidden);
}

function closeTopOverlay() {
  if (!els.composerOverlay.hidden) {
    closeComposer();
    return true;
  }
  if (!els.tagEditOverlay.hidden) {
    closeTagEdit();
    return true;
  }
  if (!els.tagDialogOverlay.hidden) {
    closeTagDialog();
    return true;
  }
  if (!els.settingsOverlay.hidden) {
    closeSettings();
    return true;
  }
  if (!els.searchOverlay.hidden) {
    closeSearch();
    return true;
  }
  if (!els.exportMenu.hidden) {
    closeExportMenu();
    return true;
  }
  return false;
}

function updateModeHint() {
  if (state.mode === 'docs') els.modeHint.textContent = '点左侧三级标签切换 · Esc 返回文件夹';
  else if (state.mode === 'front') els.modeHint.textContent = '点分页签查看文档列表 · Esc 返回阵列';
  else els.modeHint.textContent = '拖拽或 ← → 切换文件夹，点中间打开';
}

/* ---------- 事件绑定 ---------- */

function bindEvents() {
  // 三段导航
  els.backCarousel.addEventListener('click', backToCarousel);
  els.backFront.addEventListener('click', backToFront);
  els.frontAdd.addEventListener('click', () => openComposer(null));
  els.docsAdd.addEventListener('click', () => openComposer(null));
  els.docsEdit.addEventListener('click', () => {
    const note = currentNote();
    if (note) openComposer(note);
  });
  els.docsDelete.addEventListener('click', deleteCurrentNote);
  els.docsExport.addEventListener('click', exportCurrentNote);

  // 底部菜单
  els.dockNew.addEventListener('click', () => openComposer(null));
  els.dockSearch.addEventListener('click', () => openSearch());
  els.dockExport.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleExportMenu();
  });
  els.dockSettings.addEventListener('click', openSettings);
  els.exportMenu.addEventListener('click', (event) => {
    const item = event.target.closest('[data-export]');
    if (item) runExport(item.dataset.export);
  });

  // 文件夹阵列：拖拽 / 横向滑动 / 方向键
  els.stage.addEventListener('pointerdown', (event) => {
    if (state.mode !== 'carousel') return;
    state.dragStart = { x: event.clientX, y: event.clientY };
  });
  els.stage.addEventListener('pointerup', (event) => {
    const start = state.dragStart;
    state.dragStart = null;
    if (!start || state.mode !== 'carousel') return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) < 60) return;
    state.suppressClick = true;
    setTimeout(() => {
      state.suppressClick = false;
    }, 260);
    stepFolder(dx < 0 ? 1 : -1);
  });
  let wheelLock = 0;
  els.stage.addEventListener(
    'wheel',
    (event) => {
      if (state.mode !== 'carousel') return;
      if (Math.abs(event.deltaX) < Math.abs(event.deltaY)) return;
      if (Math.abs(event.deltaX) < 12) return;
      if (Date.now() < wheelLock) return;
      wheelLock = Date.now() + 420;
      stepFolder(event.deltaX > 0 ? 1 : -1);
    },
    { passive: true }
  );

  // 录入 / 编辑
  els.saveNote.addEventListener('click', saveNote);
  els.cancelEdit.addEventListener('click', () => closeComposer());
  els.composerClose.addEventListener('click', () => closeComposer());
  els.composerOverlay.addEventListener('click', (event) => {
    if (event.target === els.composerOverlay) closeComposer();
  });

  els.noteEditor.addEventListener('input', scheduleSuggestions);
  els.noteEditor.addEventListener('keyup', updateToolbarState);
  els.noteEditor.addEventListener('mouseup', updateToolbarState);
  els.noteEditor.addEventListener('paste', (event) => {
    event.preventDefault();
    const text = (event.clipboardData || window.clipboardData).getData('text/plain');
    if (!text) return;
    const html = text
      .replace(/\r\n?/g, '\n')
      .split('\n\n')
      .map((block) => `<p>${block.split('\n').map(escapeHtml).join('<br>')}</p>`)
      .join('');
    document.execCommand('insertHTML', false, html);
  });

  [els.noteTitle, els.noteEditor].forEach((node) => {
    node.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        saveNote();
      }
    });
  });
  els.noteTitle.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      els.noteEditor.focus();
    }
  });

  els.editorToolbar.addEventListener('mousedown', (event) => {
    if (event.target.closest('[data-cmd]')) event.preventDefault(); // 保住选区
  });
  els.editorToolbar.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-cmd]');
    if (btn) handleToolbarCommand(btn.dataset.cmd);
  });
  els.blockSelect.addEventListener('change', () => {
    exec('formatBlock', `<${els.blockSelect.value}>`);
    updateToolbarState();
  });
  els.linkApply.addEventListener('click', applyLink);
  els.linkUrl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyLink();
    } else if (event.key === 'Escape') {
      hideLinkPopover();
    }
  });
  document.addEventListener('selectionchange', () => {
    if (els.noteEditor.contains(document.getSelection()?.anchorNode || null)) updateToolbarState();
  });

  // 标签补全：录入面板「追加」，改标签面板「替换唯一一条」
  composerPicker = createTagPicker({
    input: els.tagInput,
    menu: els.tagMenu,
    getExcluded: () => state.draftTags,
    onPick: addDraftTag,
    onBackspaceEmpty: () => removeDraftTag(state.draftTags[state.draftTags.length - 1]),
  });
  composerPicker.bind();
  tagEditPicker = createTagPicker({
    input: els.tagEditInput,
    menu: els.tagEditMenu,
    getExcluded: () => [state.tagEdit.path],
    onPick: setTagEditPath,
    stopEscape: true,
  });
  tagEditPicker.bind();

  // 改标签面板
  els.tagEditClose.addEventListener('click', closeTagEdit);
  els.tagEditCancel.addEventListener('click', closeTagEdit);
  els.tagEditConfirm.addEventListener('click', commitTagEdit);
  els.tagEditOverlay.addEventListener('click', (event) => {
    if (event.target === els.tagEditOverlay) closeTagEdit();
  });

  // 搜索
  els.searchClose.addEventListener('click', closeSearch);
  els.searchClose2.addEventListener('click', closeSearch);
  els.searchOverlay.addEventListener('click', (event) => {
    if (event.target === els.searchOverlay) closeSearch();
  });
  els.searchInput.addEventListener('input', () => {
    state.search.keyword = els.searchInput.value.trim();
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(runSearch, 180);
  });
  els.searchExport.addEventListener('click', exportSearchResults);

  // 设置 / 标签管理
  els.settingsClose.addEventListener('click', closeSettings);
  els.settingsClose2.addEventListener('click', closeSettings);
  els.settingsOverlay.addEventListener('click', (event) => {
    if (event.target === els.settingsOverlay) closeSettings();
  });
  els.tagDialogClose.addEventListener('click', closeTagDialog);
  els.tagDialogCancel.addEventListener('click', closeTagDialog);
  els.tagDialogConfirm.addEventListener('click', confirmTagDialog);
  els.tagDialogOverlay.addEventListener('click', (event) => {
    if (event.target === els.tagDialogOverlay) closeTagDialog();
  });
  els.tagMergeSearch.addEventListener('input', () => renderMergeList(els.tagMergeSearch.value));
  els.tagRenameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      confirmTagDialog();
    }
  });

  // 点空白处收起浮层
  document.addEventListener('click', (event) => {
    if (!els.exportMenu.contains(event.target) && !els.dockExport.contains(event.target)) closeExportMenu();
    for (const picker of [composerPicker, tagEditPicker]) {
      if (picker && !picker.contains(event.target)) picker.hide();
    }
    if (!els.editorToolbar.contains(event.target)) hideLinkPopover();
  });

  // 键盘
  document.addEventListener('keydown', (event) => {
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openSearch();
      return;
    }
    if (event.key === 'Escape') {
      if (closeTopOverlay()) return;
      if (state.mode === 'docs') {
        backToFront();
        return;
      }
      if (state.mode === 'front') {
        backToCarousel();
        return;
      }
    }
    if (state.mode !== 'carousel' || anyOverlayOpen()) return;
    const target = event.target;
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      stepFolder(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      stepFolder(-1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      openFolder(state.folderIndex);
    }
  });
}

/* ---------- 启动 ---------- */

async function init() {
  // 让 Chromium 用 <p> 表示段落，便于稳定地转换成 Markdown
  try {
    document.execCommand('defaultParagraphSeparator', false, 'p');
    document.execCommand('styleWithCSS', false, false);
  } catch {
    /* 老版本 Chromium 忽略即可 */
  }
  document.execCommand('enableObjectResizing', false, false);

  bindEvents();

  const info = await window.api.info();
  els.storageInfo.textContent = `存储：${info.storage}`;
  els.storageInfo.title = info.dataFile;

  await refreshData();
  renderCarousel();
  updateModeHint();
}

init().catch((err) => {
  console.error(err);
  toast('初始化失败：' + (err?.message || err), true);
});
