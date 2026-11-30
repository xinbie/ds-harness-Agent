/**
 * Query taxonomy used by the routing policy. Classification is rule-based:
 * no model call, no tokens, deterministic and unit-testable.
 *
 * @module @coridis/web-search-policy/classifier
 */

/** One routing bucket. */
export type QueryClass = 'academic' | 'news' | 'tech' | 'general'

const ACADEMIC_TERMS = [
  'arxiv', 'paper', 'papers', 'doi', 'scholar', 'citation', 'pubmed', 'ieee', 'acm',
  '论文', '研究', '文献', '学术', '期刊', '知网',
]

const NEWS_TERMS = [
  'news', 'breaking', 'today', 'latest',
  '今天', '最新', '刚刚', '快讯', '实时', '今日', '股市', '汇率', '天气', '发布会',
]

const TECH_TERMS = [
  'python', 'docker', 'api', 'error', 'git', 'npm', 'typescript', 'javascript',
  'react', 'rust', 'golang', 'linux', 'sql',
  '报错', '教程', '配置', '部署', '代码',
]

/** DOI-like identifiers, e.g. `10.1145/1234567`. */
const DOI_PATTERN = /10\.\d{4,}\/\S+/

/** Classify one query. Table order is the priority order. */
export function classifyQuery(query: string): QueryClass {
  const text = query.toLowerCase()
  if (DOI_PATTERN.test(text) || ACADEMIC_TERMS.some(term => hasTerm(text, term))) {
    return 'academic'
  }
  if (NEWS_TERMS.some(term => hasTerm(text, term))) return 'news'
  if (TECH_TERMS.some(term => hasTerm(text, term))) return 'tech'
  return 'general'
}

/**
 * ASCII terms match on word boundaries so `doi` does not fire inside `doit`;
 * CJK terms match as substrings.
 */
function hasTerm(text: string, term: string): boolean {
  if (/^[a-z0-9 -]+$/.test(term)) {
    return new RegExp(`(^|[^a-z0-9])${escapeRegExp(term)}($|[^a-z0-9])`).test(text)
  }
  return text.includes(term)
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}