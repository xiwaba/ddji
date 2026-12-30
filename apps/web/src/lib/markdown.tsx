import type { ReactNode } from 'react';

function renderInline(text: string, prefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))/g;
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(re)) {
    const start = m.index ?? 0;
    if (start > last) nodes.push(text.slice(last, start));
    const full = m[0];
    if (full.startsWith('`')) {
      nodes.push(<code key={`${prefix}-c${i}`} className="rounded px-1 py-0.5 text-[12px]" style={{ background: 'var(--bg-hover)' }}>{full.slice(1, -1)}</code>);
    } else if (full.startsWith('**')) {
      nodes.push(<strong key={`${prefix}-b${i}`}>{full.slice(2, -2)}</strong>);
    } else if (full.startsWith('*')) {
      nodes.push(<em key={`${prefix}-i${i}`}>{full.slice(1, -1)}</em>);
    } else if (m[2] && m[3]) {
      nodes.push(<a key={`${prefix}-a${i}`} href={m[3]} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2" style={{ color: 'var(--accent)' }}>{m[2]}</a>);
    }
    last = start + full.length;
    i += 1;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** 安全的纯 React Markdown 渲染器（不使用 dangerouslySetInnerHTML） */
export function MarkdownPreview({ content }: { content: string }) {
  if (!content.trim()) return <p className="text-xs dd-muted">暂无备注，点击「编辑」输入 Markdown 内容。</p>;

  const elements: ReactNode[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  content.split(/\r?\n/).forEach((line, idx) => {
    if (line.trim().startsWith('```')) {
      if (inCode) {
        elements.push(<pre key={`code-${idx}`} className="my-2 overflow-x-auto rounded-lg p-2.5 text-xs" style={{ background: 'var(--bg-hover)' }}><code>{codeLines.join('\n')}</code></pre>);
        codeLines = [];
      }
      inCode = !inCode;
      return;
    }
    if (inCode) { codeLines.push(line); return; }

    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      const cls = ['mt-2.5 mb-1 text-[15px] font-semibold', 'mt-2.5 mb-1 text-sm font-semibold', 'mt-2 mb-1 text-xs font-semibold'][h[1].length - 1];
      elements.push(<div key={idx} className={cls}>{renderInline(h[2], `h${idx}`)}</div>);
    } else if (/^>\s?/.test(line)) {
      elements.push(<blockquote key={idx} className="my-1 border-l-2 pl-2.5 text-xs" style={{ borderColor: 'var(--border-strong)', color: 'var(--ink-secondary)' }}>{renderInline(line.replace(/^>\s?/, ''), `q${idx}`)}</blockquote>);
    } else if (/^[-*]\s+\[([ xX])\]\s+/.test(line)) {
      const checked = /^[-*]\s+\[[xX]\]/.test(line);
      elements.push(
        <div key={idx} className="my-0.5 flex items-start gap-1.5 text-xs">
          <span style={{ color: checked ? 'var(--accent)' : 'var(--ink-muted)' }}>{checked ? '☑' : '☐'}</span>
          <span className={checked ? 'line-through opacity-70' : ''}>{renderInline(line.replace(/^[-*]\s+\[[ xX]\]\s+/, ''), `k${idx}`)}</span>
        </div>,
      );
    } else if (/^[-*]\s+/.test(line)) {
      elements.push(<div key={idx} className="my-0.5 flex gap-1.5 text-xs"><span className="dd-muted">•</span><span>{renderInline(line.replace(/^[-*]\s+/, ''), `l${idx}`)}</span></div>);
    } else if (!line.trim()) {
      elements.push(<div key={idx} className="h-2" />);
    } else {
      elements.push(<p key={idx} className="my-0.5 text-xs leading-relaxed">{renderInline(line, `p${idx}`)}</p>);
    }
  });

  return <div className="break-words">{elements}</div>;
}
