import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  DMS_ORDER_MAX_TEXT_SQL_BYTES,
  estimateInsertAffectRows,
  extractOrderCommentHint,
  validateCreateOrderInput,
} from '../domain/dms-order.js'
import type {
  DmsOrderCheckItem,
  DmsOrderCheckStatus,
  DmsOrderMetadata,
  DmsOrderSubmitConfirmInfo,
  DmsOrderSummary,
  DmsOrderUser,
} from '../domain/dms-order.js'
import { isProdEnvType } from '../domain/dms-target.js'
import type { ConnectionTarget } from '../domain/result-set.js'
import {
  closeDmsOrder,
  createDmsOrder,
  fetchDmsOrderConfirmInfo,
  fetchDmsOrderDetail,
  fetchDmsOrderMeta,
  modifyDmsOrderRows,
  modifyDmsOrderSql,
  searchDmsOrderUsers,
  submitDmsOrderApproval,
} from './api.js'
import { fill, failureDetail, failureHeadline, type CopyKey } from './i18n.js'

/** Active step shown inside the DMS data change order dialog. */
export type OrderDialogPhase = 'form' | 'precheck' | 'submitted'

/** Polling interval while DMS runs asynchronous SQL precheck tasks. */
const PRECHECK_POLL_MS = 1500
/** Debounce window for remote DMS user search. */
const USER_SEARCH_DEBOUNCE_MS = 280

/** Map a DMS order status code into localized badge text and visual tone. */
export function orderStatusMeta(
  d: Record<CopyKey, string>,
  order: DmsOrderSummary,
): { readonly text: string; readonly tone: 'neutral' | 'warn' | 'ok' | 'info' } {
  const code = order.statusCode.toLowerCase()
  if (code === 'new' || code === 'draft') return { text: d.orderStatusNew, tone: 'info' }
  if (code === 'closed' || code === 'canceled' || code === 'cancelled') return { text: d.orderStatusClosed, tone: 'neutral' }
  if (code === 'success' || code === 'finish' || code === 'finished') return { text: d.orderStatusSuccess, tone: 'ok' }
  if (code === 'fail' || code === 'failed' || code === 'reject' || code === 'rejected') return { text: d.orderStatusFailed, tone: 'warn' }
  if (code === 'toaudit' || code === 'approving' || code === 'waiting' || code === 'processing') {
    return { text: order.workflowStatusDesc || order.statusDesc || d.orderStatusApproving, tone: 'info' }
  }
  return { text: order.statusDesc || order.statusCode, tone: 'neutral' }
}

function checkStatusMeta(
  d: Record<CopyKey, string>,
  status: DmsOrderCheckStatus,
): { readonly text: string; readonly tone: 'neutral' | 'warn' | 'ok' | 'info' } {
  switch (status) {
    case 'PASS': return { text: d.orderCheckPass, tone: 'ok' }
    case 'FAIL': return { text: d.orderCheckFail, tone: 'warn' }
    case 'WARN': return { text: d.orderCheckWarn, tone: 'warn' }
    case 'RUNNING': return { text: d.orderCheckRunning, tone: 'info' }
    case 'UNKNOWN': return { text: d.orderCheckUnknown, tone: 'neutral' }
  }
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

function formatError(d: Record<CopyKey, string>, code: string, detail: string, maxStatements: number): string {
  const head = failureHeadline(d, code)
  if (code === 'auth-required') return head
  const body = failureDetail(d, code, detail, maxStatements)
  return body ? head + ': ' + body : head
}

function phaseForOrder(order: DmsOrderSummary | null): OrderDialogPhase {
  if (order === null) return 'form'
  const code = order.statusCode.toLowerCase()
  return code === 'new' || code === 'draft' ? 'precheck' : 'submitted'
}

/** Pure, SSR-safe props for {@link OrderDialogContent}. */
export interface OrderDialogContentProps {
  readonly copy: Record<CopyKey, string>
  readonly phase: OrderDialogPhase
  readonly connectionName: string
  readonly database: string
  readonly isProd: boolean
  readonly sql: string
  readonly rollbackSql: string
  readonly showRollback: boolean
  readonly classify: string
  readonly execMode: string
  readonly comment: string
  readonly estimateRows: string
  readonly metadata: DmsOrderMetadata | null
  readonly loadingMeta: boolean
  readonly userQuery: string
  readonly userResults: readonly DmsOrderUser[]
  readonly recentUsers: readonly DmsOrderUser[]
  readonly selectedUsers: readonly DmsOrderUser[]
  readonly searchingUsers: boolean
  readonly order: DmsOrderSummary | null
  readonly confirmInfo: DmsOrderSubmitConfirmInfo | null
  readonly editingSql: boolean
  readonly revisedSql: string
  readonly confirmingClose: boolean
  readonly busyAction: string | null
  readonly error: string | null
  readonly copiedOrderId: boolean
  readonly canCreate: boolean
  onSqlChange(value: string): void
  onRollbackSqlChange(value: string): void
  onToggleRollback(): void
  onClassifyChange(value: string): void
  onExecModeChange(value: string): void
  onCommentChange(value: string): void
  onEstimateRowsChange(value: string): void
  onUserQueryChange(value: string): void
  onAddUser(user: DmsOrderUser): void
  onRemoveUser(userId: number): void
  onCreate(): void
  onRefresh(): void
  onSyncRows(): void
  onToggleEditSql(open: boolean): void
  onRevisedSqlChange(value: string): void
  onSubmitRevisedSql(): void
  onToggleConfirmClose(open: boolean): void
  onConfirmClose(): void
  onSubmitApproval(): void
  onCopyOrderId(): void
  onClose(): void
}

/** Render the DMS data change order modal dialog content without portal or timers. */
export function OrderDialogContent(p: OrderDialogContentProps) {
  const d = p.copy
  const titleId = useId()
  const detectedRows = p.phase === 'form' ? estimateInsertAffectRows(p.sql) : null
  const sqlTooLarge = p.phase === 'form' && utf8ByteLength(p.sql) > DMS_ORDER_MAX_TEXT_SQL_BYTES
  const rowMismatch = p.order !== null
    && p.order.precheckFinished
    && p.order.actualAffectRows !== null
    && p.order.estimateAffectRows !== null
    && p.order.actualAffectRows !== p.order.estimateAffectRows
  const status = p.order === null ? null : orderStatusMeta(d, p.order)
  const selectedIds = new Set(p.selectedUsers.map(user => user.id))
  const availableUsers = (p.userQuery.trim().length > 0 ? p.userResults : p.recentUsers)
    .filter(user => !selectedIds.has(user.id))
  const busy = p.busyAction !== null

  return (
    <div className="dsb-order-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}
      onClick={event => { event.stopPropagation() }}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          p.onClose()
        }
      }}>
      <header className="dsb-order-head">
        <strong id={titleId}>{d.orderDialogTitle}</strong>
        <button type="button" className="dsb-action" onClick={p.onClose}>{d.close}</button>
      </header>

      <div className="dsb-order-body">
        <div className="dsb-order-target">
          <span className="dsb-order-label">{d.orderTargetDb}</span>
          <span>{p.connectionName}</span>
          <span>/</span>
          <code>{p.database}</code>
          {p.isProd ? <span className="dsb-db-env-badge">{d.envProd}</span> : null}
        </div>

        {p.error !== null ? <div className="dsb-order-error" role="alert">{p.error}</div> : null}

        {p.phase === 'form' ? (
          <>
            <div className="dsb-order-field">
              <div className="dsb-order-field-head">
                <label className="dsb-order-label" htmlFor={titleId + '-sql'}>{d.orderSql}</label>
                <span className="dsb-order-hint">{d.orderMultiStatementHint}</span>
              </div>
              <textarea id={titleId + '-sql'} className="dsb-order-textarea" value={p.sql}
                disabled={busy} spellCheck={false}
                onChange={event => { p.onSqlChange(event.currentTarget.value) }} />
              {sqlTooLarge ? <span className="dsb-order-error">{d.orderSqlTooLarge}</span> : null}
            </div>

            <div className="dsb-order-field">
              <div className="dsb-order-field-head">
                <button type="button" className="dsb-link-btn" onClick={p.onToggleRollback}>
                  {p.showRollback ? d.orderHideRollback : d.orderShowRollback}
                </button>
              </div>
              {p.showRollback ? (
                <textarea className="dsb-order-textarea" aria-label={d.orderRollbackSql}
                  placeholder={d.orderRollbackSql} value={p.rollbackSql} disabled={busy} spellCheck={false}
                  onChange={event => { p.onRollbackSqlChange(event.currentTarget.value) }} />
              ) : null}
            </div>

            {p.loadingMeta ? <div className="dsb-order-hint" role="status">{d.orderLoadingMeta}</div> : null}

            <div className="dsb-order-grid">
              <div className="dsb-order-field">
                <label className="dsb-order-label" htmlFor={titleId + '-classify'}>{d.orderClassify}</label>
                <select id={titleId + '-classify'} className="dsb-order-select" value={p.classify}
                  disabled={busy || p.loadingMeta || (p.metadata?.classifyList.length ?? 0) === 0}
                  onChange={event => { p.onClassifyChange(event.currentTarget.value) }}>
                  {(p.metadata?.classifyList ?? []).map(option => (
                    <option key={option.key} value={option.key}>{option.value}</option>
                  ))}
                </select>
              </div>

              <div className="dsb-order-field">
                <label className="dsb-order-label" htmlFor={titleId + '-exec-mode'}>{d.orderExecMode}</label>
                <select id={titleId + '-exec-mode'} className="dsb-order-select" value={p.execMode}
                  disabled={busy || p.loadingMeta || (p.metadata?.execModeList.length ?? 0) === 0}
                  onChange={event => { p.onExecModeChange(event.currentTarget.value) }}>
                  {(p.metadata?.execModeList ?? []).map(option => (
                    <option key={option.key} value={option.key}>{option.value}</option>
                  ))}
                </select>
              </div>

              <div className="dsb-order-field">
                <label className="dsb-order-label" htmlFor={titleId + '-rows'}>{d.orderEstimateRows}</label>
                <input id={titleId + '-rows'} type="number" min={1} step={1} className="dsb-order-input"
                  value={p.estimateRows} disabled={busy}
                  onChange={event => { p.onEstimateRowsChange(event.currentTarget.value) }} />
                {detectedRows !== null && String(detectedRows) !== p.estimateRows.trim() ? (
                  <button type="button" className="dsb-order-hint-btn" onClick={() => { p.onEstimateRowsChange(String(detectedRows)) }}>
                    {fill(d.orderEstimateHint, { count: String(detectedRows) })}
                  </button>
                ) : null}
              </div>
            </div>

            <div className="dsb-order-field">
              <label className="dsb-order-label" htmlFor={titleId + '-comment'}>{d.orderComment}</label>
              <textarea id={titleId + '-comment'} className="dsb-order-textarea dsb-order-textarea-sm"
                placeholder={d.orderCommentPlaceholder} value={p.comment} disabled={busy}
                onChange={event => { p.onCommentChange(event.currentTarget.value) }} />
            </div>

            <div className="dsb-order-field">
              <label className="dsb-order-label" htmlFor={titleId + '-users'}>{d.orderRelatedUsers}</label>
              {p.selectedUsers.length > 0 ? (
                <div className="dsb-order-user-chips">
                  {p.selectedUsers.map(user => (
                    <span key={user.id} className="dsb-order-user-chip">
                      <span>{user.nickName}</span>
                      <button type="button" aria-label={d.close + ' ' + user.nickName}
                        onClick={() => { p.onRemoveUser(user.id) }}>×</button>
                    </span>
                  ))}
                </div>
              ) : null}
              <input id={titleId + '-users'} type="search" className="dsb-order-input"
                placeholder={d.orderUserSearchPlaceholder} value={p.userQuery} disabled={busy}
                onChange={event => { p.onUserQueryChange(event.currentTarget.value) }} />
              {p.userQuery.trim().length === 0 && availableUsers.length > 0 ? (
                <span className="dsb-order-hint">{d.orderUserRecent}</span>
              ) : null}
              {availableUsers.length > 0 ? (
                <div className="dsb-order-user-list" role="listbox" aria-label={d.orderRelatedUsers}>
                  {availableUsers.map(user => (
                    <button key={user.id} type="button" className="dsb-order-user-option"
                      onClick={() => { p.onAddUser(user) }}>
                      <span>{user.nickName}</span>
                      {user.loginName ? <small>{user.loginName}</small> : null}
                    </button>
                  ))}
                </div>
              ) : p.userQuery.trim().length > 0 && !p.searchingUsers ? (
                <span className="dsb-order-hint">{d.orderUserNoMatches}</span>
              ) : null}
            </div>
          </>
        ) : p.order !== null ? (
          <>
            <div className="dsb-order-target">
              <span className="dsb-order-label">{d.orderIdLabel}</span>
              <code className="dsb-order-bar-id">#{p.order.orderId}</code>
              {status !== null ? <span className="dsb-order-status" data-tone={status.tone}>{status.text}</span> : null}
              <button type="button" className="dsb-link-btn" onClick={p.onCopyOrderId}>
                {p.copiedOrderId ? d.copied : d.copy}
              </button>
              <a className="dsb-order-link" href={p.order.detailUrl} target="_blank" rel="noopener noreferrer">
                {d.openInDms}
              </a>
            </div>

            {p.phase === 'precheck' ? (
              <>
                <div className="dsb-order-field-head">
                  <strong className="dsb-order-label">{d.orderPrecheckTitle}</strong>
                  <span className="dsb-order-status"
                    data-tone={!p.order.precheckFinished ? 'info' : p.order.precheckPassed ? 'ok' : 'warn'}>
                    {!p.order.precheckFinished
                      ? d.orderPrecheckPolling
                      : p.order.precheckPassed ? d.orderPrecheckPassed : d.orderPrecheckFailed}
                  </span>
                </div>

                {p.order.checks.length > 0 ? (
                  <ul className="dsb-order-checks">
                    {p.order.checks.map((item: DmsOrderCheckItem, index) => {
                      const checkMeta = checkStatusMeta(d, item.status)
                      return (
                        <li key={item.step + '-' + String(index)} className="dsb-order-check">
                          <div className="dsb-order-check-head">
                            <strong>{item.label || item.step}</strong>
                            <span className="dsb-order-status" data-tone={checkMeta.tone}>{checkMeta.text}</span>
                          </div>
                          {item.message ? <div className="dsb-order-check-msg">{item.message}</div> : null}
                        </li>
                      )
                    })}
                  </ul>
                ) : null}

                {rowMismatch ? (
                  <div className="dsb-order-notice" role="status">
                    <span>{fill(d.orderRowMismatch, {
                      estimate: String(p.order.estimateAffectRows),
                      actual: String(p.order.actualAffectRows),
                    })}</span>
                    <button type="button" className="dsb-action" disabled={busy} onClick={p.onSyncRows}>
                      {d.syncAffectRows}
                    </button>
                  </div>
                ) : null}

                {p.order.precheckFinished && !p.order.precheckPassed ? (
                  p.editingSql ? (
                    <div className="dsb-order-field">
                      <label className="dsb-order-label" htmlFor={titleId + '-revise'}>{d.orderSql}</label>
                      <textarea id={titleId + '-revise'} className="dsb-order-textarea"
                        value={p.revisedSql} disabled={busy} spellCheck={false}
                        onChange={event => { p.onRevisedSqlChange(event.currentTarget.value) }} />
                      <div className="dsb-order-field-head">
                        <button type="button" className="dsb-action" disabled={busy} onClick={() => { p.onToggleEditSql(false) }}>
                          {d.orderCloseNo}
                        </button>
                        <button type="button" className="dsb-order-primary"
                          disabled={busy || p.revisedSql.trim().length === 0} onClick={p.onSubmitRevisedSql}>
                          {d.orderRetryPrecheck}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <button type="button" className="dsb-action" disabled={busy} onClick={() => { p.onToggleEditSql(true) }}>
                        {d.orderModifySql}
                      </button>
                    </div>
                  )
                ) : null}

                {p.order.canSubmitApproval ? (
                  <div className="dsb-order-field">
                    <strong className="dsb-order-label">{d.orderApprovalSummary}</strong>
                    <div className="dsb-order-summary">
                      <div className="dsb-order-summary-item">
                        <span>{d.orderSummaryDbs}</span>
                        <strong>{p.confirmInfo ? String(p.confirmInfo.dbNum) : '—'}</strong>
                      </div>
                      <div className="dsb-order-summary-item">
                        <span>{d.orderSummarySqls}</span>
                        <strong>{p.confirmInfo ? String(p.confirmInfo.sqlNum) : '—'}</strong>
                      </div>
                      <div className="dsb-order-summary-item">
                        <span>{d.orderSummaryRows}</span>
                        <strong>{p.confirmInfo?.totalAffectRows !== null && p.confirmInfo?.totalAffectRows !== undefined
                          ? String(p.confirmInfo.totalAffectRows)
                          : p.order.actualAffectRows !== null ? String(p.order.actualAffectRows) : '—'}</strong>
                      </div>
                    </div>
                  </div>
                ) : null}

                {p.confirmingClose ? (
                  <div className="dsb-order-confirm-box" role="status">
                    <span>{d.orderCloseConfirm}</span>
                    <button type="button" className="dsb-order-danger" disabled={busy} onClick={p.onConfirmClose}>
                      {d.orderCloseYes}
                    </button>
                    <button type="button" className="dsb-action" disabled={busy} onClick={() => { p.onToggleConfirmClose(false) }}>
                      {d.orderCloseNo}
                    </button>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="dsb-order-summary">
                <div className="dsb-order-summary-item">
                  <span>{p.order.statusCode.toLowerCase() === 'closed' ? d.orderClosedTitle : d.orderSubmittedTitle}</span>
                  <strong>{status?.text ?? p.order.statusDesc}</strong>
                </div>
                <div className="dsb-order-summary-item">
                  <span>{d.orderSummaryRows}</span>
                  <strong>{p.order.actualAffectRows !== null ? String(p.order.actualAffectRows)
                    : p.order.estimateAffectRows !== null ? String(p.order.estimateAffectRows) : '—'}</strong>
                </div>
                <div className="dsb-order-summary-item">
                  <span>{d.orderIdLabel}</span>
                  <strong>#{p.order.orderId}</strong>
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>

      <footer className="dsb-order-foot">
        {p.phase === 'form' ? (
          <>
            <button type="button" className="dsb-action" disabled={busy} onClick={p.onClose}>{d.close}</button>
            <button type="button" className="dsb-order-primary" disabled={!p.canCreate || busy} onClick={p.onCreate}>
              {p.busyAction === 'create' ? d.orderCreating : d.createOrderAndPrecheck}
            </button>
          </>
        ) : p.phase === 'precheck' && p.order !== null ? (
          <>
            {!p.confirmingClose ? (
              <button type="button" className="dsb-order-danger" disabled={busy} onClick={() => { p.onToggleConfirmClose(true) }}>
                {d.orderCloseDraft}
              </button>
            ) : null}
            <button type="button" className="dsb-action" disabled={busy} onClick={p.onRefresh}>
              {d.refreshOrderStatus}
            </button>
            {p.order.canSubmitApproval ? (
              <button type="button" className="dsb-order-primary" disabled={busy} onClick={p.onSubmitApproval}>
                {p.busyAction === 'submit' ? d.orderSubmitting : d.confirmSubmitApproval}
              </button>
            ) : null}
          </>
        ) : (
          <>
            <button type="button" className="dsb-action" disabled={busy} onClick={p.onRefresh}>
              {d.refreshOrderStatus}
            </button>
            {p.order !== null ? (
              <a className="dsb-order-link" href={p.order.detailUrl} target="_blank" rel="noopener noreferrer">
                {d.openInDms}
              </a>
            ) : null}
            <button type="button" className="dsb-order-primary" onClick={p.onClose}>{d.close}</button>
          </>
        )}
      </footer>
    </div>
  )
}

/** Props for the live portal-mounted {@link OrderDialog}. */
export interface OrderDialogProps {
  readonly copy: Record<CopyKey, string>
  readonly target: ConnectionTarget | undefined
  readonly connectionId: string
  readonly database: string
  readonly seedSql: string
  readonly maxStatements: number
  readonly initialOrder: DmsOrderSummary | null
  readonly lastClassify: string | null
  readonly recentUsers: readonly DmsOrderUser[]
  onSaveClassify(key: string): void
  onRememberUsers(users: readonly DmsOrderUser[]): void
  onOrderChange(order: DmsOrderSummary): void
  onClose(): void
}

/** Portal-mounted interactive dialog driving the 3-phase DMS data change order workflow. */
export function OrderDialog(props: OrderDialogProps) {
  const d = props.copy
  const [sql, setSql] = useState(props.seedSql)
  const [rollbackSql, setRollbackSql] = useState('')
  const [showRollback, setShowRollback] = useState(false)
  const [metadata, setMetadata] = useState<DmsOrderMetadata | null>(null)
  const [loadingMeta, setLoadingMeta] = useState(props.initialOrder === null)
  const [classify, setClassify] = useState('')
  const [execMode, setExecMode] = useState('')
  const [comment, setComment] = useState(() => extractOrderCommentHint(props.seedSql))
  const [estimateRows, setEstimateRows] = useState(() => {
    const guess = estimateInsertAffectRows(props.seedSql)
    return guess === null ? '' : String(guess)
  })
  const [userQuery, setUserQuery] = useState('')
  const [userResults, setUserResults] = useState<readonly DmsOrderUser[]>([])
  const [searchingUsers, setSearchingUsers] = useState(false)
  const [selectedUsers, setSelectedUsers] = useState<readonly DmsOrderUser[]>([])
  const [order, setOrder] = useState<DmsOrderSummary | null>(props.initialOrder)
  const [confirmInfo, setConfirmInfo] = useState<DmsOrderSubmitConfirmInfo | null>(null)
  const [editingSql, setEditingSql] = useState(false)
  const [revisedSql, setRevisedSql] = useState(props.seedSql)
  const [confirmingClose, setConfirmingClose] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copiedOrderId, setCopiedOrderId] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const onOrderChangeRef = useRef(props.onOrderChange)
  onOrderChangeRef.current = props.onOrderChange

  const phase = phaseForOrder(order)
  const isProd = isProdEnvType(props.target?.env)
  const connectionName = props.target?.name ?? props.connectionId

  const applyOrder = (next: DmsOrderSummary): void => {
    setOrder(next)
    onOrderChangeRef.current(next)
  }

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  // Load dynamic classify & execution-mode metadata when creating a new order.
  useEffect(() => {
    if (phase !== 'form') return
    const controller = new AbortController()
    setLoadingMeta(true)
    void fetchDmsOrderMeta(controller.signal)
      .then(payload => {
        if (controller.signal.aborted) return
        if (!payload.ok) {
          setError(formatError(d, payload.failure.code, payload.failure.detail, props.maxStatements))
          return
        }
        setMetadata(payload.metadata)
        const remembered = props.lastClassify
        const nextClassify = remembered !== null && payload.metadata.classifyList.some(item => item.key === remembered)
          ? remembered
          : payload.metadata.classifyList[0]?.key ?? ''
        setClassify(prev => prev || nextClassify)
        setExecMode(prev => prev || payload.metadata.execModeList[0]?.key || '')
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : d.orderActionFailed)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingMeta(false)
      })
    return () => { controller.abort() }
  }, [phase, d, props.lastClassify, props.maxStatements])

  // Debounced remote user search.
  useEffect(() => {
    if (phase !== 'form') return
    const trimmed = userQuery.trim()
    if (trimmed.length === 0) {
      setUserResults([])
      setSearchingUsers(false)
      return
    }
    const controller = new AbortController()
    setSearchingUsers(true)
    const timer = window.setTimeout(() => {
      void searchDmsOrderUsers(trimmed, controller.signal)
        .then(payload => {
          if (controller.signal.aborted) return
          if (payload.ok) setUserResults(payload.users)
        })
        .catch(() => {
          // Transient search errors leave the previous list intact.
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearchingUsers(false)
        })
    }, USER_SEARCH_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [phase, userQuery])

  // Poll precheck status while the draft order is still running checks.
  useEffect(() => {
    if (order === null || phase !== 'precheck' || order.precheckFinished) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void fetchDmsOrderDetail(order.orderId, controller.signal)
        .then(payload => {
          if (controller.signal.aborted) return
          if (payload.ok) applyOrder(payload.order)
          else setError(formatError(d, payload.failure.code, payload.failure.detail, props.maxStatements))
        })
        .catch(() => {
          // Keep polling on transient read hiccups.
        })
    }, PRECHECK_POLL_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [order, phase, d, props.maxStatements])

  // Load approval summary counts once precheck passes.
  useEffect(() => {
    if (order === null || !order.canSubmitApproval || phase !== 'precheck') return
    const controller = new AbortController()
    void fetchDmsOrderConfirmInfo(order.orderId, controller.signal)
      .then(payload => {
        if (!controller.signal.aborted && payload.ok) setConfirmInfo(payload.confirmInfo)
      })
      .catch(() => {
        // Summary stays optional; the submit button still works.
      })
    return () => { controller.abort() }
  }, [order?.orderId, order?.canSubmitApproval, order?.estimateAffectRows, phase])

  const parsedRows = Number(estimateRows.trim())
  const validationError = validateCreateOrderInput({
    connectionId: props.connectionId,
    database: props.database,
    sql,
    rollbackSql: showRollback && rollbackSql.trim().length > 0 ? rollbackSql : null,
    comment,
    classify,
    execMode,
    estimateAffectRows: Number.isInteger(parsedRows) ? parsedRows : 0,
    relatedUserIds: selectedUsers.map(user => user.id),
  })
  const canCreate = !loadingMeta && validationError === null

  const refreshOrder = async (targetOrderId: number): Promise<void> => {
    setBusyAction('refresh')
    setError(null)
    try {
      const payload = await fetchDmsOrderDetail(targetOrderId)
      if (!payload.ok) {
        setError(formatError(d, payload.failure.code, payload.failure.detail, props.maxStatements))
        return
      }
      applyOrder(payload.order)
    } catch (err) {
      setError(err instanceof Error ? err.message : d.orderActionFailed)
    } finally {
      setBusyAction(null)
    }
  }

  const handleCreate = async (): Promise<void> => {
    if (!canCreate || busyAction !== null) return
    setBusyAction('create')
    setError(null)
    try {
      const created = await createDmsOrder({
        connectionId: props.connectionId,
        database: props.database,
        sql,
        rollbackSql: showRollback && rollbackSql.trim().length > 0 ? rollbackSql : null,
        comment: comment.trim(),
        classify,
        execMode,
        estimateAffectRows: parsedRows,
        relatedUserIds: selectedUsers.map(user => user.id),
      })
      if (!created.ok) {
        setError(formatError(d, created.failure.code, created.failure.detail, props.maxStatements))
        return
      }
      props.onSaveClassify(classify)
      if (selectedUsers.length > 0) props.onRememberUsers(selectedUsers)
      const detail = await fetchDmsOrderDetail(created.orderId)
      if (detail.ok) {
        applyOrder(detail.order)
        setRevisedSql(sql)
      } else {
        applyOrder({
          orderId: created.orderId,
          statusCode: 'new',
          statusDesc: d.orderStatusNew,
          workflowStatusDesc: null,
          comment: comment.trim(),
          committer: null,
          gmtCreate: null,
          taskId: null,
          actualAffectRows: null,
          estimateAffectRows: parsedRows,
          execMode,
          detailUrl: created.detailUrl,
          checks: [],
          precheckFinished: false,
          precheckPassed: false,
          canSubmitApproval: false,
        })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : d.orderActionFailed)
    } finally {
      setBusyAction(null)
    }
  }

  const handleSyncRows = async (): Promise<void> => {
    if (order === null || order.actualAffectRows === null || busyAction !== null) return
    setBusyAction('sync-rows')
    setError(null)
    try {
      const res = await modifyDmsOrderRows({ orderId: order.orderId, estimateAffectRows: order.actualAffectRows })
      if (!res.ok) {
        setError(formatError(d, res.failure.code, res.failure.detail, props.maxStatements))
        return
      }
      const detail = await fetchDmsOrderDetail(order.orderId)
      if (detail.ok) applyOrder(detail.order)
    } catch (err) {
      setError(err instanceof Error ? err.message : d.orderActionFailed)
    } finally {
      setBusyAction(null)
    }
  }

  const handleSubmitRevisedSql = async (): Promise<void> => {
    if (order === null || revisedSql.trim().length === 0 || busyAction !== null) return
    setBusyAction('revise-sql')
    setError(null)
    try {
      const res = await modifyDmsOrderSql({ orderId: order.orderId, sql: revisedSql })
      if (!res.ok) {
        setError(formatError(d, res.failure.code, res.failure.detail, props.maxStatements))
        return
      }
      setEditingSql(false)
      setConfirmInfo(null)
      const detail = await fetchDmsOrderDetail(order.orderId)
      if (detail.ok) applyOrder(detail.order)
    } catch (err) {
      setError(err instanceof Error ? err.message : d.orderActionFailed)
    } finally {
      setBusyAction(null)
    }
  }

  const handleConfirmClose = async (): Promise<void> => {
    if (order === null || busyAction !== null) return
    setBusyAction('close')
    setError(null)
    try {
      const res = await closeDmsOrder({ orderId: order.orderId, message: d.orderCloseDraft })
      if (!res.ok) {
        setError(formatError(d, res.failure.code, res.failure.detail, props.maxStatements))
        return
      }
      setConfirmingClose(false)
      const detail = await fetchDmsOrderDetail(order.orderId)
      if (detail.ok) applyOrder(detail.order)
      else applyOrder({ ...order, statusCode: 'closed', statusDesc: d.orderStatusClosed, canSubmitApproval: false })
    } catch (err) {
      setError(err instanceof Error ? err.message : d.orderActionFailed)
    } finally {
      setBusyAction(null)
    }
  }

  const handleSubmitApproval = async (): Promise<void> => {
    if (order === null || busyAction !== null) return
    setBusyAction('submit')
    setError(null)
    try {
      const res = await submitDmsOrderApproval(order.orderId)
      if (!res.ok) {
        setError(formatError(d, res.failure.code, res.failure.detail, props.maxStatements))
        return
      }
      const detail = await fetchDmsOrderDetail(order.orderId)
      if (detail.ok) applyOrder(detail.order)
      else applyOrder({ ...order, statusCode: 'toaudit', statusDesc: d.orderStatusApproving, canSubmitApproval: false })
    } catch (err) {
      setError(err instanceof Error ? err.message : d.orderActionFailed)
    } finally {
      setBusyAction(null)
    }
  }

  const handleCopyOrderId = (): void => {
    if (order === null) return
    void navigator.clipboard?.writeText(String(order.orderId))
      .then(() => {
        setCopiedOrderId(true)
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => { setCopiedOrderId(false) }, 1600)
      })
      .catch(() => {})
  }

  return createPortal(
    <div className="dsb-root dsb-order-backdrop" onClick={props.onClose}>
      <OrderDialogContent
        copy={d}
        phase={phase}
        connectionName={connectionName}
        database={props.database}
        isProd={isProd}
        sql={sql}
        rollbackSql={rollbackSql}
        showRollback={showRollback}
        classify={classify}
        execMode={execMode}
        comment={comment}
        estimateRows={estimateRows}
        metadata={metadata}
        loadingMeta={loadingMeta}
        userQuery={userQuery}
        userResults={userResults}
        recentUsers={props.recentUsers}
        selectedUsers={selectedUsers}
        searchingUsers={searchingUsers}
        order={order}
        confirmInfo={confirmInfo}
        editingSql={editingSql}
        revisedSql={revisedSql}
        confirmingClose={confirmingClose}
        busyAction={busyAction}
        error={error}
        copiedOrderId={copiedOrderId}
        canCreate={canCreate}
        onSqlChange={setSql}
        onRollbackSqlChange={setRollbackSql}
        onToggleRollback={() => { setShowRollback(prev => !prev) }}
        onClassifyChange={setClassify}
        onExecModeChange={setExecMode}
        onCommentChange={setComment}
        onEstimateRowsChange={setEstimateRows}
        onUserQueryChange={setUserQuery}
        onAddUser={user => {
          setSelectedUsers(prev => prev.some(item => item.id === user.id) ? prev : [...prev, user])
          setUserQuery('')
          setUserResults([])
        }}
        onRemoveUser={userId => {
          setSelectedUsers(prev => prev.filter(item => item.id !== userId))
        }}
        onCreate={() => { void handleCreate() }}
        onRefresh={() => { if (order !== null) void refreshOrder(order.orderId) }}
        onSyncRows={() => { void handleSyncRows() }}
        onToggleEditSql={setEditingSql}
        onRevisedSqlChange={setRevisedSql}
        onSubmitRevisedSql={() => { void handleSubmitRevisedSql() }}
        onToggleConfirmClose={setConfirmingClose}
        onConfirmClose={() => { void handleConfirmClose() }}
        onSubmitApproval={() => { void handleSubmitApproval() }}
        onCopyOrderId={handleCopyOrderId}
        onClose={props.onClose}
      />
    </div>,
    document.body,
  )
}
