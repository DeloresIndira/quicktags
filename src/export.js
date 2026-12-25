'use strict';

// 导出相关的纯函数：不接触文件系统，便于单测与复用。

const INVALID_FILE_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

function pad(n) {
  return String(n).padStart(2, '0');
}

function formatDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

function formatStamp(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function formatDay(value) {
  const date = value instanceof Date ? value : new Date(value);
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

// 文件名安全化：去掉非法字符，压缩空白，限制长度
function sanitizeFileName(raw, fallback = '记录', maxLength = 48) {
  const cleaned = String(raw || '')
    .replace(INVALID_FILE_CHARS, ' ')
    .replace(/[#>*_`[\]()~!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, maxLength)
    .trim();
  return cleaned || fallback;
}

// 从 Markdown 正文里取一段用于文件名
function excerptForName(content, length = 20) {
  const plain = String(content || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~\-[\]()!|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.slice(0, length);
}

function noteFileName(note) {
  const base = note.title
    ? sanitizeFileName(note.title)
    : sanitizeFileName(excerptForName(note.content), '无标题');
  return `${formatDay(note.createdAt)}-${base}-${note.id}.md`;
}

function yamlString(value) {
  return JSON.stringify(String(value ?? ''));
}

function frontMatter(note) {
  const lines = ['---'];
  lines.push(`title: ${yamlString(note.title || '')}`);
  lines.push(`tags: [${(note.tags || []).map((tag) => yamlString(tag)).join(', ')}]`);
  lines.push(`created: ${yamlString(formatDateTime(note.createdAt))}`);
  lines.push(`updated: ${yamlString(formatDateTime(note.updatedAt))}`);
  lines.push('---', '');
  return lines.join('\n');
}

// 单条记录 → Markdown 文档（YAML 头 + 标题 + 正文）
function noteToMarkdown(note) {
  const parts = [frontMatter(note)];
  if (note.title) parts.push(`# ${note.title}`, '');
  parts.push(String(note.content || '').trim(), '');
  return parts.join('\n');
}

// 当前筛选结果 → 合并成一份 Markdown 文档
function filteredToMarkdown(notes, meta = {}) {
  const tagNames = meta.tagNames || [];
  const keyword = String(meta.keyword || '').trim();
  const lines = ['# 筛选导出', ''];
  lines.push(`- 标签：${tagNames.length ? tagNames.map((t) => `#${t}`).join(' ') : '未筛选'}`);
  lines.push(`- 关键词：${keyword ? `「${keyword}」` : '未填写'}`);
  lines.push(`- 记录数：${notes.length}`);
  lines.push(`- 导出时间：${formatDateTime(new Date())}`, '', '---', '');

  notes.forEach((note, index) => {
    lines.push(`## ${index + 1}. ${note.title || '无标题记录'}`, '');
    const metaLine = [formatDateTime(note.createdAt)];
    if ((note.tags || []).length) metaLine.push(note.tags.map((t) => `#${t}`).join(' '));
    lines.push(`> ${metaLine.join(' · ')}`, '');
    lines.push(String(note.content || '').trim(), '', '---', '');
  });

  return lines.join('\n');
}

function csvCell(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

// CSV：UTF-8 BOM + CRLF，方便 Excel 直接打开
function notesToCsv(notes) {
  const header = ['标题', '正文（Markdown）', '标签', '创建时间', '更新时间', 'ID'];
  const rows = notes.map((note) => [
    note.title || '',
    note.content || '',
    (note.tags || []).join(';'),
    formatDateTime(note.createdAt),
    formatDateTime(note.updatedAt),
    note.id,
  ]);
  const body = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  return `\ufeff${body}\r\n`;
}

// JSON 全量备份：保留 id 引用，可直接用于未来恢复
function backupJson(snapshot) {
  const payload = {
    app: 'quicktags',
    version: snapshot.version,
    exportedAt: new Date().toISOString(),
    notes: snapshot.notes,
    tags: snapshot.tags,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

// 批量导出时的目录：跟随标签层级（最多三级），没有标签则归入「未分类」
function folderSegments(note) {
  const primary = (note.tags || [])[0];
  if (!primary) return ['未分类'];
  const segments = primary
    .split('/')
    .map((segment) => sanitizeFileName(segment, '未命名', 40))
    .filter(Boolean)
    .slice(0, 3);
  return segments.length ? segments : ['未分类'];
}

module.exports = {
  noteToMarkdown,
  filteredToMarkdown,
  notesToCsv,
  backupJson,
  noteFileName,
  folderSegments,
  sanitizeFileName,
  formatStamp,
};
