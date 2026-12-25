'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res || !res.ok) throw new Error(res?.error || '操作失败');
  return res.data;
}

contextBridge.exposeInMainWorld('api', {
  listNotes: (filter) => invoke('notes:list', filter),
  createNote: (input) => invoke('notes:create', input),
  updateNote: (id, input) => invoke('notes:update', id, input),
  deleteNote: (id) => invoke('notes:delete', id),
  listTags: () => invoke('tags:list'),
  suggestTags: (text) => invoke('tags:suggest', text),
  renameTag: (id, name) => invoke('tags:rename', id, name),
  mergeTag: (sourceId, targetId) => invoke('tags:merge', sourceId, targetId),
  createChildTag: (parentId, name) => invoke('tags:createChild', parentId, name),
  previewTagDelete: (id) => invoke('tags:deletePreview', id),
  deleteTag: (id) => invoke('tags:delete', id),
  info: () => invoke('app:info'),
  exportNote: (id) => invoke('export:note', id),
  exportFiltered: (filter) => invoke('export:filteredMarkdown', filter),
  exportAll: () => invoke('export:allMarkdown'),
  exportJson: () => invoke('export:json'),
  exportCsv: () => invoke('export:csv'),
});
