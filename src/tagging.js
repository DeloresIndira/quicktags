'use strict';

// 纯本地的中文/英文关键词抽取，不联网、不调用任何模型。
// 使用 Chromium/V8 内置的 Intl.Segmenter 做分词，再结合本地已有标签的使用频率打分。

const STOPWORDS = new Set([
  '的', '了', '和', '是', '在', '我', '有', '就', '不', '人', '都', '也', '与', '及', '或',
  '一个', '一下', '一些', '一直', '一样', '一起', '我们', '你们', '他们', '她们', '它们',
  '你', '他', '她', '它', '这', '那', '这个', '那个', '这些', '那些', '这样', '那样', '这里', '那里',
  '以及', '或者', '但是', '因为', '所以', '如果', '然后', '已经', '可以', '需要', '没有',
  '什么', '怎么', '如何', '为什么', '时候', '现在', '今天', '明天', '昨天', '最近',
  '本周', '上周', '下周', '本月', '上月', '下月', '今年', '去年', '明年', '目前',
  '上午', '下午', '晚上', '早上', '同时', '继续', '开始', '结束', '以及', '相关',
  '还是', '就是', '觉得', '比较', '非常', '很多', '里面', '出来', '起来', '上去', '下去',
  '对于', '关于', '由于', '因此', '而且', '并且', '只是', '不过', '其实', '应该',
  '进行', '通过', '之类', '等等', '之后', '之前', '其中', '各种', '大家', '东西', '事情',
  '自己', '别人', '这样', '那样', '一点', '有点', '一点', '可能', '一定', '每次', '有点',
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'of', 'to', 'in', 'on', 'for',
  'is', 'are', 'was', 'were', 'be', 'been', 'with', 'as', 'at', 'by', 'from', 'it',
  'this', 'that', 'these', 'those', 'i', 'you', 'he', 'she', 'we', 'they', 'my', 'your',
  'not', 'no', 'yes', 'do', 'does', 'did', 'so', 'can', 'will', 'just', 'about',
]);

const segmenter = new Intl.Segmenter('zh-Hans', { granularity: 'word' });

const MIN_CANDIDATES = 3;
const MAX_CANDIDATES = 5;
const MAX_SCAN_CHARS = 4000; // 超长正文只取前 4000 字，保证输入时建议依然即时

function normalize(name) {
  return String(name || '').trim().replace(/\s+/g, ' ');
}

function isCjk(str) {
  return /[\u3400-\u9fff]/.test(str);
}

function usefulToken(token) {
  const t = token.trim();
  if (!t) return false;
  if (/^[\d\s]+$/.test(t)) return false;
  if (!/[a-z\u3400-\u9fff]/i.test(t)) return false;
  const lower = t.toLowerCase();
  if (STOPWORDS.has(lower)) return false;
  if (isCjk(t)) return t.length >= 2;
  return t.length >= 3;
}

function tokenize(text) {
  const counts = new Map();
  for (const seg of segmenter.segment(text)) {
    if (!seg.isWordLike) continue;
    const token = seg.segment.trim().toLowerCase();
    if (!usefulToken(token)) continue;
    counts.set(token, (counts.get(token) || 0) + 1);
  }
  return counts;
}

// existingTags: [{ name, count, match? }]
// name 为标签完整路径（如「工作/项目/排期」），count 为该标签（含下级）被使用的条数，
// match 用于在正文中匹配的文本（默认取路径最后一段）。
function suggestTags(text, existingTags = []) {
  const source = String(text || '').slice(0, MAX_SCAN_CHARS);
  if (!source.trim()) return [];

  const tagStats = new Map();
  const leafIndex = new Map();
  for (const tag of existingTags) {
    const name = normalize(tag.name);
    if (!name) continue;
    const leaf = normalize(tag.match || name.split('/').pop());
    const stat = { name, count: Number(tag.count) || 0, leaf };
    tagStats.set(name.toLowerCase(), stat);
    const key = leaf.toLowerCase();
    if (!leafIndex.has(key)) leafIndex.set(key, []);
    leafIndex.get(key).push(stat);
  }

  const scores = new Map();

  const bump = (name, score) => {
    const key = name.toLowerCase();
    const prev = scores.get(key);
    if (!prev || score > prev.score) {
      scores.set(key, { name, score });
    }
  };

  // 1) 分词词频打分：词频 × 长度权重（更长的词组通常信息量更大）
  for (const [token, tf] of tokenize(source)) {
    const lengthWeight = Math.min(1.6, 1 + 0.15 * Math.max(0, token.length - 2));
    const leafMatches = leafIndex.get(token) || [];
    // 词与某个已有标签的末级完全同名时，直接推荐该标签的完整路径
    if (leafMatches.length === 1) {
      bump(leafMatches[0].name, tf * lengthWeight);
    } else {
      bump(token, tf * lengthWeight);
    }
  }

  // 2) 已有标签整体命中正文时（即使被分词拆开）直接作为强候选，鼓励标签复用
  const lowerSource = source.toLowerCase();
  for (const { name, leaf } of tagStats.values()) {
    const needle = leaf.length >= 2 ? leaf : name;
    if (!lowerSource.includes(needle.toLowerCase())) continue;
    const base = Math.max(scores.get(name.toLowerCase())?.score || 0, 1.5);
    bump(name, base * 1.5);
  }

  // 3) 本地标签词频加成：用得越多的标签越容易被再次推荐，保持标签体系收敛
  const ranked = [];
  for (const [key, item] of scores) {
    const stat = tagStats.get(key);
    const reuse = stat ? 1 + 0.7 * Math.log1p(stat.count) : 1;
    ranked.push({
      name: stat ? stat.name : item.name,
      score: item.score * reuse,
      isExisting: Boolean(stat),
    });
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.isExisting !== a.isExisting) return b.isExisting ? 1 : -1;
    return b.name.length - a.name.length || a.name.localeCompare(b.name, 'zh-Hans');
  });

  const seen = new Set();
  const picked = [];
  for (const item of ranked) {
    const key = item.name.toLowerCase();
    if (seen.has(key)) continue;
    // 已被更高分的候选完全包含时跳过，避免「深度工作」旁边再出现「深度」「工作」
    // 含 / 的层级路径不参与该规则，避免父标签被下级路径挤掉
    if (picked.some((name) => !name.includes('/') && name.toLowerCase().includes(key))) continue;
    seen.add(key);
    picked.push(item.name);
    if (picked.length >= MAX_CANDIDATES) break;
  }

  return picked.slice(0, Math.max(MIN_CANDIDATES, Math.min(MAX_CANDIDATES, picked.length)));
}

module.exports = { suggestTags, tokenize, STOPWORDS, MAX_CANDIDATES };
