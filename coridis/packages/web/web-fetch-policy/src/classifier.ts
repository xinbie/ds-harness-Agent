/**
 * URL taxonomy for the fetch routing policy. Search routes by query class;
 * fetch routes by target-URL class (what the page is), using the same bucket
 * names so the two policies stay symmetric.
 *
 * @module @coridis/web-fetch-policy/classifier
 */

/** One routing bucket. */
export type UrlClass = 'academic' | 'news' | 'tech' | 'general'

const ACADEMIC_HOSTS = [
  'arxiv.org', 'doi.org', 'pubmed.ncbi.nlm.nih.gov', 'ncbi.nlm.nih.gov',
  'ieee.org', 'acm.org', 'scholar.google.com', 'springer.com', 'sciencedirect.com',
]

const NEWS_HOSTS = [
  'reuters.com', 'apnews.com', 'bbc.com', 'bbc.co.uk', 'cnn.com', 'nytimes.com',
  'theguardian.com', 'xinhuanet.com', 'sina.com.cn', '36kr.com', 'techcrunch.com',
]

const TECH_HOSTS = [
  'github.com', 'gitlab.com', 'stackoverflow.com', 'npmjs.com', 'pypi.org',
  'nodejs.org', 'developer.mozilla.org', 'docs.python.org', 'kubernetes.io',
]

/** Classify one URL. Table order is the priority order. */
export function classifyUrl(raw: string): UrlClass {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return 'general'
  }
  const host = url.hostname.toLowerCase()
  const path = url.pathname.toLowerCase()

  if (
    ACADEMIC_HOSTS.some(candidate => host === candidate || host.endsWith(`.${candidate}`))
    || host.endsWith('.edu')
    || /\/(paper|doi|publication|preprint)(\/|$)/.test(path)
  ) {
    return 'academic'
  }
  if (
    NEWS_HOSTS.some(candidate => host === candidate || host.endsWith(`.${candidate}`))
    || host.includes('news')
    || /\/(news|article|press|story)(\/|$)/.test(path)
  ) {
    return 'news'
  }
  if (
    TECH_HOSTS.some(candidate => host === candidate || host.endsWith(`.${candidate}`))
    || host.startsWith('docs.')
    || /\/(docs|api|reference)(\/|$)/.test(path)
  ) {
    return 'tech'
  }
  return 'general'
}