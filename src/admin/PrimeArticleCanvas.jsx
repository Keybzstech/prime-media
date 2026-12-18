/**
 * THE PRIME MEDIA — PrimeArticleCanvas (JSX-free build compatibility patch)
 * Functionally equivalent to the prior React component, but uses
 * React createElement() instead of JSX throughout.
 * Preserve your existing NewsAutomationManager.jsx import and Supabase workflow.
 */
/**
 * THE PRIME MEDIA — readable newsroom article editor (Phase 16D)
 *
 * Plain-text/Markdown storage by design: keeps existing rewritten_draft
 * Supabase column and editorial permissions unchanged.
 *
 * Supported Markdown: ##/### headings, **bold**, *italic*, > quotes,
 * bullets, numbered lists, and [link label](https://example.org).
 * No HTML execution, dangerouslySetInnerHTML, iframes or new packages.
 *
 * Important: this component styles the DASHBOARD preview. The public website
 * needs a compatible formatter if it currently renders drafts as plain text.
 */
import { createElement, useRef, useState } from 'react';
const UI_FONT = 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const NEWS_SERIF = 'Georgia, Cambria, "Times New Roman", serif';
const CONTROL = {
    border: '1px solid #cbd5e1', background: '#fff', borderRadius: 8,
    padding: '8px 12px', fontSize: 13, cursor: 'pointer', color: '#0f172a'
};
function safeHttpUrl(value) {
    try {
        const u = new URL(String(value || ''));
        return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : null;
    }
    catch {
        return null;
    }
}
// Whitelisted inline Markdown rendered with React nodes (not raw HTML).
function inlineParts(text, id = 'inline') {
    const source = String(text || '');
    const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+)\*\*|(?<!\*)\*([^*\n]+)\*(?!\*)/g;
    const nodes = [];
    let last = 0;
    let m, i = 0;
    while ((m = pattern.exec(source)) !== null) {
        if (m.index > last)
            nodes.push(source.slice(last, m.index));
        if (m[1] != null) {
            const uri = safeHttpUrl(m[2]);
            nodes.push(uri
                ? createElement('a', {
                    key: `${id}-${i}`,
                    href: uri,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                    style: { color: '#1d4ed8', textDecoration: 'underline' }
                }, m[1])
                : m[0]);
        }
        else if (m[3] != null) {
            nodes.push(createElement('strong', { key: `${id}-${i}` }, m[3]));
        }
        else if (m[4] != null) {
            nodes.push(createElement('em', { key: `${id}-${i}` }, m[4]));
        }
        last = m.index + m[0].length;
        i += 1;
    }
    if (last < source.length)
        nodes.push(source.slice(last));
    return nodes;
}
function markdownBlocks(body) {
    const source = String(body || '').replace(/\r\n?/g, '\n').trim();
    if (!source)
        return [];
    const lines = source.split('\n');
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
        const s = lines[i].trim();
        if (!s) {
            i++;
            continue;
        }
        if (/^#{1,3}\s+/.test(s)) {
            const [, hashes, label] = s.match(/^(#{1,3})\s+(.+)$/) || [];
            if (hashes)
                blocks.push({ type: hashes.length === 1 ? 'h1' : hashes.length === 2 ? 'h2' : 'h3', text: label });
            i++;
            continue;
        }
        if (/^>\s?/.test(s)) {
            const items = [];
            while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
                items.push(lines[i].trim().replace(/^>\s?/, ''));
                i++;
            }
            blocks.push({ type: 'quote', text: items.join(' ') });
            continue;
        }
        if (/^[-*]\s+/.test(s)) {
            const items = [];
            while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
                items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
                i++;
            }
            blocks.push({ type: 'ul', items });
            continue;
        }
        if (/^\d+[.)]\s+/.test(s)) {
            const items = [];
            while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
                items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
                i++;
            }
            blocks.push({ type: 'ol', items });
            continue;
        }
        const para = [];
        while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s+|>\s?|[-*]\s+|\d+[.)]\s+)/.test(lines[i].trim())) {
            para.push(lines[i].trim());
            i++;
        }
        if (para.length)
            blocks.push({ type: 'p', text: para.join(' ') });
    }
    return blocks;
}
function StyledArticle({ title, body, sourceName, sourceDate, sourceUrl, sourceImages, fontFamily, fontSize }) {
    const blocks = markdownBlocks(body);
    const safeSource = safeHttpUrl(sourceUrl);
    return createElement("article", { "aria-label": "Article reading preview", style: { background: '#fff', maxWidth: 850, margin: '0 auto', color: '#1a2433' } },
        createElement("header", { style: { borderBottom: '1px solid #e2e8f0', paddingBottom: 18, marginBottom: 25 } },
            createElement("div", { style: { fontFamily: UI_FONT, color: '#1d4ed8', fontSize: 11, fontWeight: 800, letterSpacing: '0.09em', textTransform: 'uppercase', marginBottom: 12 } }, "THE PRIME MEDIA \u00B7 EDITORIAL PREVIEW"),
            createElement("h1", { style: { margin: 0, fontFamily: UI_FONT, fontSize: 'clamp(25px, 3vw, 35px)', lineHeight: 1.2, letterSpacing: '-0.025em', fontWeight: 800 } }, title || 'Untitled news story'),
            createElement("div", { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 13, font: `12px ${UI_FONT}`, color: '#64748b' } },
                createElement("span", null,
                    "Source reference: ",
                    createElement("strong", null, sourceName || 'Unspecified source')),
                sourceDate ? createElement("span", null,
                    "\u00B7 ",
                    new Date(sourceDate).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })) : null,
                safeSource && createElement("span", null,
                    "\u00B7 ",
                    createElement("a", { href: safeSource, target: "_blank", rel: "noopener noreferrer", style: { color: '#2563eb' } }, "Original article")))),
        sourceImages?.length ? createElement("figure", {
            style: { margin: "0 0 22px" }
        },
            createElement("img", {
                key: sourceImages.join("|"),
                src: sourceImages[0],
                alt: "Original publisher photograph",
                referrerPolicy: "no-referrer",
                style: { width: "100%", maxHeight: 380, objectFit: "contain", borderRadius: 8 },
                onError: event => {
                    const img = event.currentTarget;
                    const next = Number(img.dataset.index || 0) + 1;
                    img.dataset.index = String(next);
                    if (sourceImages[next]) img.src = sourceImages[next];
                    else img.style.display = "none";
                }
            }),
            createElement("figcaption", {
                style: { fontSize: 12, color: "#64748b", marginTop: 8 }
            }, "Original source photograph - editorial reference only. Publication rights must be verified.")
        ) :
        createElement("div", { "aria-label": "Featured image slot", style: { border: '1px dashed #cbd5e1', background: '#f8fafc', borderRadius: 6, padding: '20px 14px', marginBottom: 22, textAlign: 'center', fontFamily: UI_FONT } },
            createElement("strong", { style: { display: 'block', fontSize: 12, color: '#64748b' } }, "Featured image slot"),
            createElement("span", { style: { display: 'block', fontSize: 11, color: '#64748b', marginTop: 4 } }, "The actual photo, caption and photographer credit are set in the Articles image workflow after rights verification. This placeholder is not published.")),
        createElement("div", { style: { fontFamily, fontSize, lineHeight: 1.75, overflowWrap: 'anywhere' } }, !blocks.length ? createElement("p", { style: { color: '#94a3b8' } }, "Your article will appear here as you write. The headline, paragraphs and formatting are displayed in a reader-friendly layout.") : blocks.map((block, i) => {
            if (block.type === 'h1')
                return createElement("h2", { key: i, style: { fontFamily: UI_FONT, fontSize: 23, lineHeight: 1.35, margin: '27px 0 13px', fontWeight: 750 } }, inlineParts(block.text, `h1-${i}`));
            if (block.type === 'h2')
                return createElement("h2", { key: i, style: { fontFamily: UI_FONT, fontSize: 21, lineHeight: 1.35, margin: '27px 0 13px', fontWeight: 750 } }, inlineParts(block.text, `h2-${i}`));
            if (block.type === 'h3')
                return createElement("h3", { key: i, style: { fontFamily: UI_FONT, fontSize: 18, lineHeight: 1.35, margin: '22px 0 10px', fontWeight: 700 } }, inlineParts(block.text, `h3-${i}`));
            if (block.type === 'quote')
                return createElement("blockquote", { key: i, style: { borderLeft: '4px solid #2563eb', padding: '7px 0 7px 17px', margin: '20px 0', background: '#f8fafc', color: '#334155', fontStyle: 'italic' } }, inlineParts(block.text, `q-${i}`));
            if (block.type === 'ul' || block.type === 'ol') {
                const Tag = block.type === 'ul' ? 'ul' : 'ol';
                return createElement(Tag, { key: i, style: { margin: '0 0 17px 25px', padding: 0 } }, block.items.map((x, j) => createElement("li", { key: j, style: { marginBottom: 7 } }, inlineParts(x, `li-${i}-${j}`))));
            }
            return createElement("p", { key: i, style: { margin: '0 0 19px' } }, inlineParts(block.text, `p-${i}`));
        })),
        createElement("footer", { style: { borderTop: '1px solid #e2e8f0', paddingTop: 13, marginTop: 22, color: '#64748b', font: `12px ${UI_FONT}` } }, "Preview only. Publication and image rights must still be verified in the existing editorial workflow."));
}
export default function PrimeArticleCanvas({ title, value = '', onChange, sourceName = '', sourceDate = '', sourceUrl = '', sourceText = '', sourceImages = [], disabled = false }) {
    const textarea = useRef(null);
    const [fontMode, setFontMode] = useState('serif');
    const [fontSize, setFontSize] = useState(18);
    const [view, setView] = useState('split');
    const plainWords = String(value).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[\*#>`]/g, '').trim();
    const words = plainWords ? plainWords.split(/\s+/).length : 0;
    function wrapSelected(before, after, sample) {
        if (disabled)
            return;
        const el = textarea.current;
        const content = String(value || '');
        const start = el?.selectionStart ?? content.length;
        const end = el?.selectionEnd ?? content.length;
        const chosen = content.slice(start, end) || sample;
        const replacement = before + chosen + after;
        onChange(content.slice(0, start) + replacement + content.slice(end));
        requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + before.length, start + before.length + chosen.length); });
    }
    function prefixLines(prefix, sample) {
        if (disabled)
            return;
        const el = textarea.current;
        const content = String(value || '');
        const start = el?.selectionStart ?? content.length;
        const end = el?.selectionEnd ?? content.length;
        const lineStart = content.lastIndexOf('\n', Math.max(start - 1, 0)) + 1;
        const nextBreak = content.indexOf('\n', end);
        const lineEnd = nextBreak === -1 ? content.length : nextBreak;
        const selected = content.slice(lineStart, lineEnd) || sample;
        const replacement = selected.split('\n').map(line => prefix + line.replace(/^(#{1,3}\s+|>\s?|[-*]\s+|\d+[.)]\s+)/, '')).join('\n');
        onChange(content.slice(0, lineStart) + replacement + content.slice(lineEnd));
        requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(lineStart, lineStart + replacement.length); });
    }
    function linkSelection() {
        if (disabled)
            return;
        const url = window.prompt('Enter an HTTPS or HTTP URL for this selected text:');
        if (!url)
            return;
        const safe = safeHttpUrl(url);
        if (!safe) {
            window.alert('Enter a valid HTTPS or HTTP link.');
            return;
        }
        wrapSelected('[', `](${safe})`, 'Link text');
    }
    return createElement("section", { "aria-label": "Prime Media formatted article workspace", style: { border: '1px solid #cbd5e1', borderRadius: 12, background: '#fff', padding: 14, display: 'grid', gap: 12 } },
        createElement("div", { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' } },
            createElement("div", null,
                createElement("strong", { style: { display: 'block', fontSize: 15 } }, "Formatted news article workspace"),
                createElement("small", { style: { color: '#64748b' } },
                    words,
                    " words \u00B7 Formatting stays in draft text and can be previewed immediately")),
            createElement("div", { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                createElement("button", { type: "button", style: CONTROL, "aria-pressed": view === 'split', onClick: () => setView('split') }, "Side by side"),
                createElement("button", { type: "button", style: CONTROL, "aria-pressed": view === 'write', onClick: () => setView('write') }, "Write"),
                createElement("button", { type: "button", style: CONTROL, "aria-pressed": view === 'preview', onClick: () => setView('preview') }, "Reading view"))),
        view !== 'preview' && createElement("div", { style: { display: 'flex', flexWrap: 'wrap', gap: 6, borderTop: '1px solid #e2e8f0', paddingTop: 10 }, "aria-label": "Text formatting controls" },
            createElement("button", { type: "button", style: CONTROL, disabled: disabled, onClick: () => wrapSelected('**', '**', 'bold text'), title: "Bold" },
                createElement("strong", null, "B")),
            createElement("button", { type: "button", style: CONTROL, disabled: disabled, onClick: () => wrapSelected('*', '*', 'italic text'), title: "Italic" },
                createElement("em", null, "I")),
            createElement("button", { type: "button", style: CONTROL, disabled: disabled, onClick: () => prefixLines('## ', 'Section heading') }, "Heading"),
            createElement("button", { type: "button", style: CONTROL, disabled: disabled, onClick: () => prefixLines('> ', 'Quote') }, "Quote"),
            createElement("button", { type: "button", style: CONTROL, disabled: disabled, onClick: () => prefixLines('- ', 'List item') }, "Bullets"),
            createElement("button", { type: "button", style: CONTROL, disabled: disabled, onClick: linkSelection }, "Link")),
        createElement("div", { style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', padding: '10px 0', borderBlock: '1px solid #e2e8f0' } },
            createElement("label", { style: { fontSize: 12, color: '#475569' } },
                "Article font: ",
                createElement("select", { value: fontMode, onChange: e => setFontMode(e.target.value), style: { ...CONTROL, marginLeft: 5 } },
                    createElement("option", { value: "serif" }, "News serif"),
                    createElement("option", { value: "sans" }, "Modern sans-serif"))),
            createElement("label", { style: { fontSize: 12, color: '#475569' } },
                "Body size: ",
                createElement("select", { value: fontSize, onChange: e => setFontSize(Number(e.target.value)), style: { ...CONTROL, marginLeft: 5 } },
                    createElement("option", { value: 16 }, "16 px"),
                    createElement("option", { value: 18 }, "18 px"),
                    createElement("option", { value: 20 }, "20 px"))),
            createElement("small", { style: { color: '#64748b' } }, "Font setting changes the preview only; existing Supabase draft format is unchanged.")),
        createElement("div", { style: { display: 'grid', gridTemplateColumns: view === 'split' ? 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))' : 'minmax(0,1fr)', gap: 12 } },
            view !== 'preview' && createElement("div", { style: { minWidth: 0 } },
                createElement("label", { htmlFor: "prime-article-editor", style: { display: 'block', fontFamily: UI_FONT, fontWeight: 650, marginBottom: 7 } }, "Article body (editable)"),
                createElement("textarea", { id: "prime-article-editor", "aria-label": "Manual editorial draft", ref: textarea, rows: 20, value: value, onChange: e => onChange(e.target.value), disabled: disabled, placeholder: "Write the article here. Use blank lines to separate paragraphs. Formatting toolbar adds simple Markdown markers.", spellCheck: true, style: { width: '100%', boxSizing: 'border-box', minHeight: 450, resize: 'vertical', padding: 17, border: '1px solid #cbd5e1', borderRadius: 9, fontFamily: NEWS_SERIF, fontSize: 17, lineHeight: 1.8, background: disabled ? '#f8fafc' : '#fff', color: '#0f172a' } })),
            view !== 'write' && createElement("div", { style: { border: '1px solid #e2e8f0', borderRadius: 9, background: '#fff', padding: 'clamp(16px,3vw,30px)', minWidth: 0, maxHeight: 800, overflow: 'auto' } },
                createElement(StyledArticle, { title: title, body: value, sourceName: sourceName, sourceDate: sourceDate, sourceUrl: sourceUrl, sourceImages: sourceImages, fontFamily: fontMode === 'serif' ? NEWS_SERIF : UI_FONT, fontSize: fontSize }))),
        sourceText ? createElement("details", { style: { padding: 12, background: '#f8fafc', borderRadius: 9, border: '1px solid #e2e8f0' } },
            createElement("summary", { style: { cursor: 'pointer', fontSize: 13, fontWeight: 700 } }, "Original imported source text (read-only reference)"),
            createElement("p", { style: { fontSize: 12, color: '#64748b' } }, "This original-source record is separate from the editable draft. Verify reuse permissions; do not publish it verbatim without authorization."),
            createElement("pre", { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontFamily: NEWS_SERIF, fontSize: 15, lineHeight: 1.65, maxHeight: 360, overflowY: 'auto' } }, sourceText)) : null);
}
