/**
 * Card styles. Every color, radius, and font comes from the Host's own design
 * tokens with a literal fallback, so the card follows the active theme instead
 * of freezing one palette.
 *
 * The grid keeps opaque backgrounds under its sticky header and row numbers:
 * a translucent sticky cell would show the rows scrolling beneath it.
 *
 * @module dsh-sqlboy/client/styles
 */

/** Style element id, so a re-mount cannot stack duplicates. */
export const STYLE_ID = 'dsh-sqlboy/styles'

/** The card stylesheet. */
export const CSS = [
  '.dsb-root{--dsb-border:var(--dsw-alias-border-l2,rgba(128,132,142,.28));',
  '--dsb-border-strong:var(--dsw-alias-border-l3,rgba(128,132,142,.48));',
  '--dsb-text:var(--dsw-alias-label-primary,#1b1b1f);',
  '--dsb-dim:var(--dsw-alias-label-tertiary,#7b7f8a);',
  '--dsb-base:var(--dsw-alias-bg-base,#fff);',
  '--dsb-tint:rgba(128,132,142,.07);',
  '--dsb-tint-strong:rgba(128,132,142,.13);',
  '--dsb-accent:var(--dsw-alias-brand-primary,#4d6bfe);',
  '--dsb-danger:var(--dsw-alias-label-danger,#d5484b);',
  '--dsb-radius:var(--dsw-radius-lg,10px);',
  '--dsb-mono:var(--dsw-font-markdown-code-block,ui-monospace,SFMono-Regular,Menlo,monospace);',
  'font-size:12px;color:var(--dsb-text)}',

  '.dsb-bar{display:flex;align-items:center;gap:8px;margin:6px 0 0;padding:6px 8px;',
  'border:1px solid var(--dsb-border);border-radius:var(--dsb-radius);flex-wrap:wrap}',
  '.dsb-bar>*{flex:none}',

  '.dsb-run{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 12px;border-radius:8px;',
  'border:1px solid transparent;background:var(--dsb-accent);color:#fff;font-weight:600;cursor:pointer;',
  'transition:filter .15s ease;white-space:nowrap}',
  '.dsb-run:hover:not(:disabled){filter:brightness(1.06)}',
  '.dsb-run:disabled{opacity:.55;cursor:default}',
  '.dsb-run[data-busy="true"]{background:transparent;color:var(--dsb-accent);border-color:var(--dsb-accent)}',

  '.dsb-select{height:26px;max-width:220px;padding:0 6px;border-radius:8px;cursor:pointer;',
  'border:1px solid var(--dsb-border);background:transparent;color:var(--dsb-text);font-size:12px}',
  '.dsb-select:disabled{opacity:.55;cursor:default}',

  '.dsb-chip{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border-radius:999px;',
  'border:1px solid var(--dsb-border);color:var(--dsb-dim);font-size:11px;white-space:nowrap}',
  '.dsb-chip[data-tone="warn"]{border-color:var(--dsb-danger);color:var(--dsb-danger)}',

  '.dsb-spacer{flex:1 1 auto !important}',

  // Edit mode: the Host's block is hidden, never rewritten, and the editor takes
  // its place with the same tokens, so the box looks like the reply's own block.
  '.md-code-block[data-dsb-editing="true"]{display:none !important}',
  '.dsb-edit{position:relative;height:26px}',
  '.dsb-edit[data-modified="true"]::after{content:"";position:absolute;top:-3px;right:-3px;width:7px;height:7px;',
  'border-radius:50%;background:var(--dsb-accent);box-shadow:0 0 0 2px var(--dsb-base)}',
  '.dsb-editor{margin:16px 0 0;border-radius:var(--dsb-radius);border:1px solid var(--dsb-border);',
  'background:var(--dsw-alias-markdown-code-block,var(--dsb-tint));transition:border-color .15s ease}',
  '.dsb-editor[hidden]{display:none}',
  '.dsb-editor:focus-within{border-color:var(--dsb-accent)}',
  '.dsb-editor-head{display:flex;align-items:center;gap:8px;padding:5px 8px 5px 14px;',
  'background:var(--dsw-alias-markdown-code-block-banner,var(--dsb-tint-strong));',
  'border-top-left-radius:inherit;border-top-right-radius:inherit;font:11px/18px var(--dsw-font-family,system-ui)}',
  '.dsb-editor-head>*{flex:none}',
  '.dsb-editor-lang{font-family:var(--ds-font-family-code,ui-monospace,monospace);color:var(--dsb-text)}',
  '.dsb-editor-badge{color:var(--dsb-accent);font-weight:600}',
  '.dsb-editor-badge[data-modified="true"]::before{content:"● "}',
  '.dsb-editor-input{display:block;width:100%;box-sizing:border-box;margin:0;padding:8px 22px 16px;border:0;',
  'outline:none;resize:none;background:transparent;color:var(--dsb-text);caret-color:var(--dsb-accent);',
  'font:var(--dsw-font-markdown-code-block,12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace);',
  'white-space:pre;overflow:auto;tab-size:2;min-height:64px;max-height:60vh;',
  'border-bottom-left-radius:inherit;border-bottom-right-radius:inherit}',
  '.dsb-status{color:var(--dsb-dim);font-size:11px;white-space:nowrap}',

  '.dsb-result{margin:6px 0 0;border:1px solid var(--dsb-border);border-radius:var(--dsb-radius);',
  'overflow:hidden;background:var(--dsb-base)}',
  '.dsb-result[hidden]{display:none}',

  '.dsb-head{display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid var(--dsb-border);',
  'color:var(--dsb-dim);font-size:11px;flex-wrap:wrap;background:var(--dsb-base);',
  'background-image:linear-gradient(var(--dsb-tint),var(--dsb-tint))}',
  '.dsb-head>*{flex:none}',
  '.dsb-head strong{color:var(--dsb-text);font-size:12px;font-weight:600}',
  '.dsb-metatext{white-space:nowrap}',

  '.dsb-tabs{display:inline-flex;border:1px solid var(--dsb-border);border-radius:8px;overflow:hidden}',
  '.dsb-tabs button{border:0;background:transparent;color:var(--dsb-dim);font-size:11px;padding:3px 9px;cursor:pointer}',
  '.dsb-tabs button[aria-pressed="true"]{background:var(--dsb-tint-strong);color:var(--dsb-text);font-weight:600}',

  '.dsb-action{border:1px solid var(--dsb-border);background:transparent;color:var(--dsb-dim);border-radius:8px;',
  'height:24px;padding:0 9px;font-size:11px;cursor:pointer;white-space:nowrap}',
  '.dsb-action:hover{color:var(--dsb-text);border-color:var(--dsb-border-strong)}',
  '.dsb-action[aria-pressed="true"]{color:var(--dsb-accent);border-color:var(--dsb-accent)}',
  '.dsb-action[hidden]{display:none}',

  '.dsb-scroll{overflow:auto;max-height:min(58vh,520px);background:var(--dsb-base)}',
  '.dsb-grid{min-width:max-content;font-family:var(--dsb-mono);font-size:12px;line-height:1.4}',
  // A column width is measured, not negotiated: padding and borders stay inside
  // the number the reader dragged, and header and body land on the same edge.
  '.dsb-grid,.dsb-grid *{box-sizing:border-box}',

  '.dsb-grid-head{display:flex;position:sticky;top:0;z-index:3;align-items:stretch;',
  'background:var(--dsb-base);background-image:linear-gradient(var(--dsb-tint-strong),var(--dsb-tint-strong));',
  'border-bottom:1px solid var(--dsb-border-strong)}',

  '.dsb-grid-row{display:flex;align-items:stretch;border-bottom:1px solid var(--dsb-border);background:var(--dsb-base)}',
  '.dsb-grid-row:last-child{border-bottom:0}',
  '.dsb-grid-row:hover{background-image:linear-gradient(var(--dsb-tint),var(--dsb-tint))}',

  '.dsb-rowno{flex:none;width:46px;min-width:46px;padding:4px 8px;text-align:right;color:var(--dsb-dim);',
  'font-size:11px;user-select:none;position:sticky;left:0;z-index:2;background:inherit;',
  'border-right:1px solid var(--dsb-border)}',
  '.dsb-corner{border-right:1px solid var(--dsb-border);height:auto}',

  '.dsb-th{position:relative;flex:none;display:flex;align-items:stretch;',
  'border-right:1px solid var(--dsb-border);min-width:0}',
  '.dsb-th-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px;justify-content:center;',
  'padding:5px 10px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;',
  'border-radius:0}',
  '.dsb-th-main:hover{background:var(--dsb-tint)}',
  '.dsb-th-top{display:flex;align-items:center;gap:4px;min-width:0}',
  '.dsb-th-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dsb-th-key{flex:none;padding:0 4px;border-radius:4px;background:var(--dsb-accent);color:#fff;',
  'font-size:9px;font-weight:700;line-height:14px;font-family:var(--dsw-font-family,system-ui)}',
  '.dsb-th-sort,.dsb-th-filter{flex:none;color:var(--dsb-accent);font-size:10px;line-height:1}',
  '.dsb-th-type,.dsb-th-comment{display:block;font-size:10.5px;font-weight:400;line-height:13px;',
  'color:var(--dsb-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
  'font-family:var(--dsw-font-family,system-ui)}',
  '.dsb-th-comment{font-style:italic}',

  '.dsb-th-grip{position:absolute;top:0;right:0;bottom:0;width:8px;cursor:col-resize;z-index:4}',
  '.dsb-th-grip::after{content:"";position:absolute;top:0;bottom:0;right:1px;width:2px;background:transparent}',
  '.dsb-th:hover .dsb-th-grip::after{background:var(--dsb-border-strong)}',
  '.dsb-th-grip:active::after{background:var(--dsb-accent)}',
  '.dsb-grid-head .dsb-th:last-child{border-right:0}',
  '.dsb-grid-head .dsb-th:last-child .dsb-th-grip{display:none}',

  '.dsb-cell{flex:none;min-width:0;padding:4px 10px;border-right:1px solid var(--dsb-border);',
  'overflow:hidden;text-overflow:ellipsis;white-space:pre;cursor:default}',
  '.dsb-cell:last-child{border-right:0}',
  '.dsb-cell[data-align="right"]{text-align:right}',
  '.dsb-cell[data-selected="true"]{outline:2px solid var(--dsb-accent);outline-offset:-2px;',
  'background-image:linear-gradient(var(--dsb-tint),var(--dsb-tint))}',
  '.dsb-null{color:var(--dsb-dim);font-style:italic}',

  '.dsb-empty{padding:14px 10px;color:var(--dsb-dim)}',
  '.dsb-pre{margin:0;padding:10px;max-height:min(58vh,520px);overflow:auto;',
  'font-family:var(--dsb-mono);font-size:12px;white-space:pre}',

  '.dsb-notice{display:flex;gap:10px;padding:7px 10px;border-top:1px solid var(--dsb-border);',
  'color:var(--dsb-dim);flex-wrap:wrap;background:var(--dsb-base)}',
  '.dsb-notice[data-tone="error"]{color:var(--dsb-danger)}',
  '.dsb-notice strong{color:inherit}',

  '.dsb-pop{position:fixed;z-index:80;min-width:200px;max-width:360px;border-radius:10px;',
  'border:1px solid var(--dsb-border-strong);background:var(--dsw-alias-bg-overlay,#fff);',
  'box-shadow:0 12px 32px rgba(0,0,0,.18);font-family:var(--dsw-font-family,system-ui);font-size:11px;',
  'color:var(--dsb-text);overflow:auto}',
  '.dsb-pop-detail{max-width:min(560px,80vw);padding:10px}',
  '.dsb-detail header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:6px;',
  'color:var(--dsb-dim);font-size:11px}',
  '.dsb-detail-actions{display:inline-flex;gap:4px;flex:none}',
  '.dsb-detail-value{font-family:var(--dsb-mono);font-size:12px;white-space:pre-wrap;word-break:break-all;',
  'max-height:40vh;overflow:auto}',
  '.dsb-detail-value[data-null="true"]{color:var(--dsb-dim);font-style:italic}',

  '.dsb-menu{padding:8px 9px}',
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
