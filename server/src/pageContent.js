import { safeFetch } from './urlSecurity.js';

export const PAGE_UNREADABLE_MESSAGE =
  'Não consegui ler essa URL automaticamente, essa página bloqueia leitura. Cola aqui a copy ou o print da página que eu analiso na hora.';

const MAX_EXTRACTED_CHARACTERS = 80_000;
const MIN_EXTRACTED_CHARACTERS = 500;
const FETCH_TIMEOUT_MS = 8_000;

function decodeHtmlEntities(value) {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, decimal) => {
      const codePoint = Number(decimal);
      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => {
      const codePoint = Number.parseInt(hex, 16);
      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : '';
    });
}

function getAttributes(tag) {
  const attributes = {};
  const attributePattern = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let match;

  while ((match = attributePattern.exec(tag))) {
    attributes[match[1].toLowerCase()] = decodeHtmlEntities(
      match[2] ?? match[3] ?? match[4] ?? ''
    );
  }

  return attributes;
}

function cleanText(html) {
  return decodeHtmlEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|svg|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<(nav|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractPageContent(html) {
  if (typeof html !== 'string' || !html.trim()) return '';

  const cleanedHtml = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|svg|noscript|template|nav|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const meta = {};
  for (const tag of cleanedHtml.match(/<meta\b[^>]*>/gi) || []) {
    const attributes = getAttributes(tag);
    const key = (attributes.property || attributes.name || '').toLowerCase();
    if (key && attributes.content) meta[key] = attributes.content;
  }

  const title = cleanText((cleanedHtml.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i) || [])[1] || '');
  const blocks = [...cleanedHtml.matchAll(/<(h[1-3]|p|button|a|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)]
    .map(([ _tag, kind, value ]) => ({ kind: kind.toLowerCase(), text: cleanText(value) }))
    .filter(({ text }) => text);
  const headings = blocks.filter(({ kind }) => /^h[1-3]$/.test(kind)).map(({ text }) => text);
  const paragraphs = blocks.filter(({ kind }) => kind === 'p' || kind === 'blockquote').map(({ text }) => text);
  const lists = blocks.filter(({ kind }) => kind === 'li').map(({ text }) => text);
  const ctas = blocks.filter(({ kind }) => kind === 'button' || kind === 'a').map(({ text }) => text);
  const sections = [
    title && `Título: ${title}`,
    meta['og:title'] && `Título social: ${meta['og:title']}`,
    meta.description && `Descrição: ${meta.description}`,
    meta['og:description'] && `Resumo social: ${meta['og:description']}`,
    headings.length && `Headlines e subtítulos: ${[...new Set(headings)].join(' | ')}`,
    paragraphs.length && `Copy e conteúdo: ${paragraphs.join(' ')}`,
    lists.length && `Listas, benefícios e possíveis bônus: ${lists.join(' | ')}`,
    ctas.length && `Botões e chamadas para ação: ${[...new Set(ctas)].join(' | ')}`,
  ].filter(Boolean);

  return sections.join('\n').slice(0, MAX_EXTRACTED_CHARACTERS);
}

function extractResponseText(result) {
  if (/text\/plain|text\/markdown/i.test(result.contentType)) {
    return result.html.trim().slice(0, MAX_EXTRACTED_CHARACTERS);
  }
  return extractPageContent(result.html);
}

export async function readPageContent(url) {
  const failures = [];

  try {
    const result = await safeFetch(url, {
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBytes: 1_000_000,
    });
    const text = extractResponseText(result);
    if (text.length >= MIN_EXTRACTED_CHARACTERS) {
      return {
        text,
        scrapeInfo: {
          url: result.url,
          method: 'direct-fetch',
          status: result.status,
          sizeBytes: result.sizeBytes,
          contentType: result.contentType,
          extractedCharacters: text.length,
        },
      };
    }
    failures.push(`Fetch direto extraiu apenas ${text.length} caracteres.`);
  } catch (error) {
    if (error.code === 'SSRF_BLOCKED' || error.code === 'INVALID_URL') throw error;
    failures.push(`Fetch direto: ${error.message}`);
  }

  try {
    const sourceUrl = new URL(url);
    sourceUrl.hash = '';
    const readerUrl = `https://r.jina.ai/${sourceUrl.toString()}`;
    const result = await safeFetch(readerUrl, {
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBytes: 400_000,
    });
    const text = extractResponseText(result);
    if (text.length >= MIN_EXTRACTED_CHARACTERS) {
      return {
        text,
        scrapeInfo: {
          url: sourceUrl.toString(),
          method: 'jina-reader',
          status: result.status,
          sizeBytes: result.sizeBytes,
          contentType: result.contentType,
          extractedCharacters: text.length,
        },
      };
    }
    failures.push(`Jina Reader extraiu apenas ${text.length} caracteres.`);
  } catch (error) {
    failures.push(`Jina Reader: ${error.message}`);
  }

  const error = new Error(PAGE_UNREADABLE_MESSAGE);
  error.code = 'PAGE_UNREADABLE';
  error.details = failures.join(' ');
  throw error;
}
