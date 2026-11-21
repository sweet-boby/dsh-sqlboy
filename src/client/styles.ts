/**
 * Card styles. Every color, radius, and font comes from the Host's own design
 * tokens with a literal fallback, so the card follows the active theme instead
 * of freezing one palette.
 *
 * @module dsh-sqlboy/client/styles
 */

/** Style element id, so a re-mount cannot stack duplicates. */
export const STYLE_ID = 'dsh-sqlboy/styles'

/** The card stylesheet. */
export const CSS = [
  '.dsb-root{--dsb-border:var(--dsw-alias-border-l2,rgba(128,132,142,.32));',
  '--dsb-border-strong:var(--dsw-alias-border-l3,rgba(128,132,142,.5));',
  '--dsb-text:var(--dsw-alias-label-primary,#1b1b1f);',
  '--dsb-dim:var(--dsw-alias-label-tertiary,#7b7f8a);',
  '--dsb-panel:var(--dsw-alias-bg-layer-1,rgba(128,132,142,.06));',
  '--dsb-head:var(--dsw-alias-bg-layer-2,rgba(128,132,142,.12));',
  '--dsb-accent:var(--dsw-alias-brand-primary,#4d6bfe);',
  '--dsb-danger:var(--dsw-alias-label-danger,#d5484b);',
  '--dsb-radius:var(--dsw-radius-lg,10px);',
  '--dsb-mono:var(--dsw-font-markdown-code-block,ui-monospace,SFMono-Regular,Menlo,monospace);',
  'font-size:12px;color:var(--dsb-text)}',

  '.dsb-bar{display:flex;align-items:center;gap:8px;margin:6px 0 0;padding:6px 8px;',
  'border:1px solid var(--dsb-border);border-radius:var(--dsb-radius);background:var(--dsb-panel);flex-wrap:wrap}',

  '.dsb-run{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 12px;border-radius:8px;',
  'border:1px solid transparent;background:var(--dsb-accent);color:#fff;font-weight:600;cursor:pointer;',
  'transition:filter .15s ease;white-space:nowrap}',
  '.dsb-run:hover:not(:disabled){filter:brightness(1.06)}',
  '.dsb-run:disabled{opacity:.55;cursor:default}',
  '.dsb-run[data-busy="true"]{background:transparent;color:var(--dsb-accent);border-color:var(--dsb-accent)}',

  '.dsb-select{height:26px;max-width:230px;padding:0 6px;border-radius:8px;cursor:pointer;',
  'border:1px solid var(--dsb-border);background:transparent;color:var(--dsb-text);font-size:12px}',
  '.dsb-select:disabled{opacity:.55;cursor:default}',

  '.dsb-chip{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border-radius:999px;',
  'border:1px solid var(--dsb-border);color:var(--dsb-dim);font-size:11px;white-space:nowrap}',
  '.dsb-chip[data-tone="warn"]{border-color:var(--dsb-danger);color:var(--dsb-danger)}',

  '.dsb-spacer{flex:1 1 auto}',
  '.dsb-status{color:var(--dsb-dim);font-size:11px;white-space:nowrap}',

  '.dsb-result{margin:6px 0 0;border:1px solid var(--dsb-border);border-radius:var(--dsb-radius);',
  'background:var(--dsb-panel);overflow:hidden}',
  '.dsb-result[hidden]{display:none}',

  '.dsb-head{display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid var(--dsb-border);',
  'color:var(--dsb-dim);font-size:11px;flex-wrap:wrap;background:var(--dsb-head)}',
  '.dsb-head strong{color:var(--dsb-text);font-size:12px;font-weight:600}',

  '.dsb-tabs{display:inline-flex;border:1px solid var(--dsb-border);border-radius:8px;overflow:hidden}',
  '.dsb-tabs button{border:0;background:transparent;color:var(--dsb-dim);font-size:11px;padding:3px 9px;cursor:pointer}',
  '.dsb-tabs button[aria-pressed="true"]{background:var(--dsb-head);color:var(--dsb-text);font-weight:600}',

  '.dsb-action{border:1px solid var(--dsb-border);background:transparent;color:var(--dsb-dim);border-radius:8px;',
  'height:24px;padding:0 9px;font-size:11px;cursor:pointer}',
  '.dsb-action:hover{color:var(--dsb-text);border-color:var(--dsb-border-strong)}',
  '.dsb-action[aria-pressed="true"]{color:var(--dsb-accent);border-color:var(--dsb-accent)}',
  '.dsb-action[hidden]{display:none}',

  '.dsb-scroll{max-height:420px;overflow:auto;overscroll-behavior:contain}',
  '.dsb-table{border-collapse:separate;border-spacing:0;width:max-content;min-width:100%;font-family:var(--dsb-mono);font-size:12px}',

  '.dsb-table th{position:sticky;top:0;z-index:2;padding:0;text-align:left;white-space:nowrap;',
  'background:var(--dsb-head);border-bottom:1px solid var(--dsb-border);border-right:1px solid var(--dsb-border);',
  'font-weight:600;color:var(--dsb-text);vertical-align:top}',
  '.dsb-th{position:relative}',
  '.dsb-th-main{display:flex;flex-direction:column;gap:1px;width:100%;padding:5px 8px;border:0;',
  'background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}',
  '.dsb-th-main:hover{background:var(--dsb-panel)}',
  '.dsb-th-top{display:flex;align-items:center;gap:4px;min-width:0}',
  '.dsb-th-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dsb-th-key{flex:none;padding:0 4px;border-radius:4px;background:var(--dsb-accent);color:#fff;',
  'font-size:9px;font-weight:700;line-height:14px;font-family:var(--dsw-font-family,system-ui)}',
  '.dsb-th-sort,.dsb-th-filter{flex:none;color:var(--dsb-accent);font-size:10px;line-height:1}',
  '.dsb-th-type,.dsb-th-comment{display:block;font-size:10px;font-weight:400;line-height:13px;',
  'color:var(--dsb-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:260px;',
  'font-family:var(--dsw-font-family,system-ui)}',
  '.dsb-th-comment{font-style:italic}',
  '.dsb-th-grip{position:absolute;top:0;right:0;bottom:0;width:6px;cursor:col-resize;opacity:0;',
  'transition:opacity .12s ease}',
  '.dsb-th:hover .dsb-th-grip{opacity:1;background:var(--dsb-border-strong)}',
  '.dsb-table th[data-filtered="true"]{box-shadow:inset 0 -2px 0 var(--dsb-accent)}',

  '.dsb-table td{max-width:420px;padding:5px 10px;border-bottom:1px solid var(--dsb-border);',
  'white-space:pre;overflow:hidden;text-overflow:ellipsis;cursor:copy}',
  '.dsb-table tbody tr:hover td{background:var(--dsb-head)}',
  '.dsb-table .dsb-index{position:sticky;left:0;background:var(--dsb-panel);text-align:right;color:var(--dsb-dim);',
  'user-select:none;cursor:default;min-width:42px}',
  '.dsb-null{color:var(--dsb-dim);font-style:italic}',
  '.dsb-table th.dsb-num .dsb-th-main{text-align:right}',
  '.dsb-table th.dsb-num .dsb-th-top{justify-content:flex-end}',
  '.dsb-table th.dsb-num .dsb-th-type,.dsb-table th.dsb-num .dsb-th-comment{text-align:right}',
  '.dsb-table td.dsb-num{text-align:right}',
  '.dsb-empty{padding:14px 10px;color:var(--dsb-dim)}',
  '.dsb-pre{margin:0;padding:10px;max-height:420px;overflow:auto;font-family:var(--dsb-mono);font-size:12px;white-space:pre}',

  '.dsb-notice{display:flex;gap:8px;padding:8px 10px;border-top:1px solid var(--dsb-border);color:var(--dsb-dim);flex-wrap:wrap}',
  '.dsb-notice[data-tone="error"]{color:var(--dsb-danger)}',
  '.dsb-notice strong{color:inherit}',

  '.dsb-pop{position:fixed;z-index:80;min-width:200px;max-width:360px;border-radius:10px;',
  'border:1px solid var(--dsb-border-strong);background:var(--dsw-alias-bg-overlay,#fff);',
  'box-shadow:0 12px 32px rgba(0,0,0,.18);font-family:var(--dsw-font-family,system-ui);font-size:11px;',
  'color:var(--dsb-text);overflow:auto}',
  '.dsb-pop-detail{max-width:min(560px,80vw);max-height:50vh;padding:10px;font-family:var(--dsb-mono);',
  'font-size:12px;white-space:pre-wrap;word-break:break-all}',
  '.dsb-detail header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:6px;',
  'color:var(--dsb-dim);font-family:var(--dsw-font-family,system-ui);font-size:11px}',

  '.dsb-menu{padding:8px 9px}',
  '.dsb-menu-title{color:var(--dsb-dim);font-size:10px;letter-spacing:.04em;margin-bottom:6px}',
  '.dsb-menu-info{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 10px;margin:0 0 8px}',
  '.dsb-menu-info dt{color:var(--dsb-dim);white-space:nowrap}',
  '.dsb-menu-info dd{margin:0;display:flex;align-items:flex-start;gap:6px;min-width:0;word-break:break-all}',
  '.dsb-menu-actions{display:flex;flex-wrap:wrap;gap:4px;border-top:1px solid var(--dsb-border);padding-top:8px}',
  '.dsb-menu-action{border:1px solid var(--dsb-border);background:transparent;color:var(--dsb-text);',
  'border-radius:6px;height:24px;padding:0 8px;font-size:11px;cursor:pointer}',
  '.dsb-menu-action:hover{border-color:var(--dsb-border-strong)}',
  '.dsb-menu-action[data-active="true"]{border-color:var(--dsb-accent);color:var(--dsb-accent)}',
  '.dsb-menu-filter{display:flex;gap:4px;margin-top:8px}',
  '.dsb-input{flex:1 1 auto;min-width:0;height:24px;padding:0 6px;border:1px solid var(--dsb-border);',
  'border-radius:6px;background:transparent;color:var(--dsb-text);font-size:11px}',
  '.dsb-copy-mini{height:20px;padding:0 6px;font-size:10px;flex:none}',
].join('')

/**
 * Install the stylesheet once.
 * @returns a disposer removing it.
 */
export function installStyles(): () => void {
  const existing = document.getElementById(STYLE_ID)
  if (existing !== null) return () => { existing.remove() }
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
  return () => { style.remove() }
}
