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
  '--dsb-secondary:var(--dsw-alias-label-secondary,#555b68);',
  '--dsb-dim:var(--dsw-alias-label-tertiary,#7b7f8a);',
  '--dsb-base:var(--dsw-alias-bg-base,#fff);',
  '--dsb-tint:rgba(128,132,142,.07);',
  '--dsb-tint-strong:rgba(128,132,142,.13);',
  '--dsb-accent:var(--dsw-alias-brand-primary,#4d6bfe);',
  '--dsb-danger:var(--dsw-alias-label-danger,#d5484b);',
  '--dsb-radius:var(--dsw-radius-lg,10px);',
  '--dsb-mono:var(--dsw-font-markdown-code-block,ui-monospace,SFMono-Regular,Menlo,monospace);',
  'font-size:12px;color:var(--dsb-text)}',

  '.dsb-card-body{min-width:0;max-width:100%}',
  '.dsb-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:6px 0 0;padding:6px 8px;',
  'border:1px solid var(--dsb-border);border-radius:var(--dsb-radius)}',
  '.dsb-bar>*{flex:0 0 auto;max-width:100%}',
  '.dsb-result-actions,.dsb-result-summary{display:flex;align-items:center;gap:8px;min-width:0}',
  '.dsb-root button:focus-visible,.dsb-root select:focus-visible{outline:2px solid var(--dsb-accent);outline-offset:1px}',
  '.dsb-run{display:inline-flex;align-items:center;gap:6px;min-height:26px;padding:0 10px;border-radius:6px;',
  'border:1px solid transparent;background:var(--dsb-accent);color:var(--dsw-alias-label-on-brand-primary,#fff);font:inherit;font-weight:600;cursor:pointer;white-space:nowrap}',
  '.dsb-run:hover:not(:disabled){filter:brightness(1.1)}',
  '.dsb-run:disabled,.dsb-select:disabled{opacity:.58;cursor:default}',
  '.dsb-run[data-busy="true"]{background:transparent;color:var(--dsb-danger);border-color:var(--dsb-border-strong)}',
  '.dsb-select{height:26px;min-width:0;max-width:min(156px,100%);padding:0 6px;border-radius:6px;cursor:pointer;',
  'border:1px solid var(--dsb-border);background:var(--dsb-base);color:var(--dsb-text);font:inherit;text-overflow:ellipsis}',
  '.dsb-db-picker{min-width:0;font:inherit}',
  '.dsb-db-trigger{display:inline-flex;align-items:center;gap:6px;vertical-align:middle}',
  '.dsb-db-trigger span{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
  '.dsb-db-trigger svg{flex:none}',
  '.dsb-db-panel{box-sizing:border-box;width:min(280px,calc(100vw - 24px));max-height:min(300px,60dvh);',
  'padding:6px;font:inherit;font-size:12px;color:var(--dsb-text);border:1px solid var(--dsb-border);border-radius:var(--dsb-radius);',
  'background:var(--dsw-alias-bg-overlay,var(--dsb-base));box-shadow:0 8px 28px rgba(0,0,0,.16)}',
  '.dsb-db-panel:popover-open{display:flex;flex-direction:column;gap:4px}',
  '@supports (position-area:block-end){.dsb-db-panel{inset:auto;margin:4px;position-area:block-end span-inline-end;',
  'position-try-fallbacks:flip-block,flip-inline,flip-block flip-inline;justify-self:start;align-self:start}}',
  '.dsb-db-search{box-sizing:border-box;width:100%;flex:none;padding:5px 8px;font:inherit;color:inherit;background:var(--dsb-base);border:1px solid var(--dsb-border);border-radius:6px}',
  '.dsb-db-search:focus-visible{outline:2px solid var(--dsb-accent);outline-offset:-1px}',
  '.dsb-db-list{min-height:0;overflow:auto;overscroll-behavior:contain}',
  '.dsb-db-option{padding:5px 6px;border-radius:4px;cursor:pointer;overflow-wrap:anywhere}',
  '.dsb-db-option>span{display:inline-block;width:16px;color:var(--dsb-accent)}',
  '.dsb-db-option[data-active="true"]{background:var(--dsb-tint-strong)}',
  '@media(hover:hover){.dsb-db-option:hover{background:var(--dsb-tint-strong)}}',
  '.dsb-db-empty{padding:6px 8px;color:var(--dsb-secondary)}',
  '.dsb-chip{color:var(--dsb-secondary);font-size:11px;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}',
  '.dsb-chip[data-tone="warn"],.dsb-copy-feedback[data-tone="error"]{color:var(--dsb-danger)}',
  '.dsb-spacer{flex:1 1 auto;min-width:0}',
  '.md-code-block[data-dsb-editing="true"]{display:none !important}',
  '.dsb-bar .dsb-edit{position:relative;height:26px}',
  '.dsb-edit[data-modified="true"]::after{content:"";position:absolute;top:-2px;right:-2px;width:6px;height:6px;border-radius:50%;background:var(--dsb-accent)}',
  '.dsb-editor{margin:16px 0 0;border-radius:var(--dsb-radius);border:1px solid var(--dsb-border);',
  'background:var(--dsw-alias-markdown-code-block,var(--dsb-base))}',
  '.dsb-editor[hidden],.dsb-result[hidden]{display:none}',
  '.dsb-editor:focus-within{border-color:var(--dsb-accent)}',
  '.dsb-editor-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:4px 8px 4px 12px;',
  'background:var(--dsw-alias-markdown-code-block-banner,var(--dsb-tint));border-bottom:1px solid var(--dsb-border);',
  'border-top-left-radius:inherit;border-top-right-radius:inherit;font:11px/18px var(--dsw-font-family,system-ui)}',
  '.dsb-editor-lang{font-family:var(--dsb-mono);color:var(--dsb-text)}',
  '.dsb-editor-badge{color:var(--dsb-accent);font-weight:600}',
  '.dsb-shortcuts{color:var(--dsb-secondary)}',
  '.dsb-editor-cm{border-bottom-left-radius:inherit;border-bottom-right-radius:inherit}',
  '.dsb-editor-catalog-hint{border-top:1px solid var(--dsb-border);padding:6px 12px;color:var(--dsb-secondary)}',
  '.dsb-result{margin:6px 0 0;border:1px solid var(--dsb-border);border-radius:var(--dsb-radius);overflow:hidden;background:var(--dsb-base)}',
  '.dsb-head{display:flex;align-items:center;gap:8px;padding:6px 8px;color:var(--dsb-secondary);',
  'font-size:11px;flex-wrap:wrap;background:var(--dsw-alias-bg-layer-1,var(--dsb-base))}',
  '.dsb-result[data-state="ok"] .dsb-head{border-bottom:1px solid var(--dsb-border)}',
  '.dsb-head strong{color:var(--dsb-text);font-size:12px;font-weight:600}',
  '.dsb-result-summary{flex-wrap:wrap;font-variant-numeric:tabular-nums}',
  '.dsb-result-actions{flex-wrap:wrap}',
  '.dsb-copy-feedback:empty{display:none}',
  '.dsb-spinner{width:12px;height:12px;box-sizing:border-box;border:2px solid var(--dsb-border-strong);border-top-color:var(--dsb-accent);border-radius:50%;animation:dsb-spin .65s linear infinite}',
  '@keyframes dsb-spin{to{transform:rotate(360deg)}}',
  '@media(prefers-reduced-motion:reduce){.dsb-spinner{animation:none}}',
  '.dsb-tabs,.dsb-copy-group{display:inline-flex;align-items:stretch;flex-wrap:nowrap;min-width:0}',
  '.dsb-tabs{border:1px solid var(--dsb-border);border-radius:6px;padding:1px;gap:2px}',
  '.dsb-tabs button{min-height:22px;border:0;border-radius:4px;background:transparent;color:var(--dsb-secondary);font:inherit;padding:0 8px;cursor:pointer;white-space:nowrap}',
  '.dsb-tabs button:hover{background:var(--dsb-tint)}',
  '.dsb-tabs button[aria-pressed="true"]{background:var(--dsb-tint-strong);color:var(--dsb-text);font-weight:600}',
  '.dsb-copy-group .dsb-action{height:26px;border-start-end-radius:0;border-end-end-radius:0}',
  '.dsb-copy-group .dsb-select{height:26px;max-width:min(126px,100%);border-inline-start:0;border-start-start-radius:0;border-end-start-radius:0}',
  '.dsb-action{border:1px solid var(--dsb-border);background:transparent;color:var(--dsb-secondary);border-radius:6px;',
  'height:24px;padding:0 8px;font-size:11px;cursor:pointer;white-space:nowrap}',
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
