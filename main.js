'use strict';

const { app, BrowserWindow, Menu, ipcMain, shell, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createStore } = require('./src/store');
const { suggestTags } = require('./src/tagging');
const exporter = require('./src/export');

// 默认数据目录固定在项目内；自动化验收用 QUICKTAGS_DATA_DIR 指到临时目录，避免写入正式数据。
const DATA_DIR = process.env.QUICKTAGS_DATA_DIR
  ? path.resolve(process.env.QUICKTAGS_DATA_DIR)
  : path.join(__dirname, 'data');
const APP_TITLE = '个人档案库';

// 自动化验收钩子：设置该环境变量后导出不再弹系统对话框，直接写入指定目录。
// 仅用于 test/smoke.js，正常启动时不会生效。
const TEST_EXPORT_DIR = process.env.QUICKTAGS_TEST_EXPORT_DIR || '';

// Chromium 的缓存/会话默认写到系统目录；这里固定到项目内，保证整个应用自包含、可整体拷走。
// 测试同样可用 QUICKTAGS_USER_DATA 指到临时目录。
app.setPath(
  'userData',
  process.env.QUICKTAGS_USER_DATA
    ? path.resolve(process.env.QUICKTAGS_USER_DATA)
    : path.join(__dirname, '.userdata')
);

let store = null;
let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: APP_TITLE,
    backgroundColor: '#f5f7fa',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 18 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // 外链一律交给系统浏览器，应用内不加载外部页面
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function buildMenu() {
  const template = [
    {
      label: APP_TITLE,
      submenu: [
        { role: 'about', label: `关于 ${APP_TITLE}` },
        { type: 'separator' },
        { role: 'hide', label: `隐藏 ${APP_TITLE}` },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: `退出 ${APP_TITLE}` },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '拷贝' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新载入' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { role: 'front', label: '前置全部窗口' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      console.error(`[ipc] ${channel} 失败：`, err);
      return { ok: false, error: err?.message || String(err) };
    }
  });
}

/* ---------- 导出：系统原生对话框 ---------- */

async function askSavePath(defaultName) {
  if (TEST_EXPORT_DIR) {
    fs.mkdirSync(TEST_EXPORT_DIR, { recursive: true });
    return path.join(TEST_EXPORT_DIR, defaultName);
  }
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '导出',
    defaultPath: path.join(app.getPath('documents'), defaultName),
    buttonLabel: '导出',
  });
  if (result.canceled || !result.filePath) return null;
  return result.filePath;
}

async function askDirectory() {
  if (TEST_EXPORT_DIR) {
    fs.mkdirSync(TEST_EXPORT_DIR, { recursive: true });
    return TEST_EXPORT_DIR;
  }
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择导出目录',
    buttonLabel: '导出到此目录',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths?.length) return null;
  return result.filePaths[0];
}

function writeUnique(dir, fileName, content, used) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  let candidate = fileName;
  let index = 2;
  while (used.has(candidate) || fs.existsSync(path.join(dir, candidate))) {
    candidate = `${base}-${index}${ext}`;
    index += 1;
  }
  used.add(candidate);
  fs.writeFileSync(path.join(dir, candidate), content, 'utf8');
  return candidate;
}

function registerIpc() {
  handle('notes:list', (filter) => store.listNotes(filter || {}));
  handle('notes:create', (input) => store.createNote(input || {}));
  handle('notes:update', (id, input) => store.updateNote(id, input || {}));
  handle('notes:delete', (id) => store.deleteNote(id));
  handle('tags:list', () => store.listTags());

  handle('tags:suggest', (text) => {
    // 结合本地已有标签的使用条数做词频加成；标签以完整路径参与候选
    const tags = store.listTags().map((tag) => ({
      name: tag.path,
      count: tag.totalCount,
      match: tag.name,
    }));
    return suggestTags(text, tags);
  });

  handle('tags:rename', (id, name) => store.renameTag(id, name));
  handle('tags:merge', (sourceId, targetId) => store.mergeTag(sourceId, targetId));
  handle('tags:createChild', (parentId, name) => store.createChildTag(parentId, name));
  handle('tags:deletePreview', (id) => store.describeTagDeletion(id));
  handle('tags:delete', (id) => store.deleteTag(id));

  handle('app:info', () => ({
    storage: store.kind,
    dataFile: store.file,
    dataDir: DATA_DIR,
  }));

  /* ---------- 导出 ---------- */

  handle('export:note', async (noteId) => {
    const note = store.getNote(noteId);
    if (!note) throw new Error('记录不存在');
    const target = await askSavePath(exporter.noteFileName(note));
    if (!target) return { canceled: true };
    fs.writeFileSync(target, exporter.noteToMarkdown(note), 'utf8');
    return { canceled: false, filePath: target };
  });

  handle('export:filteredMarkdown', async (filter) => {
    const notes = store.listNotes(filter || {});
    const tagIds = (filter?.tagIds || []).map(Number);
    const tagNames = store
      .listTags()
      .filter((tag) => tagIds.includes(tag.id))
      .map((tag) => tag.path);
    const fileName = `筛选导出-${exporter.formatStamp()}.md`;
    const target = await askSavePath(fileName);
    if (!target) return { canceled: true };
    fs.writeFileSync(target, exporter.filteredToMarkdown(notes, { tagNames, keyword: filter?.keyword || '' }), 'utf8');
    return { canceled: false, filePath: target, count: notes.length };
  });

  handle('export:allMarkdown', async () => {
    const dir = await askDirectory();
    if (!dir) return { canceled: true };
    const notes = store.listNotes({});
    const usedByFolder = new Map();
    let count = 0;
    for (const note of notes) {
      const segments = exporter.folderSegments(note);
      const folderKey = segments.join('/');
      const folder = path.join(dir, ...segments);
      fs.mkdirSync(folder, { recursive: true });
      if (!usedByFolder.has(folderKey)) usedByFolder.set(folderKey, new Set());
      writeUnique(
        folder,
        exporter.noteFileName(note),
        exporter.noteToMarkdown(note),
        usedByFolder.get(folderKey)
      );
      count += 1;
    }
    return { canceled: false, dir, count, folders: [...usedByFolder.keys()].sort() };
  });

  handle('export:json', async () => {
    const target = await askSavePath(`quicktags-backup-${exporter.formatStamp()}.json`);
    if (!target) return { canceled: true };
    fs.writeFileSync(target, exporter.backupJson(store.exportSnapshot()), 'utf8');
    return { canceled: false, filePath: target };
  });

  handle('export:csv', async () => {
    const notes = store.listNotes({});
    const target = await askSavePath(`quicktags-export-${exporter.formatStamp()}.csv`);
    if (!target) return { canceled: true };
    fs.writeFileSync(target, exporter.notesToCsv(notes), 'utf8');
    return { canceled: false, filePath: target, count: notes.length };
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    app.setName(APP_TITLE);
    store = createStore(DATA_DIR);
    registerIpc();
    buildMenu();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
