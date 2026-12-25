'use strict';

const fs = require('node:fs');
const path = require('node:path');

// 存储层：本地单文件 JSON 数据库 + 原子写（原因见 PRD：better-sqlite3 在本机无法原生编译）。
// v2：记录正文以 Markdown 存储（notes[].format = 'markdown'）。
// v3：标签支持层级（tags[].parentId，最多三级），旧扁平标签迁移为一级标签。

const FILE_NAME = 'quicktags.json';
const BACKUP_NAME = 'quicktags.bak.json';
const VERSION = 3;
const MAX_TAGS_PER_NOTE = 12;
const MAX_TAG_DEPTH = 3;
const MAX_SEGMENT_LENGTH = 24;

function emptyDatabase() {
  return {
    version: VERSION,
    createdAt: new Date().toISOString(),
    notes: [],
    tags: [],
  };
}

function normalizeSegment(raw) {
  return String(raw || '')
    .replace(/^#+/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_SEGMENT_LENGTH);
}

// "工作/项目/排期" → ['工作','项目','排期']，并校验层级上限
function parseTagPath(raw) {
  const cleaned = String(raw || '').replace(/^#+/, '').trim();
  if (!cleaned) return [];
  const segments = cleaned.split('/').map((segment) => normalizeSegment(segment));
  if (segments.some((segment) => !segment)) throw new Error('标签路径不能有空层级');
  if (segments.length > MAX_TAG_DEPTH) throw new Error(`最多支持${MAX_TAG_DEPTH}级标签`);
  return segments;
}

function normalizeTitle(raw) {
  return String(raw || '').trim().slice(0, 120);
}

function normalizeContent(raw) {
  return String(raw || '').trim().slice(0, 20000);
}

// 旧版纯文本 → Markdown：每一行升级为一个独立段落，保留原有内容
function plainTextToMarkdown(text) {
  const normalized = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';
  return normalized
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n\n');
}

function createStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, FILE_NAME);
  const backupFile = path.join(dir, BACKUP_NAME);

  let db = loadDatabase(file);

  function readDatabase(filePath) {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      version: Number(parsed.version) || 1,
      createdAt: parsed.createdAt || new Date().toISOString(),
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
    };
  }

  function loadDatabase(filePath) {
    let loaded;
    if (!fs.existsSync(filePath)) return emptyDatabase();
    try {
      loaded = readDatabase(filePath);
    } catch (err) {
      // 主文件损坏时尝试读取上一次的备份，避免直接丢数据
      if (fs.existsSync(backupFile)) {
        try {
          loaded = readDatabase(backupFile);
          console.warn('主数据文件损坏，已从备份恢复：', err.message);
        } catch {
          loaded = null;
        }
      }
      if (!loaded) {
        console.error('数据文件无法解析，已创建空库：', err.message);
        return emptyDatabase();
      }
    }
    return loaded;
  }

  function persist() {
    const tmpFile = `${file}.${process.pid}.tmp`;
    const payload = JSON.stringify(db, null, 2);
    fs.writeFileSync(tmpFile, payload, 'utf8');
    if (fs.existsSync(file)) {
      // 保留上一份可用数据，便于误操作或损坏后恢复
      try {
        fs.copyFileSync(file, backupFile);
      } catch (err) {
        console.warn('写入备份文件失败：', err.message);
      }
    }
    fs.renameSync(tmpFile, file); // 同一文件系统内的原子替换
  }

  function migrate() {
    let changed = false;
    if (db.version < 2) {
      for (const note of db.notes) {
        if (note.format !== 'markdown') {
          note.content = plainTextToMarkdown(note.content);
          note.format = 'markdown';
          changed = true;
        }
      }
      changed = true;
    }
    if (db.version < 3) {
      // 旧扁平标签 → 一级标签；重复执行无副作用
      for (const tag of db.tags) {
        if (tag.parentId === undefined) {
          tag.parentId = null;
          changed = true;
        }
      }
      changed = true;
    }
    db.version = VERSION;
    if (changed) persist();
  }

  function nextId(list) {
    return list.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
  }

  function tagById() {
    return new Map(db.tags.map((tag) => [tag.id, tag]));
  }

  function tagPath(tag, map = tagById()) {
    const parts = [];
    let current = tag;
    let guard = 0;
    while (current && guard < 10) {
      parts.unshift(current.name);
      current = current.parentId ? map.get(current.parentId) : null;
      guard += 1;
    }
    return parts.join('/');
  }

  function tagDepth(tag) {
    let depth = 1;
    let current = tag;
    let guard = 0;
    while (current?.parentId && guard < 10) {
      const parent = db.tags.find((item) => item.id === current.parentId);
      if (!parent) break;
      depth += 1;
      current = parent;
      guard += 1;
    }
    return depth;
  }

  function childrenOf(parentId) {
    return db.tags.filter((tag) => (tag.parentId ?? null) === (parentId ?? null));
  }

  function findChild(parentId, name) {
    const lower = normalizeSegment(name).toLowerCase();
    return childrenOf(parentId).find((tag) => tag.name.toLowerCase() === lower) || null;
  }

  function findTagByPath(segments) {
    let parentId = null;
    let found = null;
    for (const segment of segments) {
      found = findChild(parentId, segment);
      if (!found) return null;
      parentId = found.id;
    }
    return found;
  }

  function ensureTagPath(segments) {
    let parentId = null;
    let tag = null;
    for (const segment of segments) {
      tag = findChild(parentId, segment);
      if (!tag) {
        tag = {
          id: nextId(db.tags),
          name: normalizeSegment(segment),
          parentId,
          createdAt: new Date().toISOString(),
        };
        db.tags.push(tag);
      }
      parentId = tag.id;
    }
    return tag;
  }

  function ensureTags(names) {
    // 先整体校验，避免部分标签被创建后才报错
    const paths = [];
    const seen = new Set();
    for (const raw of names || []) {
      const segments = parseTagPath(raw);
      if (!segments.length) continue;
      const key = segments.join('/').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      paths.push(segments);
      if (paths.length >= MAX_TAGS_PER_NOTE) break;
    }
    return paths.map((segments) => ensureTagPath(segments).id);
  }

  function toNoteDTO(note) {
    const map = tagById();
    const tags = (note.tagIds || []).map((id) => (map.get(id) ? tagPath(map.get(id), map) : null));
    return {
      id: note.id,
      title: note.title || '',
      content: note.content,
      format: note.format || 'markdown',
      tags: tags.filter(Boolean),
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    };
  }

  function collectSubtreeIds(rootId) {
    const ids = new Set([rootId]);
    const queue = [rootId];
    while (queue.length) {
      const current = queue.shift();
      for (const child of childrenOf(current)) {
        if (!ids.has(child.id)) {
          ids.add(child.id);
          queue.push(child.id);
        }
      }
    }
    return ids;
  }

  function listNotes({ tagIds = [], keyword = '' } = {}) {
    const wanted = (Array.isArray(tagIds) ? tagIds : []).map(Number).filter(Number.isFinite);
    const needle = String(keyword || '').trim().toLowerCase();
    // 勾选父标签时连同所有下级一起命中
    const subtrees = wanted.map((id) => collectSubtreeIds(id));

    let notes = db.notes.filter((note) => {
      if (subtrees.length) {
        const own = new Set(note.tagIds || []);
        const hit = subtrees.every((set) => [...set].some((id) => own.has(id)));
        if (!hit) return false;
      }
      if (needle) {
        const haystack = `${note.title || ''}\n${note.content}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });

    notes = notes.sort(
      (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id - a.id
    );
    return notes.map(toNoteDTO);
  }

  function createNote({ title = '', content = '', tags = [] } = {}) {
    const cleanContent = normalizeContent(content);
    if (!cleanContent) throw new Error('正文不能为空');
    const now = new Date().toISOString();
    const note = {
      id: nextId(db.notes),
      title: normalizeTitle(title),
      content: cleanContent,
      format: 'markdown',
      tagIds: ensureTags(tags),
      createdAt: now,
      updatedAt: now,
    };
    db.notes.push(note);
    persist();
    return toNoteDTO(note);
  }

  function updateNote(id, { title = '', content = '', tags = [] } = {}) {
    const note = db.notes.find((item) => item.id === Number(id));
    if (!note) throw new Error('记录不存在');
    const cleanContent = normalizeContent(content);
    if (!cleanContent) throw new Error('正文不能为空');
    note.title = normalizeTitle(title);
    note.content = cleanContent;
    note.format = 'markdown';
    note.tagIds = ensureTags(tags);
    note.updatedAt = new Date().toISOString();
    persist();
    return toNoteDTO(note);
  }

  function deleteNote(id) {
    const index = db.notes.findIndex((item) => item.id === Number(id));
    if (index === -1) throw new Error('记录不存在');
    db.notes.splice(index, 1);
    persist();
    return true;
  }

  function listTags() {
    const map = tagById();
    const ownCount = new Map();
    for (const note of db.notes) {
      for (const tagId of new Set(note.tagIds || [])) {
        ownCount.set(tagId, (ownCount.get(tagId) || 0) + 1);
      }
    }

    const result = [];
    const visit = (parentId, depth) => {
      const siblings = childrenOf(parentId).sort((a, b) =>
        a.name.localeCompare(b.name, 'zh-Hans')
      );
      for (const tag of siblings) {
        const subtree = collectSubtreeIds(tag.id);
        let total = 0;
        for (const note of db.notes) {
          if ((note.tagIds || []).some((id) => subtree.has(id))) total += 1;
        }
        result.push({
          id: tag.id,
          name: tag.name,
          parentId: tag.parentId ?? null,
          path: tagPath(tag, map),
          depth,
          count: ownCount.get(tag.id) || 0,
          totalCount: total,
        });
        visit(tag.id, depth + 1);
      }
    };
    visit(null, 1);

    // 兜底：parentId 指向已不存在标签的孤立节点也要展示出来
    const shown = new Set(result.map((tag) => tag.id));
    for (const tag of db.tags) {
      if (shown.has(tag.id)) continue;
      result.push({
        id: tag.id,
        name: tag.name,
        parentId: null,
        path: tagPath(tag, map),
        depth: 1,
        count: ownCount.get(tag.id) || 0,
        totalCount: ownCount.get(tag.id) || 0,
      });
    }
    return result;
  }

  function replaceTagInNotes(sourceId, targetId) {
    let affected = 0;
    const now = new Date().toISOString();
    for (const note of db.notes) {
      const ids = note.tagIds || [];
      if (!ids.includes(sourceId)) continue;
      const next = [];
      for (const id of ids) {
        const mapped = id === sourceId ? targetId : id;
        if (!next.includes(mapped)) next.push(mapped);
      }
      note.tagIds = next.slice(0, MAX_TAGS_PER_NOTE);
      note.updatedAt = now;
      affected += 1;
    }
    return affected;
  }

  function isDescendant(candidateId, ancestorId) {
    let current = db.tags.find((tag) => tag.id === candidateId);
    let guard = 0;
    while (current?.parentId && guard < 10) {
      if (current.parentId === ancestorId) return true;
      current = db.tags.find((tag) => tag.id === current.parentId);
      guard += 1;
    }
    return false;
  }

  function maxSubtreeDepth(tagId) {
    let max = 1;
    for (const child of childrenOf(tagId)) {
      max = Math.max(max, 1 + maxSubtreeDepth(child.id));
    }
    return max;
  }

  // 把 source 整棵子树并入 target：同名子标签递归合并，其余子标签改挂到 target 下
  function mergeSubtree(source, target, stats) {
    for (const child of childrenOf(source.id)) {
      const conflict = findChild(target.id, child.name);
      if (conflict) {
        mergeSubtree(child, conflict, stats);
      } else {
        child.parentId = target.id;
      }
    }
    stats.affected += replaceTagInNotes(source.id, target.id);
    db.tags = db.tags.filter((tag) => tag.id !== source.id);
  }

  function mergeTag(sourceId, targetId) {
    const source = db.tags.find((tag) => tag.id === Number(sourceId));
    const target = db.tags.find((tag) => tag.id === Number(targetId));
    if (!source) throw new Error('要合并的标签不存在');
    if (!target) throw new Error('目标标签不存在');
    if (source.id === target.id) throw new Error('不能合并到自己');
    if (isDescendant(target.id, source.id)) throw new Error('不能合并到自己的下级标签');

    const targetDepth = tagDepth(target);
    if (targetDepth + maxSubtreeDepth(source.id) - 1 > MAX_TAG_DEPTH) {
      throw new Error(`合并后层级将超过${MAX_TAG_DEPTH}级`);
    }

    const sourcePath = tagPath(source);
    const stats = { affected: 0 };
    mergeSubtree(source, target, stats);
    persist();
    return {
      removedId: source.id,
      removedName: sourcePath,
      targetId: target.id,
      targetName: tagPath(target),
      affected: stats.affected,
    };
  }

  // 重命名；同级出现同名标签时按合并处理
  function renameTag(id, rawName) {
    const tag = db.tags.find((item) => item.id === Number(id));
    if (!tag) throw new Error('标签不存在');
    if (String(rawName || '').includes('/')) throw new Error('标签名不能包含 /');
    const name = normalizeSegment(rawName);
    if (!name) throw new Error('标签名不能为空');
    if (name.toLowerCase() === tag.name.toLowerCase()) {
      return { merged: false, unchanged: true, tag: { id: tag.id, name: tag.name, path: tagPath(tag) } };
    }
    const conflict = findChild(tag.parentId ?? null, name);
    if (conflict && conflict.id !== tag.id) {
      const result = mergeTag(tag.id, conflict.id);
      return { merged: true, ...result };
    }
    const oldPath = tagPath(tag);
    tag.name = name;
    persist();
    return {
      merged: false,
      unchanged: false,
      oldPath,
      tag: { id: tag.id, name: tag.name, path: tagPath(tag) },
    };
  }

  // 删除计划：一次遍历算出整棵子树、受影响记录与“删完会变成未归档”的记录
  function deletionPlan(tagId) {
    const tag = db.tags.find((item) => item.id === Number(tagId));
    if (!tag) throw new Error('标签不存在');
    const ids = collectSubtreeIds(tag.id);
    let affected = 0;
    let untagged = 0;
    for (const note of db.notes) {
      const own = note.tagIds || [];
      if (!own.some((id) => ids.has(id))) continue;
      affected += 1;
      if (own.every((id) => ids.has(id))) untagged += 1;
    }
    return { tag, ids, affected, untagged, path: tagPath(tag) };
  }

  // 只读预览：供删除确认框现算影响范围
  function describeTagDeletion(tagId) {
    const plan = deletionPlan(tagId);
    return {
      id: plan.tag.id,
      path: plan.path,
      tagCount: plan.ids.size,
      descendantCount: plan.ids.size - 1,
      affected: plan.affected,
      untagged: plan.untagged,
    };
  }

  // 删除整棵子树；记录本身保留，只摘掉落在子树内的 tagIds
  function deleteTag(tagId) {
    const plan = deletionPlan(tagId);
    // 落盘失败时回滚内存改动，避免“界面已删、重启又回来”
    const previousTags = db.tags;
    const previousTagIds = new Map(db.notes.map((note) => [note.id, note.tagIds]));
    for (const note of db.notes) {
      const own = note.tagIds || [];
      const next = own.filter((id) => !plan.ids.has(id));
      if (next.length !== own.length) note.tagIds = next;
    }
    db.tags = db.tags.filter((item) => !plan.ids.has(item.id));
    try {
      persist();
    } catch (err) {
      db.tags = previousTags;
      for (const note of db.notes) note.tagIds = previousTagIds.get(note.id);
      throw err;
    }
    return {
      removedPath: plan.path,
      removedTagCount: plan.ids.size,
      descendantCount: plan.ids.size - 1,
      affected: plan.affected,
      untagged: plan.untagged,
    };
  }

  function createChildTag(parentId, rawName) {
    const parent = parentId == null ? null : db.tags.find((tag) => tag.id === Number(parentId));
    if (parentId != null && !parent) throw new Error('父标签不存在');
    if (String(rawName || '').includes('/')) throw new Error('子标签名不能包含 /');
    const name = normalizeSegment(rawName);
    if (!name) throw new Error('标签名不能为空');
    if (parent && tagDepth(parent) >= MAX_TAG_DEPTH) {
      throw new Error(`最多支持${MAX_TAG_DEPTH}级标签`);
    }
    if (findChild(parent ? parent.id : null, name)) throw new Error('同级已存在同名标签');
    const tag = {
      id: nextId(db.tags),
      name,
      parentId: parent ? parent.id : null,
      createdAt: new Date().toISOString(),
    };
    db.tags.push(tag);
    persist();
    return {
      id: tag.id,
      name: tag.name,
      parentId: tag.parentId,
      path: tagPath(tag),
      depth: tagDepth(tag),
      count: 0,
      totalCount: 0,
    };
  }

  function getNote(id) {
    const note = db.notes.find((item) => item.id === Number(id));
    return note ? toNoteDTO(note) : null;
  }

  // 供导出使用：完整数据库快照（含标签 id 引用），不含派生字段
  function exportSnapshot() {
    return JSON.parse(JSON.stringify(db));
  }

  migrate();

  return {
    kind: '本地 JSON（原子写）',
    file,
    listNotes,
    getNote,
    createNote,
    updateNote,
    deleteNote,
    listTags,
    renameTag,
    mergeTag,
    describeTagDeletion,
    deleteTag,
    createChildTag,
    exportSnapshot,
  };
}

module.exports = { createStore, plainTextToMarkdown, parseTagPath };
