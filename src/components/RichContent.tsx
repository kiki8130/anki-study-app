import { useEffect, useState } from 'react';
import DOMPurify from 'dompurify';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import 'katex/contrib/mhchem';
import { db } from '../db/database';
import { renderClozeBack, renderClozeFront } from '../services/clozeHelper';

// IndexedDB の音声・画像を再生するために生成する Object URL を許可する。
// DOMPurify の既定値では blob: が未知プロトコルとして除去されるため、
// <audio src="blob:..."> の src が消えて再生できなくなっていた。
const ALLOWED_CONTENT_URI = /^(?:(?:https?|blob):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

interface RichContentProps {
  html: string;
  className?: string;
  clozeMode?: 'front' | 'back';
  clozeOrdinal?: number;
}

/**
 * KaTeX数式（\(...\), \[...\], $$...$$, $...$, [latex]...[/latex]）をレンダリング
 */
function renderMathExpressions(input: string): string {
  const renderTex = (tex: string, displayMode: boolean) => {
    try {
      return katex.renderToString(tex.trim(), {
        displayMode,
        throwOnError: false,
        trust: false,
      });
    } catch {
      return tex;
    }
  };

  let out = input;
  // [latex]...[/latex]
  out = out.replace(/\[latex\]([\s\S]*?)\[\/latex\]/gi, (_, tex) => renderTex(tex, true));
  // \[...\]
  out = out.replace(/\\\[([\s\S]*?)\\\]/g, (_, tex) => renderTex(tex, true));
  // $$...$$
  out = out.replace(/\$\$([\s\S]*?)\$\$/g, (_, tex) => renderTex(tex, true));
  // \(...\)
  out = out.replace(/\\\(([\s\S]*?)\\\)/g, (_, tex) => renderTex(tex, false));
  // [$]...[/$] (Anki旧LaTeX)
  out = out.replace(/\[\$\]([\s\S]*?)\[\/\$\]/gi, (_, tex) => renderTex(tex, false));

  return out;
}

/**
 * テキストがHTMLタグを含むか簡易判定し、プレーンテキストなら改行を <br> 化
 */
function normalizeTextToHtml(raw: string): string {
  const hasTags = /<\/?[a-z][\s\S]*>/i.test(raw);
  if (hasTags) return raw;
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>');
}

export function RichContent({
  html,
  className = '',
  clozeMode,
  clozeOrdinal = 0,
}: RichContentProps) {
  const [rendered, setRendered] = useState('');

  useEffect(() => {
    let cancelled = false;
    const objectUrls: string[] = [];

    (async () => {
      if (!html) {
        if (!cancelled) setRendered('');
        return;
      }

      let content = normalizeTextToHtml(html);

      if (clozeMode === 'front') {
        content = renderClozeFront(content, clozeOrdinal);
      } else if (clozeMode === 'back') {
        content = renderClozeBack(content, clozeOrdinal);
      }

      // IndexedDB 内のメディア（<img src="xxx"> / [sound:xxx]）を Object URL へ解決
      const imgSrcRe = /<img([^>]+)src=["']([^"']+)["']/gi;
      const neededFiles = new Set<string>();
      let m: RegExpExecArray | null;
      while ((m = imgSrcRe.exec(content)) !== null) {
        const src = m[2];
        if (!src.startsWith('http://') && !src.startsWith('https://') && !src.startsWith('data:') && !src.startsWith('blob:')) {
          neededFiles.add(src);
        }
      }
      const soundRe = /\[sound:([^\]]+)\]/gi;
      while ((m = soundRe.exec(content)) !== null) {
        neededFiles.add(m[1].trim());
      }

      const urlMap = new Map<string, string>();
      if (neededFiles.size > 0) {
        for (const fname of neededFiles) {
          const asset = await db.media.where('filename').equals(fname).first();
          if (asset) {
            const url = URL.createObjectURL(asset.blob);
            objectUrls.push(url);
            urlMap.set(fname, url);
          }
        }
      }

      if (urlMap.size > 0) {
        content = content.replace(
          /<img([^>]+)src=["']([^"']+)["']/gi,
          (all, attrs, src) => {
            const resolved = urlMap.get(src);
            return resolved ? `<img${attrs}src="${resolved}"` : all;
          },
        );
        content = content.replace(/\[sound:([^\]]+)\]/gi, (all, fname) => {
          const resolved = urlMap.get(fname.trim());
          return resolved
            ? `<audio controls preload="none" src="${resolved}" class="mx-auto my-2 max-w-full"></audio>`
            : all;
        });
      }

      // 数式レンダリング
      content = renderMathExpressions(content);

      // 安全化（XSS防止しつつAnki書式・KaTeX・audio・img・tableを維持）
      const clean = DOMPurify.sanitize(content, {
        USE_PROFILES: { html: true, svg: true, mathMl: true },
        ADD_TAGS: ['audio', 'source'],
        ADD_ATTR: ['controls', 'preload', 'src', 'style', 'class', 'target'],
        ALLOWED_URI_REGEXP: ALLOWED_CONTENT_URI,
      });

      if (!cancelled) setRendered(clean);
    })();

    return () => {
      cancelled = true;
      for (const u of objectUrls) URL.revokeObjectURL(u);
    };
  }, [html, clozeMode, clozeOrdinal]);

  return (
    <div
      className={`card-content ${className}`}
      dangerouslySetInnerHTML={{ __html: rendered }}
    />
  );
}
