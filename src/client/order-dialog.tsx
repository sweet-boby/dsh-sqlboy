import { useEffect, useId, useRef, useState } from 'react'
import {
  DMS_ORDER_MAX_TEXT_SQL_BYTES,
  estimateInsertAffectRows,
  extractOrderCommentHint,
  validateCreateOrderInput,
} from '../domain/dms-order.js'
import type {
  DmsOrderAuditNodeStatus,
  DmsOrderCheckItem,
  DmsOrderCheckStatus,
  DmsOrderListItem,
  DmsOrderListPage,
  DmsOrderMetadata,
  DmsOrderStatusFilter,
  DmsOrderSubmitConfirmInfo,
  DmsOrderSummary,
  DmsOrderUser,
} from '../domain/dms-order.js'
import { isProdEnvType } from '../domain/dms-target.js'
import type { ConnectionTarget } from '../domain/result-set.js'
import { classifySql } from '../domain/statement.js'
import {
  closeDmsOrder,
  createDmsOrder,
  fetchDmsOrderConfirmInfo,
  fetchDmsOrderDetail,
  fetchDmsOrderList,
  fetchDmsOrderMeta,
  modifyDmsOrderRows,
  modifyDmsOrderSql,
  searchDmsOrderUsers,
  submitDmsOrderApproval,
} from './api.js'
import { fill, failureDetail, failureHeadline, type CopyKey } from './i18n.js'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Badge,
  Button,
  Check,
  ChevronDown,
  Copy,
  Database,
  DialogShell,
  ExternalLink,
  Field,
  ICON_STROKE,
  IconButton,
  ModalDialog,
  NumberStepper,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  SearchInput,
  SegmentedControl,
  Select,
  ShieldCheck,
  Spinner,
  SqlCodeEditor,
  TextArea,
  WrapText,
  X,
  type BadgeTone,
} from './ui/index.js'

/** Active step shown inside the DMS data change order dialog. */
export type OrderDialogPhase = 'form' | 'precheck' | 'submitted'

/** Active top-level tab inside the DMS order dialog. */
export type OrderDialogTab = 'create' | 'mine'

/** Polling interval while DMS runs asynchronous SQL precheck tasks. */
const PRECHECK_POLL_MS = 1500
/** Debounce window for remote DMS user search. */
const USER_SEARCH_DEBOUNCE_MS = 280
/** Page size used when browsing submitted DMS orders. */
const ORDER_LIST_PAGE_SIZE = 15

/** Map a DMS status code into localized badge text and visual tone. */
function mapStatusCode(
  d: Record<CopyKey, string>,
  statusCode: string,
  statusDesc: string,
  workflowStatusDesc: string | null,
): { readonly text: string; readonly tone: BadgeTone } {
  const code = statusCode.toLowerCase()
  if (code === 'new' || code === 'draft') return { text: d.orderStatusNew, tone: 'info' }
  if (code === 'closed' || code === 'canceled' || code === 'cancelled') return { text: d.orderStatusClosed, tone: 'neutral' }
  if (code === 'success' || code === 'finish' || code === 'finished') return { text: d.orderStatusSuccess, tone: 'ok' }
  if (code === 'fail' || code === 'failed' || code === 'reject' || code === 'rejected') return { text: d.orderStatusFailed, tone: 'danger' }
  if (code === 'toaudit' || code === 'approving' || code === 'waiting' || code === 'processing') {
    return { text: workflowStatusDesc || statusDesc || d.orderStatusApproving, tone: 'info' }
  }
  return { text: statusDesc || statusCode, tone: 'neutral' }
}

/** Map a DMS order summary into localized badge text and visual tone. */
export function orderStatusMeta(
  d: Record<CopyKey, string>,
  order: DmsOrderSummary,
): { readonly text: string; readonly tone: BadgeTone } {
  const real = order.realStatus?.toLowerCase() ?? ''
  const wfCode = order.workflowStatusCode?.toUpperCase() ?? ''
  if (real === 'reject' || real === 'rejected' || wfCode === 'REJECT' || wfCode === 'REJECTED') {
    return { text: d.orderStatusRejected, tone: 'danger' }
  }
  if (real === 'fail' || real === 'failed' || wfCode === 'FAIL' || wfCode === 'FAILED') {
    return { text: d.orderStatusFailed, tone: 'danger' }
  }
  if (real === 'success' || real === 'finish' || real === 'finished') {
    return { text: d.orderStatusSuccess, tone: 'ok' }
  }
  if (real === 'cancel' || real === 'canceled' || real === 'cancelled') {
    return { text: d.orderStatusCancelled, tone: 'neutral' }
  }
  return mapStatusCode(d, order.statusCode, order.statusDesc, order.workflowStatusDesc)
}

function isRejectedOrFailedOrder(order: DmsOrderSummary): boolean {
  const real = order.realStatus?.toLowerCase() ?? ''
  const wfCode = order.workflowStatusCode?.toUpperCase() ?? ''
  const code = order.statusCode.toLowerCase()
  return real === 'reject'
    || real === 'rejected'
    || real === 'fail'
    || real === 'failed'
    || wfCode === 'REJECT'
    || wfCode === 'REJECTED'
    || wfCode === 'FAIL'
    || wfCode === 'FAILED'
    || code === 'reject'
    || code === 'rejected'
    || code === 'fail'
    || code === 'failed'
}

function riskLevelMeta(
  d: Record<CopyKey, string>,
  riskLevel: string,
): { readonly text: string; readonly tone: BadgeTone } {
  const lower = riskLevel.trim().toLowerCase()
  if (lower === 'high' || lower === 'critical') return { text: d.orderRiskHigh, tone: 'danger' }
  if (lower === 'medium' || lower === 'mid' || lower === 'middle') return { text: d.orderRiskMedium, tone: 'warn' }
  if (lower === 'low') return { text: d.orderRiskLow, tone: 'ok' }
  return { text: riskLevel, tone: 'neutral' }
}

function auditNodeStatusMeta(
  d: Record<CopyKey, string>,
  status: DmsOrderAuditNodeStatus,
): { readonly text: string; readonly tone: BadgeTone } {
  switch (status) {
    case 'PASS': return { text: d.orderAuditApproved, tone: 'ok' }
    case 'FAIL': return { text: d.orderAuditRejected, tone: 'danger' }
    case 'PENDING': return { text: d.orderAuditPending, tone: 'info' }
    case 'UNKNOWN': return { text: d.orderCheckUnknown, tone: 'neutral' }
  }
}

function AuditNodeGlyph({ status }: { readonly status: DmsOrderAuditNodeStatus }) {
  if (status === 'PENDING') return <Spinner />
  if (status === 'PASS') {
    return (
      <span className="dsb-order-check-glyph" data-tone="ok">
        <Check size={11} strokeWidth={2.4} aria-hidden="true" />
      </span>
    )
  }
  if (status === 'FAIL') {
    return (
      <span className="dsb-order-check-glyph" data-tone="fail">
        <X size={11} strokeWidth={2.2} aria-hidden="true" />
      </span>
    )
  }
  return <span className="dsb-order-check-glyph" data-tone="neutral">•</span>
}

function checkStatusMeta(
  d: Record<CopyKey, string>,
  status: DmsOrderCheckStatus,
): { readonly text: string; readonly tone: BadgeTone } {
  switch (status) {
    case 'PASS': return { text: d.orderCheckPass, tone: 'ok' }
    case 'FAIL': return { text: d.orderCheckFail, tone: 'danger' }
    case 'WARN': return { text: d.orderCheckWarn, tone: 'warn' }
    case 'RUNNING': return { text: d.orderCheckRunning, tone: 'info' }
    case 'UNKNOWN': return { text: d.orderCheckUnknown, tone: 'neutral' }
  }
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return String(bytes) + ' B'
  return (bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0) + ' KB'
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

function firstInitial(name: string): string {
  const trimmed = name.trim()
  return trimmed.length > 0 ? trimmed.slice(0, 1).toUpperCase() : '?'
}

function pluginTypeTag(pluginType: string): string {
  const upper = pluginType.trim().toUpperCase()
  if (upper === 'PERM_APPLY') return '权限'
  if (upper === 'OWNER_APPLY') return 'Owner'
  if (upper === 'DATA_EXPORT') return '导出'
  if (upper === 'DC_CHUNK') return '无锁'
  if (upper === 'DC_BIG_FILE') return '导入'
  return upper
}

function CheckStatusGlyph({ status }: { readonly status: DmsOrderCheckStatus }) {
  if (status === 'RUNNING') return <Spinner />
  if (status === 'PASS') {
    return (
      <span className="dsb-order-check-glyph" data-tone="ok">
        <Check size={11} strokeWidth={2.4} aria-hidden="true" />
      </span>
    )
  }
  if (status === 'FAIL') {
    return (
      <span className="dsb-order-check-glyph" data-tone="fail">
        <X size={11} strokeWidth={2.2} aria-hidden="true" />
      </span>
    )
  }
  if (status === 'WARN') {
    return (
      <span className="dsb-order-check-glyph" data-tone="warn">
        <AlertTriangle size={10.5} strokeWidth={2.1} aria-hidden="true" />
      </span>
    )
  }
  return <span className="dsb-order-check-glyph" data-tone="neutral">•</span>
}

/** Pure, SSR-safe props for {@link OrderDialogContent}. */
export interface OrderDialogContentProps {
  readonly copy: Record<CopyKey, string>
  readonly phase: OrderDialogPhase
  readonly activeTab?: OrderDialogTab | undefined
  readonly canSwitchToCreate?: boolean | undefined
  readonly openedFromList?: boolean | undefined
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
  readonly orderList?: DmsOrderListPage | null | undefined
  readonly orderListLoading?: boolean | undefined
  readonly orderListFilter?: DmsOrderStatusFilter | undefined
  readonly orderListOnlyDataChange?: boolean | undefined
  readonly orderListSearch?: string | undefined
  readonly openingListOrderId?: number | null | undefined
  readonly copiedSql?: boolean | undefined
  readonly showChecksInDetail?: boolean | undefined
  readonly showLogsInDetail?: boolean | undefined
  readonly wrapSql?: boolean | undefined
  onTabChange?(tab: OrderDialogTab): void
  onBackToList?(): void
  onListFilterChange?(filter: DmsOrderStatusFilter): void
  onToggleOnlyDataChange?(): void
  onListSearchChange?(value: string): void
  onListPageChange?(pageNumber: number): void
  onRefreshList?(): void
  onOpenListOrder?(item: DmsOrderListItem): void
  onCopyDetailSql?(sql: string): void
  onToggleChecksInDetail?(): void
  onToggleLogsInDetail?(): void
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
  onToggleWrapSql?: (() => void) | undefined
  onResubmit?: (() => void) | undefined
  onClose(): void
}

/** Pick the first actionable missing field hint shown beside the disabled submit CTA. */
function missingFieldHint(
  d: Record<CopyKey, string>,
  sql: string,
  sqlTooLarge: boolean,
  loadingMeta: boolean,
  classify: string,
  execMode: string,
  estimateRows: string,
  comment: string,
): string | null {
  if (sqlTooLarge) return d.orderSqlTooLarge
  if (sql.trim().length === 0) return d.orderNeedSql
  if (loadingMeta || classify.trim().length === 0 || execMode.trim().length === 0) return d.orderNeedMeta
  const parsedRows = Number(estimateRows.trim())
  if (!Number.isInteger(parsedRows) || parsedRows < 1) return d.orderNeedRows
  if (comment.trim().length === 0) return d.orderNeedComment
  return null
}

/** Shared body and footer parts used by both SSR {@link OrderDialogContent} and live {@link ModalDialog}. */
function useOrderDialogParts(p: OrderDialogContentProps) {
  const d = p.copy
  const fieldId = useId()
  const activeTab: OrderDialogTab = p.activeTab ?? 'create'
  const canSwitchToCreate = p.canSwitchToCreate !== false
  const detectedRows = p.phase === 'form' ? estimateInsertAffectRows(p.sql) : null
  const sqlBytes = p.phase === 'form' ? utf8ByteLength(p.sql) : 0
  const sqlTooLarge = p.phase === 'form' && sqlBytes > DMS_ORDER_MAX_TEXT_SQL_BYTES
  const sqlStats = p.phase === 'form' && p.sql.trim().length > 0 ? classifySql(p.sql) : null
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
  const wrapSql = p.wrapSql === true
  const wrapToggle = p.onToggleWrapSql !== undefined ? (
    <Button
      variant={wrapSql ? 'dms-soft' : 'secondary'}
      size="xs"
      active={wrapSql}
      title={d.wordWrapHint}
      icon={<WrapText size={11.5} strokeWidth={ICON_STROKE} aria-hidden="true" />}
      onClick={p.onToggleWrapSql}
    >
      {d.wordWrap}
    </Button>
  ) : null
  const listFilter: DmsOrderStatusFilter = p.orderListFilter ?? 'ALL'
  const onlyDataChange = p.orderListOnlyDataChange !== false
  const listItems = p.orderList?.items ?? []
  const totalPages = p.orderList ? Math.max(1, Math.ceil(p.orderList.totalCount / Math.max(1, p.orderList.pageSize))) : 1
  const currentPage = p.orderList?.pageNumber ?? 1
  const orderListRef = useRef<HTMLUListElement | null>(null)
  useEffect(() => {
    if (orderListRef.current !== null) {
      orderListRef.current.scrollTop = 0
    }
  }, [currentPage, listFilter, onlyDataChange, p.orderListSearch])
  const formHint = p.phase === 'form' && !p.canCreate && !busy
    ? missingFieldHint(d, p.sql, sqlTooLarge, p.loadingMeta, p.classify, p.execMode, p.estimateRows, p.comment)
    : null
  const activeStepIndex = p.phase === 'form' ? 0 : p.phase === 'precheck' ? 1 : 2
  const steps = [
    { key: 'form', label: d.orderStepForm },
    { key: 'precheck', label: d.orderStepPrecheck },
    { key: 'done', label: d.orderStepDone },
  ] as const

  const headerExtra = p.onTabChange !== undefined ? (
    <SegmentedControl<OrderDialogTab>
      mode="tabs"
      size="sm"
      ariaLabel={d.orderDialogTitle}
      value={activeTab}
      onValueChange={tab => { p.onTabChange?.(tab) }}
      options={[
        ...(canSwitchToCreate ? [{ value: 'create' as const, label: d.orderTabNew }] : []),
        {
          value: 'mine' as const,
          label: d.orderTabMine,
          ...(p.orderList !== null && p.orderList !== undefined ? { count: p.orderList.totalCount } : {}),
        },
      ]}
    />
  ) : undefined

  const body = (
    <>
      {p.error !== null ? (
        <div className="dsb-order-error" role="alert">
          <AlertCircle size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
          <span>{p.error}</span>
        </div>
      ) : null}

      {activeTab === 'mine' ? (
        <>
          <div className="dsb-order-list-toolbar">
            <SegmentedControl<DmsOrderStatusFilter>
              size="sm"
              ariaLabel={d.myOrders}
              value={listFilter}
              onValueChange={value => { p.onListFilterChange?.(value) }}
              options={[
                { value: 'ALL', label: d.orderFilterAll, disabled: p.orderListLoading === true },
                { value: 'RUNNING', label: d.orderFilterRunning, disabled: p.orderListLoading === true },
                { value: 'FINISHED', label: d.orderFilterFinished, disabled: p.orderListLoading === true },
              ]}
            />
            <Button
              variant={onlyDataChange ? 'dms-soft' : 'secondary'}
              size="xs"
              active={onlyDataChange}
              className="dsb-order-filter-chip"
              onClick={() => { p.onToggleOnlyDataChange?.() }}
            >
              {d.orderOnlyDataChange}
            </Button>
            {p.onListSearchChange !== undefined ? (
              <SearchInput
                className="dsb-order-list-search"
                value={p.orderListSearch ?? ''}
                onValueChange={p.onListSearchChange}
                placeholder={d.orderSearchPlaceholder}
                aria-label={d.orderSearchPlaceholder}
                clearLabel={d.clearSearch}
              />
            ) : null}
            <span className="dsb-order-list-meta">
              {p.orderList !== null && p.orderList !== undefined
                ? fill(d.orderTotalCount, { total: String(p.orderList.totalCount) })
                : null}
            </span>
            <IconButton
              variant="secondary"
              size="xs"
              label={d.refreshOrderStatus}
              loading={p.orderListLoading === true}
              onClick={() => { p.onRefreshList?.() }}
            >
              <RefreshCw size={12.5} strokeWidth={ICON_STROKE} aria-hidden="true" />
            </IconButton>
          </div>

          {p.orderListLoading === true && listItems.length === 0 ? (
            <div className="dsb-order-list-empty" role="status">
              <Spinner />
              <span>{d.orderListLoading}</span>
            </div>
          ) : listItems.length === 0 ? (
            <div className="dsb-order-list-empty" role="status">{d.orderListEmpty}</div>
          ) : (
            <ul ref={orderListRef} className="dsb-order-list" aria-label={d.myOrders}>
              {listItems.map(item => {
                const itemStatus = mapStatusCode(d, item.statusCode, item.statusDesc, null)
                const isDataChange = item.pluginType.toUpperCase().startsWith('DC_')
                const openingThis = p.openingListOrderId === item.orderId
                return (
                  <li key={item.orderId} className="dsb-order-list-row">
                    <div className="dsb-order-list-main">
                      <div className="dsb-order-list-head">
                        <code className="dsb-order-bar-id">#{item.orderId}</code>
                        <Badge tone={itemStatus.tone} size="xs" dot>{itemStatus.text}</Badge>
                        {!isDataChange ? (
                          <Badge tone="neutral" size="xs">{pluginTypeTag(item.pluginType)}</Badge>
                        ) : null}
                        {item.gmtCreate ? <span className="dsb-order-list-time">{item.gmtCreate}</span> : null}
                      </div>
                      <div className="dsb-order-list-comment">{item.comment || '—'}</div>
                      {item.statusDesc && item.statusDesc !== itemStatus.text && item.statusDesc !== item.statusCode ? (
                        <div className="dsb-order-list-desc" title={item.statusDesc}>{item.statusDesc}</div>
                      ) : null}
                      {item.handlerNames.length > 0 ? (
                        <div className="dsb-order-list-handlers">
                          <span>{d.orderHandlers}:</span>
                          <strong>{item.handlerNames.join(', ')}</strong>
                        </div>
                      ) : null}
                    </div>
                    <div className="dsb-order-list-actions">
                      {isDataChange && p.onOpenListOrder !== undefined ? (
                        <Button
                          variant="secondary"
                          size="xs"
                          loading={openingThis}
                          onClick={() => { p.onOpenListOrder?.(item) }}
                        >
                          {d.orderViewDetail}
                        </Button>
                      ) : null}
                      <a className="dsb-order-link" href={item.detailUrl} target="_blank" rel="noopener noreferrer">
                        <span>{d.openInDms}</span>
                        <ExternalLink size={11.5} strokeWidth={ICON_STROKE} aria-hidden="true" />
                      </a>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          {p.orderList !== null && p.orderList !== undefined && totalPages > 1 ? (
            <div className="dsb-order-pagination">
              <Button
                variant="secondary"
                size="xs"
                disabled={currentPage <= 1 || p.orderListLoading === true}
                onClick={() => { p.onListPageChange?.(currentPage - 1) }}
              >
                {d.prevPage}
              </Button>
              <span className="dsb-order-hint">
                {fill(d.pageInfo, { page: String(currentPage) })} / {totalPages}
              </span>
              <Button
                variant="secondary"
                size="xs"
                disabled={currentPage >= totalPages || p.orderListLoading === true}
                onClick={() => { p.onListPageChange?.(currentPage + 1) }}
              >
                {d.nextPage}
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="dsb-order-step-row">
            <ol className="dsb-order-steps" aria-label={d.orderDialogTitle}>
              {steps.map((step, index) => {
                const state = index < activeStepIndex ? 'done' : index === activeStepIndex ? 'active' : 'pending'
                return (
                  <li key={step.key} className="dsb-order-step" data-state={state}>
                    {index > 0 ? (
                      <span className="dsb-order-step-rail" data-filled={index <= activeStepIndex ? 'true' : undefined} aria-hidden="true" />
                    ) : null}
                    <span className="dsb-order-step-dot" aria-hidden="true">
                      {state === 'done' ? <Check size={10.5} strokeWidth={2.5} /> : index + 1}
                    </span>
                    <span className="dsb-order-step-label">{step.label}</span>
                  </li>
                )
              })}
            </ol>
            {p.openedFromList === true && p.onBackToList !== undefined ? (
              <Button
                variant="ghost"
                size="xs"
                icon={<ArrowLeft size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                onClick={p.onBackToList}
              >
                {d.orderBackToList}
              </Button>
            ) : null}
          </div>

          {p.phase === 'form' ? (
            <>
              <div className="dsb-order-target" data-prod={p.isProd ? 'true' : undefined}>
                <span className="dsb-order-target-icon">
                  <Database size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                </span>
                {p.isProd ? <Badge tone="prod" size="xs">{d.envProd}</Badge> : null}
                <span className="dsb-order-target-name">{p.connectionName}</span>
                <span className="dsb-order-target-sep">/</span>
                <code>{p.database}</code>
                <span className="dsb-order-target-tag">{d.orderTypeCommon}</span>
              </div>

              <div className="dsb-order-codebox" data-error={sqlTooLarge ? 'true' : undefined}>
                <div className="dsb-order-codebox-head">
                  <div className="dsb-order-codebox-title">
                    <label className="dsb-ui-label" htmlFor={fieldId + '-sql'}>
                      {d.orderSql}
                      <span className="dsb-ui-req" aria-hidden="true">*</span>
                    </label>
                    <span className="dsb-order-hint">{d.orderMultiStatementHint}</span>
                  </div>
                  <div className="dsb-order-codebox-meta">
                    {sqlStats !== null && sqlStats.statements > 0 ? (
                      <Badge tone="neutral" size="xs" mono>{sqlStats.statements} {d.statements}</Badge>
                    ) : null}
                    <Badge tone={sqlTooLarge ? 'danger' : 'neutral'} size="xs" mono>
                      {formatByteSize(sqlBytes)}
                    </Badge>
                    {wrapToggle}
                    <Button
                      variant={p.showRollback ? 'dms-soft' : 'secondary'}
                      size="xs"
                      active={p.showRollback}
                      icon={p.showRollback ? undefined : <Plus size={11} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                      onClick={p.onToggleRollback}
                    >
                      {p.showRollback ? d.orderHideRollback : d.orderShowRollback}
                    </Button>
                  </div>
                </div>
                <SqlCodeEditor
                  id={fieldId + '-sql'}
                  value={p.sql}
                  disabled={busy}
                  error={sqlTooLarge}
                  lineWrapping={wrapSql}
                  ariaLabel={d.orderSql}
                  placeholder="UPDATE table_name SET col = val WHERE id = ...;"
                  minHeight={168}
                  maxHeight={300}
                  onChange={p.onSqlChange}
                />
                {p.showRollback ? (
                  <div className="dsb-order-rollback-pane">
                    <div className="dsb-order-rollback-head">
                      <span className="dsb-ui-label">{d.orderRollbackSql}</span>
                      <span className="dsb-ui-opt">{d.orderOptional}</span>
                    </div>
                    <SqlCodeEditor
                      value={p.rollbackSql}
                      disabled={busy}
                      lineWrapping={wrapSql}
                      ariaLabel={d.orderRollbackSql}
                      placeholder={d.orderRollbackSql}
                      minHeight={104}
                      maxHeight={200}
                      onChange={p.onRollbackSqlChange}
                    />
                  </div>
                ) : null}
              </div>
              {sqlTooLarge ? <span className="dsb-order-inline-err" role="alert">{d.orderSqlTooLarge}</span> : null}

              {p.loadingMeta ? (
                <div className="dsb-order-meta-loading" role="status">
                  <Spinner />
                  <span>{d.orderLoadingMeta}</span>
                </div>
              ) : null}

              <div className="dsb-order-grid">
                <Field label={d.orderClassify} htmlFor={fieldId + '-classify'} required>
                  <Select
                    id={fieldId + '-classify'}
                    value={p.classify}
                    disabled={busy || p.loadingMeta || (p.metadata?.classifyList.length ?? 0) === 0}
                    placeholder={p.loadingMeta ? d.orderLoadingMeta : d.orderClassify}
                    options={(p.metadata?.classifyList ?? []).map(option => ({
                      value: option.key,
                      label: option.value,
                    }))}
                    onValueChange={p.onClassifyChange}
                  />
                </Field>

                <Field label={d.orderExecMode} htmlFor={fieldId + '-exec-mode'} required>
                  <Select
                    id={fieldId + '-exec-mode'}
                    value={p.execMode}
                    disabled={busy || p.loadingMeta || (p.metadata?.execModeList.length ?? 0) === 0}
                    placeholder={p.loadingMeta ? d.orderLoadingMeta : d.orderExecMode}
                    options={(p.metadata?.execModeList ?? []).map(option => ({
                      value: option.key,
                      label: option.value,
                    }))}
                    onValueChange={p.onExecModeChange}
                  />
                </Field>

                <Field
                  label={d.orderEstimateRows}
                  htmlFor={fieldId + '-rows'}
                  required
                  hint={detectedRows !== null && String(detectedRows) !== p.estimateRows.trim() ? (
                    <Button
                      variant="dms-soft"
                      size="xs"
                      className="dsb-order-hint-btn"
                      onClick={() => { p.onEstimateRowsChange(String(detectedRows)) }}
                    >
                      {fill(d.orderEstimateHint, { count: String(detectedRows) })}
                    </Button>
                  ) : undefined}
                >
                  <NumberStepper
                    id={fieldId + '-rows'}
                    value={p.estimateRows}
                    min={1}
                    step={1}
                    suffix={d.rows}
                    ariaLabel={d.orderEstimateRows}
                    disabled={busy}
                    onValueChange={p.onEstimateRowsChange}
                  />
                </Field>
              </div>

              <Field label={d.orderComment} htmlFor={fieldId + '-comment'} required>
                <TextArea
                  id={fieldId + '-comment'}
                  rows={2}
                  placeholder={d.orderCommentPlaceholder}
                  value={p.comment}
                  disabled={busy}
                  onChange={event => { p.onCommentChange(event.currentTarget.value) }}
                />
              </Field>

              <Field label={d.orderRelatedUsers} htmlFor={fieldId + '-users'} optionalText={d.orderOptional}>
                {p.selectedUsers.length > 0 ? (
                  <div className="dsb-order-user-chips">
                    {p.selectedUsers.map(user => (
                      <span key={user.id} className="dsb-order-user-chip">
                        <span className="dsb-order-avatar" aria-hidden="true">{firstInitial(user.nickName)}</span>
                        <span>{user.nickName}</span>
                        <button
                          type="button"
                          aria-label={d.close + ' ' + user.nickName}
                          onClick={() => { p.onRemoveUser(user.id) }}
                        >
                          <X size={11} strokeWidth={2} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
                <SearchInput
                  id={fieldId + '-users'}
                  value={p.userQuery}
                  onValueChange={p.onUserQueryChange}
                  placeholder={d.orderUserSearchPlaceholder}
                  clearLabel={d.clearSearch}
                  loading={p.searchingUsers}
                  disabled={busy}
                />
                {p.userQuery.trim().length === 0 && availableUsers.length > 0 ? (
                  <div className="dsb-order-recent-row" role="listbox" aria-label={d.orderRelatedUsers}>
                    <span className="dsb-order-hint">{d.orderUserRecent}</span>
                    {availableUsers.map(user => (
                      <button
                        key={user.id}
                        type="button"
                        className="dsb-order-recent-pill"
                        onClick={() => { p.onAddUser(user) }}
                      >
                        <Plus size={11} strokeWidth={ICON_STROKE} aria-hidden="true" />
                        <span>{user.nickName}</span>
                      </button>
                    ))}
                  </div>
                ) : p.userQuery.trim().length > 0 && availableUsers.length > 0 ? (
                  <div className="dsb-order-user-list" role="listbox" aria-label={d.orderRelatedUsers}>
                    {availableUsers.map(user => (
                      <button
                        key={user.id}
                        type="button"
                        className="dsb-order-user-option"
                        onClick={() => { p.onAddUser(user) }}
                      >
                        <span className="dsb-order-user-option-main">
                          <span className="dsb-order-avatar" aria-hidden="true">{firstInitial(user.nickName)}</span>
                          <span>{user.nickName}</span>
                        </span>
                        {user.loginName ? <small>{user.loginName}</small> : null}
                      </button>
                    ))}
                  </div>
                ) : p.userQuery.trim().length > 0 && !p.searchingUsers ? (
                  <span className="dsb-order-hint">{d.orderUserNoMatches}</span>
                ) : null}
              </Field>
            </>
          ) : p.order !== null ? (
            <>
              <div className="dsb-order-identity">
                <div className="dsb-order-identity-left">
                  <span className="dsb-ui-label">{d.orderIdLabel}</span>
                  <code className="dsb-order-bar-id">#{p.order.orderId}</code>
                  {status !== null ? <Badge tone={status.tone} size="xs" dot>{status.text}</Badge> : null}
                  <Button
                    variant="secondary"
                    size="xs"
                    icon={p.copiedOrderId
                      ? <Check size={11.5} strokeWidth={2.2} aria-hidden="true" />
                      : <Copy size={11.5} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                    onClick={p.onCopyOrderId}
                  >
                    {p.copiedOrderId ? d.copied : d.copy}
                  </Button>
                </div>
                <a className="dsb-order-link" href={p.order.detailUrl} target="_blank" rel="noopener noreferrer">
                  <span>{d.openInDms}</span>
                  <ExternalLink size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
                </a>
              </div>

              {p.phase === 'precheck' ? (
                <>
                  <div className="dsb-ui-field-head">
                    <strong className="dsb-ui-label">{d.orderPrecheckTitle}</strong>
                    <Badge
                      tone={!p.order.precheckFinished ? 'info' : p.order.precheckPassed ? 'ok' : 'danger'}
                      size="xs"
                      dot
                    >
                      {!p.order.precheckFinished
                        ? d.orderPrecheckPolling
                        : p.order.precheckPassed ? d.orderPrecheckPassed : d.orderPrecheckFailed}
                    </Badge>
                  </div>

                  {p.order.checks.length > 0 ? (
                    <ul className="dsb-order-checks">
                      {p.order.checks.map((item: DmsOrderCheckItem, index) => {
                        const checkMeta = checkStatusMeta(d, item.status)
                        return (
                          <li key={item.step + '-' + String(index)} className="dsb-order-check">
                            <div className="dsb-order-check-head">
                              <span className="dsb-order-check-title">
                                <CheckStatusGlyph status={item.status} />
                                <strong>{item.label || item.step}</strong>
                              </span>
                              <Badge tone={checkMeta.tone} size="xs">{checkMeta.text}</Badge>
                            </div>
                            {item.message ? <div className="dsb-order-check-msg">{item.message}</div> : null}
                          </li>
                        )
                      })}
                    </ul>
                  ) : null}

                  {rowMismatch ? (
                    <div className="dsb-order-notice" role="status">
                      <span>
                        {fill(d.orderRowMismatch, {
                          estimate: String(p.order.estimateAffectRows),
                          actual: String(p.order.actualAffectRows),
                        })}
                      </span>
                      <Button variant="secondary" size="xs" disabled={busy} onClick={p.onSyncRows}>
                        {d.syncAffectRows}
                      </Button>
                    </div>
                  ) : null}

                  {p.order.precheckFinished && !p.order.precheckPassed ? (
                    p.editingSql ? (
                      <div className="dsb-order-codebox">
                        <div className="dsb-order-codebox-head">
                          <label className="dsb-ui-label" htmlFor={fieldId + '-revise'}>{d.orderSql}</label>
                          <div className="dsb-order-codebox-meta">
                            {wrapToggle}
                            <Button variant="ghost" size="xs" disabled={busy} onClick={() => { p.onToggleEditSql(false) }}>
                              {d.orderCloseNo}
                            </Button>
                            <Button
                              variant="dms"
                              size="xs"
                              disabled={busy || p.revisedSql.trim().length === 0}
                              onClick={p.onSubmitRevisedSql}
                            >
                              {d.orderRetryPrecheck}
                            </Button>
                          </div>
                        </div>
                        <SqlCodeEditor
                          id={fieldId + '-revise'}
                          value={p.revisedSql}
                          disabled={busy}
                          lineWrapping={wrapSql}
                          ariaLabel={d.orderSql}
                          minHeight={168}
                          maxHeight={300}
                          onChange={p.onRevisedSqlChange}
                        />
                      </div>
                    ) : (
                      <div>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy}
                          icon={<Pencil size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                          onClick={() => { p.onToggleEditSql(true) }}
                        >
                          {d.orderModifySql}
                        </Button>
                      </div>
                    )
                  ) : null}

                  {p.order.canSubmitApproval ? (
                    <div className="dsb-ui-field">
                      <strong className="dsb-ui-label">{d.orderApprovalSummary}</strong>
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
                          <strong>
                            {p.confirmInfo?.totalAffectRows !== null && p.confirmInfo?.totalAffectRows !== undefined
                              ? String(p.confirmInfo.totalAffectRows)
                              : p.order.actualAffectRows !== null ? String(p.order.actualAffectRows) : '—'}
                          </strong>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {p.confirmingClose ? (
                    <div className="dsb-order-confirm-box" role="status">
                      <span>{d.orderCloseConfirm}</span>
                      <div className="dsb-order-confirm-actions">
                        <Button variant="danger" size="xs" disabled={busy} onClick={p.onConfirmClose}>
                          {d.orderCloseYes}
                        </Button>
                        <Button variant="secondary" size="xs" disabled={busy} onClick={() => { p.onToggleConfirmClose(false) }}>
                          {d.orderCloseNo}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : (() => {
                const detailOrder = p.order
                const rejectedOrFailed = isRejectedOrFailedOrder(detailOrder)
                const isClosedClean = !rejectedOrFailed && detailOrder.statusCode.toLowerCase() === 'closed'
                const failedAuditNode = detailOrder.auditNodes.find(node => node.status === 'FAIL')
                const riskMeta = detailOrder.riskLevel ? riskLevelMeta(d, detailOrder.riskLevel) : null
                const hasMetaGrid = Boolean(
                  detailOrder.committer
                  || detailOrder.gmtCreate
                  || detailOrder.gmtModified
                  || detailOrder.classifyDesc
                  || detailOrder.execModeDesc
                  || detailOrder.relatedUsers.length > 0
                  || detailOrder.comment
                  || detailOrder.statusDesc,
                )
                const checksExpanded = p.showChecksInDetail ?? false
                const logsExpanded = p.showLogsInDetail ?? rejectedOrFailed
                const rowSummary = detailOrder.actualAffectRows !== null
                  ? String(detailOrder.actualAffectRows)
                  : detailOrder.estimateAffectRows !== null
                    ? String(detailOrder.estimateAffectRows)
                    : '—'
                return (
                  <>
                    {rejectedOrFailed || detailOrder.rejectReason !== null ? (
                      <div className="dsb-order-reject-banner" role="alert">
                        <div className="dsb-order-reject-head">
                          <AlertCircle size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                          <span>{d.orderRejectReasonTitle}</span>
                          {failedAuditNode?.operatorName || failedAuditNode?.operTime ? (
                            <span className="dsb-order-reject-meta">
                              {[failedAuditNode.operatorName, failedAuditNode.operTime].filter(Boolean).join(' · ')}
                            </span>
                          ) : null}
                        </div>
                        <div className="dsb-order-reject-text">
                          {detailOrder.rejectReason || detailOrder.workflowMessage || detailOrder.statusDesc}
                        </div>
                        {detailOrder.workflowMessage && detailOrder.workflowMessage !== detailOrder.rejectReason ? (
                          <div className="dsb-order-reject-sub">{detailOrder.workflowMessage}</div>
                        ) : null}
                      </div>
                    ) : (
                      <div className="dsb-order-done-card" data-closed={isClosedClean ? 'true' : undefined}>
                        <div className="dsb-order-done-head">
                          <span className="dsb-order-done-badge" aria-hidden="true">
                            <Check size={14} strokeWidth={2.4} />
                          </span>
                          <div>
                            <strong>{isClosedClean ? d.orderClosedTitle : d.orderSubmittedTitle}</strong>
                            {detailOrder.comment ? <p>{detailOrder.comment}</p> : null}
                          </div>
                        </div>
                        <div className="dsb-order-summary">
                          <div className="dsb-order-summary-item">
                            <span>{d.orderIdLabel}</span>
                            <strong>#{detailOrder.orderId}</strong>
                          </div>
                          <div className="dsb-order-summary-item">
                            <span>{d.orderSummaryRows}</span>
                            <strong>{rowSummary}</strong>
                          </div>
                          <div className="dsb-order-summary-item">
                            <span>{d.orderPrecheckTitle}</span>
                            <strong>{status?.text ?? detailOrder.statusDesc}</strong>
                          </div>
                        </div>
                      </div>
                    )}

                    {detailOrder.targetDbName !== null ? (
                      <div className="dsb-order-target" data-prod={isProdEnvType(detailOrder.targetEnvType) ? 'true' : undefined}>
                        <span className="dsb-order-target-icon">
                          <Database size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
                        </span>
                        {isProdEnvType(detailOrder.targetEnvType) ? <Badge tone="prod" size="xs">{d.envProd}</Badge> : null}
                        <span className="dsb-order-target-name">{detailOrder.targetDbName}</span>
                        {riskMeta !== null ? <Badge tone={riskMeta.tone} size="xs">{riskMeta.text}</Badge> : null}
                      </div>
                    ) : null}

                    {hasMetaGrid ? (
                      <div className="dsb-order-detail-section">
                        <strong className="dsb-ui-label">{d.orderBasicInfoTitle}</strong>
                        <div className="dsb-order-meta-grid">
                          {detailOrder.committer ? (
                            <div className="dsb-order-meta-item">
                              <span>{d.orderCommitter}</span>
                              <strong>{detailOrder.committer}</strong>
                            </div>
                          ) : null}
                          {detailOrder.gmtCreate ? (
                            <div className="dsb-order-meta-item">
                              <span>{d.orderCreateTime}</span>
                              <strong data-mono="true">{detailOrder.gmtCreate}</strong>
                            </div>
                          ) : null}
                          {detailOrder.gmtModified ? (
                            <div className="dsb-order-meta-item">
                              <span>{d.orderUpdateTime}</span>
                              <strong data-mono="true">{detailOrder.gmtModified}</strong>
                            </div>
                          ) : null}
                          {detailOrder.classifyDesc ? (
                            <div className="dsb-order-meta-item">
                              <span>{d.orderClassify}</span>
                              <strong>{detailOrder.classifyDesc}</strong>
                            </div>
                          ) : null}
                          {detailOrder.execModeDesc ? (
                            <div className="dsb-order-meta-item">
                              <span>{d.orderExecMode}</span>
                              <strong>{detailOrder.execModeDesc}</strong>
                            </div>
                          ) : null}
                          <div className="dsb-order-meta-item">
                            <span>{d.orderSummaryRows}</span>
                            <strong data-mono="true">{rowSummary}</strong>
                          </div>
                          {detailOrder.relatedUsers.length > 0 ? (
                            <div className="dsb-order-meta-item" data-span="full">
                              <span>{d.orderRelatedUsers}</span>
                              <strong>{detailOrder.relatedUsers.join(', ')}</strong>
                            </div>
                          ) : null}
                          {detailOrder.comment ? (
                            <div className="dsb-order-meta-item" data-span="full">
                              <span>{d.orderComment}</span>
                              <strong>{detailOrder.comment}</strong>
                            </div>
                          ) : null}
                          {detailOrder.statusDesc && detailOrder.statusDesc !== status?.text ? (
                            <div className="dsb-order-meta-item" data-span="full">
                              <span>{d.orderStatusDescLabel}</span>
                              <strong>{detailOrder.statusDesc}</strong>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    {detailOrder.auditNodes.length > 0 || detailOrder.currentHandlers.length > 0 ? (
                      <div className="dsb-order-detail-section">
                        <div className="dsb-ui-field-head">
                          <strong className="dsb-ui-label">{d.orderWorkflowTitle}</strong>
                          {detailOrder.workflowMessage ? (
                            <Badge tone={rejectedOrFailed ? 'danger' : 'info'} size="xs">{detailOrder.workflowMessage}</Badge>
                          ) : null}
                        </div>
                        {detailOrder.auditNodes.length > 0 ? (
                          <ul className="dsb-order-wf-list">
                            {detailOrder.auditNodes.map((node, index) => {
                              const nodeMeta = auditNodeStatusMeta(d, node.status)
                              return (
                                <li
                                  key={String(node.nodeId ?? index) + '-' + node.name}
                                  className="dsb-order-wf-node"
                                  data-status={node.status}
                                >
                                  <div className="dsb-order-wf-head">
                                    <span className="dsb-order-wf-title">
                                      <AuditNodeGlyph status={node.status} />
                                      <strong>{node.name}</strong>
                                    </span>
                                    <Badge tone={nodeMeta.tone} size="xs">{nodeMeta.text}</Badge>
                                  </div>
                                  {node.operatorName || node.operTime ? (
                                    <div className="dsb-order-wf-meta">
                                      {node.operatorName ? <span>{node.operatorName}</span> : null}
                                      {node.operTime ? <span>{node.operTime}</span> : null}
                                    </div>
                                  ) : node.candidates.length > 0 ? (
                                    <div className="dsb-order-wf-meta">
                                      <span>{d.orderAuditCandidates}: {node.candidates.slice(0, 6).join(', ')}{node.candidates.length > 6 ? ` +${node.candidates.length - 6}` : ''}</span>
                                    </div>
                                  ) : null}
                                  {node.comment ? <div className="dsb-order-wf-comment">{node.comment}</div> : null}
                                </li>
                              )
                            })}
                          </ul>
                        ) : (
                          <div className="dsb-order-meta-grid">
                            <div className="dsb-order-meta-item" data-span="full">
                              <span>{d.orderHandlers}</span>
                              <strong>{detailOrder.currentHandlers.join(', ')}</strong>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : null}

                    {detailOrder.riskReasons.length > 0 ? (
                      <div className="dsb-order-detail-section">
                        <div className="dsb-ui-field-head">
                          <strong className="dsb-ui-label">{d.orderRiskTitle}</strong>
                          {riskMeta !== null ? <Badge tone={riskMeta.tone} size="xs">{riskMeta.text}</Badge> : null}
                        </div>
                        <ul className="dsb-order-risk-list">
                          {detailOrder.riskReasons.map((reason, index) => (
                            <li key={index}>{reason}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {detailOrder.execSql !== null ? (
                      <div className="dsb-order-codebox">
                        <div className="dsb-order-codebox-head">
                          <strong className="dsb-ui-label">{d.orderSql}</strong>
                          <div className="dsb-order-codebox-meta">
                            {wrapToggle}
                            {p.onCopyDetailSql !== undefined ? (
                              <Button
                                variant="secondary"
                                size="xs"
                                icon={p.copiedSql
                                  ? <Check size={11.5} strokeWidth={2.2} aria-hidden="true" />
                                  : <Copy size={11.5} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                                onClick={() => { p.onCopyDetailSql?.(detailOrder.execSql ?? '') }}
                              >
                                {p.copiedSql ? d.copied : d.orderCopySql}
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <SqlCodeEditor
                          value={detailOrder.execSql}
                          readOnly
                          lineWrapping={wrapSql}
                          ariaLabel={d.orderSql}
                          minHeight={120}
                          maxHeight={260}
                        />
                        {detailOrder.rollbackSql !== null ? (
                          <div className="dsb-order-rollback-pane">
                            <div className="dsb-order-rollback-head">
                              <span className="dsb-ui-label">{d.orderRollbackSqlTitle}</span>
                            </div>
                            <SqlCodeEditor
                              value={detailOrder.rollbackSql}
                              readOnly
                              lineWrapping={wrapSql}
                              ariaLabel={d.orderRollbackSqlTitle}
                              minHeight={80}
                              maxHeight={180}
                            />
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {detailOrder.checks.length > 0 ? (
                      <div className="dsb-order-detail-section">
                        <button
                          type="button"
                          className="dsb-order-section-toggle"
                          aria-expanded={checksExpanded}
                          onClick={() => { p.onToggleChecksInDetail?.() }}
                        >
                          <span className="dsb-order-section-toggle-left">
                            <span>{d.orderPrecheckTitle} ({detailOrder.checks.length})</span>
                          </span>
                          <ChevronDown
                            size={13}
                            strokeWidth={ICON_STROKE}
                            aria-hidden="true"
                            style={{ transform: checksExpanded ? 'rotate(180deg)' : undefined, transition: 'transform 140ms ease' }}
                          />
                        </button>
                        {checksExpanded ? (
                          <ul className="dsb-order-checks">
                            {detailOrder.checks.map((item: DmsOrderCheckItem, index) => {
                              const checkMeta = checkStatusMeta(d, item.status)
                              return (
                                <li key={item.step + '-' + String(index)} className="dsb-order-check">
                                  <div className="dsb-order-check-head">
                                    <span className="dsb-order-check-title">
                                      <CheckStatusGlyph status={item.status} />
                                      <strong>{item.label || item.step}</strong>
                                    </span>
                                    <Badge tone={checkMeta.tone} size="xs">{checkMeta.text}</Badge>
                                  </div>
                                  {item.message ? <div className="dsb-order-check-msg">{item.message}</div> : null}
                                </li>
                              )
                            })}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}

                    {detailOrder.logs.length > 0 ? (
                      <div className="dsb-order-detail-section">
                        <button
                          type="button"
                          className="dsb-order-section-toggle"
                          aria-expanded={logsExpanded}
                          onClick={() => { p.onToggleLogsInDetail?.() }}
                        >
                          <span className="dsb-order-section-toggle-left">
                            <span>{d.orderLogsTitle} ({detailOrder.logs.length})</span>
                          </span>
                          <ChevronDown
                            size={13}
                            strokeWidth={ICON_STROKE}
                            aria-hidden="true"
                            style={{ transform: logsExpanded ? 'rotate(180deg)' : undefined, transition: 'transform 140ms ease' }}
                          />
                        </button>
                        {logsExpanded ? (
                          <ul className="dsb-order-log-list">
                            {detailOrder.logs.map((entry, index) => (
                              <li key={index} className="dsb-order-log-row" data-level={entry.level}>
                                <div className="dsb-order-log-head">
                                  {entry.time ? <span>{entry.time}</span> : null}
                                  {entry.user ? <span>{entry.user}</span> : null}
                                  {entry.level !== 'INFO' ? <Badge tone={entry.level === 'ERROR' ? 'danger' : 'warn'} size="xs">{entry.level}</Badge> : null}
                                </div>
                                <div className="dsb-order-log-content">{entry.content}</div>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                )
              })()}
            </>
          ) : null}
        </>
      )}
    </>
  )

  const footer = (
    <>
      <div className="dsb-order-foot-left">
        {activeTab === 'create' && p.phase === 'form' && formHint !== null ? (
          <span className="dsb-order-foot-hint">{formHint}</span>
        ) : null}
        {activeTab === 'create' && p.phase === 'precheck' && p.order !== null && !p.confirmingClose ? (
          <Button variant="danger" size="sm" disabled={busy} onClick={() => { p.onToggleConfirmClose(true) }}>
            {d.orderCloseDraft}
          </Button>
        ) : null}
      </div>
      <div className="dsb-order-foot-actions">
        {activeTab === 'mine' ? (
          <Button variant="secondary" size="sm" onClick={p.onClose}>{d.close}</Button>
        ) : p.phase === 'form' ? (
          <>
            <Button variant="secondary" size="sm" disabled={busy} onClick={p.onClose}>{d.close}</Button>
            <Button
              variant="dms"
              size="md"
              loading={p.busyAction === 'create'}
              disabled={!p.canCreate || busy}
              onClick={p.onCreate}
            >
              {p.busyAction === 'create' ? d.orderCreating : d.createOrderAndPrecheck}
            </Button>
          </>
        ) : p.phase === 'precheck' && p.order !== null ? (
          <>
            <Button variant="secondary" size="sm" disabled={busy} onClick={p.onRefresh}>
              {d.refreshOrderStatus}
            </Button>
            {p.order.canSubmitApproval ? (
              <Button
                variant="dms"
                size="md"
                loading={p.busyAction === 'submit'}
                disabled={busy}
                onClick={p.onSubmitApproval}
              >
                {p.busyAction === 'submit' ? d.orderSubmitting : d.confirmSubmitApproval}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button variant="secondary" size="sm" disabled={busy} onClick={p.onRefresh}>
              {d.refreshOrderStatus}
            </Button>
            {p.order !== null && p.onResubmit !== undefined ? (
              <Button
                variant="dms-soft"
                size="sm"
                disabled={busy}
                icon={<RotateCcw size={12.5} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                onClick={p.onResubmit}
              >
                {d.orderResubmit}
              </Button>
            ) : null}
            {p.order !== null ? (
              <a className="dsb-order-link" href={p.order.detailUrl} target="_blank" rel="noopener noreferrer">
                <span>{d.openInDms}</span>
                <ExternalLink size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
              </a>
            ) : null}
            <Button variant="dms" size="md" onClick={p.onClose}>{d.close}</Button>
          </>
        )}
      </div>
    </>
  )

  return { headerExtra, body, footer }
}

/** Render the DMS data change order modal dialog content without portal or timers. */
export function OrderDialogContent(p: OrderDialogContentProps) {
  const { headerExtra, body, footer } = useOrderDialogParts(p)
  return (
    <DialogShell
      title={p.copy.orderDialogTitle}
      titleIcon={<ShieldCheck size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />}
      headerExtra={headerExtra}
      footer={footer}
      size="md"
      closeLabel={p.copy.close}
      onClose={p.onClose}
    >
      {body}
    </DialogShell>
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
  readonly initialTab?: OrderDialogTab | undefined
  readonly canCreateFromCard?: boolean | undefined
  readonly lastClassify: string | null
  readonly recentUsers: readonly DmsOrderUser[]
  onSaveClassify(key: string): void
  onRememberUsers(users: readonly DmsOrderUser[]): void
  onOrderChange(order: DmsOrderSummary): void
  onClose(): void
}

/** Portal-mounted interactive dialog driving the DMS data change order workflow & order list. */
export function OrderDialog(props: OrderDialogProps) {
  const d = props.copy
  const [activeTab, setActiveTab] = useState<OrderDialogTab>(props.initialTab ?? 'create')
  const [openedFromList, setOpenedFromList] = useState(false)
  const [sql, setSql] = useState(props.seedSql)
  const [rollbackSql, setRollbackSql] = useState('')
  const [showRollback, setShowRollback] = useState(false)
  const [metadata, setMetadata] = useState<DmsOrderMetadata | null>(null)
  const [loadingMeta, setLoadingMeta] = useState(props.initialOrder === null && (props.initialTab ?? 'create') === 'create')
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
  const [orderList, setOrderList] = useState<DmsOrderListPage | null>(null)
  const [orderListLoading, setOrderListLoading] = useState(false)
  const [orderListFilter, setOrderListFilter] = useState<DmsOrderStatusFilter>('ALL')
  const [orderListOnlyDataChange, setOrderListOnlyDataChange] = useState(true)
  const [orderListSearch, setOrderListSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [orderListPage, setOrderListPage] = useState(1)
  const [orderListTick, setOrderListTick] = useState(0)
  const [openingListOrderId, setOpeningListOrderId] = useState<number | null>(null)
  const [copiedSql, setCopiedSql] = useState(false)
  const [showChecksInDetail, setShowChecksInDetail] = useState(false)
  const [showLogsInDetail, setShowLogsInDetail] = useState<boolean | undefined>(undefined)
  const [wrapSql, setWrapSql] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const copySqlTimerRef = useRef<number | null>(null)
  const onOrderChangeRef = useRef(props.onOrderChange)
  onOrderChangeRef.current = props.onOrderChange

  const phase = phaseForOrder(order)
  const isProd = isProdEnvType(props.target?.env)
  const connectionName = props.target?.name ?? props.connectionId
  const canResubmit = props.connectionId.trim().length > 0 && props.database.trim().length > 0
  const canSwitchToCreate = props.canCreateFromCard !== false || order !== null || activeTab === 'create'

  const applyOrder = (next: DmsOrderSummary, updateCard = true): void => {
    setOrder(next)
    if (updateCard) onOrderChangeRef.current(next)
  }

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      if (copySqlTimerRef.current !== null) window.clearTimeout(copySqlTimerRef.current)
    }
  }, [])

  // Debounce My Orders search keyword and reset to page 1.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(orderListSearch.trim())
      setOrderListPage(1)
    }, 300)
    return () => { window.clearTimeout(timer) }
  }, [orderListSearch])

  // Load dynamic classify & execution-mode metadata when creating a new order.
  useEffect(() => {
    if (activeTab !== 'create' || phase !== 'form' || metadata !== null) return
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
  }, [activeTab, phase, metadata, d, props.lastClassify, props.maxStatements])

  // Load submitted orders list when viewing the My Orders tab.
  useEffect(() => {
    if (activeTab !== 'mine') return
    const controller = new AbortController()
    setOrderListLoading(true)
    setError(null)
    void fetchDmsOrderList({
      pageNumber: orderListPage,
      pageSize: ORDER_LIST_PAGE_SIZE,
      orderStatus: orderListFilter,
      onlyDataChange: orderListOnlyDataChange,
      ...(debouncedSearch.length > 0 ? { searchContent: debouncedSearch } : {}),
    }, controller.signal)
      .then(payload => {
        if (controller.signal.aborted) return
        if (!payload.ok) {
          setError(formatError(d, payload.failure.code, payload.failure.detail, props.maxStatements))
          return
        }
        setOrderList(payload.page)
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : d.orderActionFailed)
      })
      .finally(() => {
        if (!controller.signal.aborted) setOrderListLoading(false)
      })
    return () => { controller.abort() }
  }, [activeTab, orderListPage, orderListFilter, orderListOnlyDataChange, debouncedSearch, orderListTick, d, props.maxStatements])

  // Debounced remote user search.
  useEffect(() => {
    if (activeTab !== 'create' || phase !== 'form') return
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
  }, [activeTab, phase, userQuery])

  // Poll precheck status while the draft order is still running checks.
  useEffect(() => {
    if (activeTab !== 'create' || order === null || phase !== 'precheck' || order.precheckFinished) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void fetchDmsOrderDetail(order.orderId, controller.signal)
        .then(payload => {
          if (controller.signal.aborted) return
          if (payload.ok) applyOrder(payload.order, !openedFromList)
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
  }, [activeTab, order, phase, openedFromList, d, props.maxStatements])

  // Load approval summary counts once precheck passes.
  useEffect(() => {
    if (activeTab !== 'create' || order === null || !order.canSubmitApproval || phase !== 'precheck') return
    const controller = new AbortController()
    void fetchDmsOrderConfirmInfo(order.orderId, controller.signal)
      .then(payload => {
        if (!controller.signal.aborted && payload.ok) setConfirmInfo(payload.confirmInfo)
      })
      .catch(() => {
        // Summary stays optional; the submit button still works.
      })
    return () => { controller.abort() }
  }, [activeTab, order?.orderId, order?.canSubmitApproval, order?.estimateAffectRows, phase])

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
      applyOrder(payload.order, !openedFromList)
    } catch (err) {
      setError(err instanceof Error ? err.message : d.orderActionFailed)
    } finally {
      setBusyAction(null)
    }
  }

  const handleOpenListOrder = async (item: DmsOrderListItem): Promise<void> => {
    if (openingListOrderId !== null) return
    setOpeningListOrderId(item.orderId)
    setError(null)
    try {
      const payload = await fetchDmsOrderDetail(item.orderId)
      if (!payload.ok) {
        setError(formatError(d, payload.failure.code, payload.failure.detail, props.maxStatements))
        return
      }
      setConfirmInfo(null)
      setEditingSql(false)
      setConfirmingClose(false)
      setShowChecksInDetail(false)
      setShowLogsInDetail(undefined)
      setOpenedFromList(true)
      applyOrder(payload.order, false)
      setActiveTab('create')
    } catch (err) {
      setError(err instanceof Error ? err.message : d.orderActionFailed)
    } finally {
      setOpeningListOrderId(null)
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
      setOpenedFromList(false)
      const detail = await fetchDmsOrderDetail(created.orderId)
      if (detail.ok) {
        applyOrder(detail.order, true)
        setRevisedSql(sql)
      } else {
        applyOrder({
          orderId: created.orderId,
          statusCode: 'new',
          statusDesc: d.orderStatusNew,
          realStatus: null,
          workflowStatusDesc: null,
          comment: comment.trim(),
          committer: null,
          gmtCreate: null,
          gmtModified: null,
          taskId: null,
          actualAffectRows: null,
          estimateAffectRows: parsedRows,
          execMode,
          classifyDesc: null,
          execModeDesc: null,
          riskLevel: null,
          targetDbName: null,
          targetEnvType: null,
          targetDbType: null,
          execSql: sql,
          rollbackSql: showRollback && rollbackSql.trim().length > 0 ? rollbackSql : null,
          relatedUsers: selectedUsers.map(user => user.nickName),
          workflowInstanceId: null,
          workflowStatusCode: null,
          workflowMessage: null,
          riskReasons: [],
          currentHandlers: [],
          rejectReason: null,
          auditNodes: [],
          logs: [],
          detailUrl: created.detailUrl,
          checks: [],
          precheckFinished: false,
          precheckPassed: false,
          canSubmitApproval: false,
        }, true)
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
      if (detail.ok) applyOrder(detail.order, !openedFromList)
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
      if (detail.ok) applyOrder(detail.order, !openedFromList)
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
      if (detail.ok) applyOrder(detail.order, !openedFromList)
      else applyOrder({ ...order, statusCode: 'closed', statusDesc: d.orderStatusClosed, canSubmitApproval: false }, !openedFromList)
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
      if (detail.ok) applyOrder(detail.order, !openedFromList)
      else applyOrder({ ...order, statusCode: 'toaudit', statusDesc: d.orderStatusApproving, canSubmitApproval: false }, !openedFromList)
    } catch (err) {
      setError(err instanceof Error ? err.message : d.orderActionFailed)
    } finally {
      setBusyAction(null)
    }
  }

  const handleResubmit = (): void => {
    if (order === null || !canResubmit || busyAction !== null) return
    const nextSql = order.execSql !== null && order.execSql.trim().length > 0 ? order.execSql : props.seedSql
    const nextRollback = order.rollbackSql ?? ''
    const nextComment = order.comment.trim().length > 0 ? order.comment.trim() : extractOrderCommentHint(nextSql)
    const nextRows = order.actualAffectRows ?? order.estimateAffectRows ?? estimateInsertAffectRows(nextSql)
    setSql(nextSql)
    setRollbackSql(nextRollback)
    setShowRollback(nextRollback.trim().length > 0)
    setComment(nextComment)
    setEstimateRows(nextRows !== null && nextRows > 0 ? String(nextRows) : '')
    setRevisedSql(nextSql)
    setOrder(null)
    setOpenedFromList(false)
    setConfirmInfo(null)
    setEditingSql(false)
    setConfirmingClose(false)
    setShowChecksInDetail(false)
    setShowLogsInDetail(undefined)
    setError(null)
    setActiveTab('create')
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

  const handleCopyDetailSql = (text: string): void => {
    void navigator.clipboard?.writeText(text)
      .then(() => {
        setCopiedSql(true)
        if (copySqlTimerRef.current !== null) window.clearTimeout(copySqlTimerRef.current)
        copySqlTimerRef.current = window.setTimeout(() => { setCopiedSql(false) }, 1600)
      })
      .catch(() => {})
  }

  const { headerExtra, body, footer } = useOrderDialogParts({
    copy: d,
    phase,
    activeTab,
    canSwitchToCreate,
    openedFromList,
    connectionName,
    database: props.database,
    isProd,
    sql,
    rollbackSql,
    showRollback,
    classify,
    execMode,
    comment,
    estimateRows,
    metadata,
    loadingMeta,
    userQuery,
    userResults,
    recentUsers: props.recentUsers,
    selectedUsers,
    searchingUsers,
    order,
    confirmInfo,
    editingSql,
    revisedSql,
    confirmingClose,
    busyAction,
    error,
    copiedOrderId,
    canCreate,
    orderList,
    orderListLoading,
    orderListFilter,
    orderListOnlyDataChange,
    orderListSearch,
    openingListOrderId,
    copiedSql,
    showChecksInDetail,
    showLogsInDetail,
    wrapSql,
    onToggleWrapSql: () => { setWrapSql(prev => !prev) },
    onTabChange: tab => {
      setError(null)
      if (tab === 'create' && activeTab === 'mine' && (openedFromList || phase === 'submitted') && props.canCreateFromCard !== false) {
        setOrder(null)
        setOpenedFromList(false)
        setConfirmInfo(null)
        setEditingSql(false)
        setConfirmingClose(false)
      }
      setActiveTab(tab)
    },
    onBackToList: () => {
      setError(null)
      setActiveTab('mine')
    },
    onListFilterChange: filter => {
      setOrderListFilter(filter)
      setOrderListPage(1)
    },
    onToggleOnlyDataChange: () => {
      setOrderListOnlyDataChange(prev => !prev)
      setOrderListPage(1)
    },
    onListSearchChange: setOrderListSearch,
    onListPageChange: setOrderListPage,
    onRefreshList: () => { setOrderListTick(prev => prev + 1) },
    onOpenListOrder: item => { void handleOpenListOrder(item) },
    onCopyDetailSql: handleCopyDetailSql,
    onToggleChecksInDetail: () => { setShowChecksInDetail(prev => !prev) },
    onToggleLogsInDetail: () => {
      setShowLogsInDetail(prev => {
        const current = prev ?? (order !== null && isRejectedOrFailedOrder(order))
        return !current
      })
    },
    onSqlChange: setSql,
    onRollbackSqlChange: setRollbackSql,
    onToggleRollback: () => { setShowRollback(prev => !prev) },
    onClassifyChange: setClassify,
    onExecModeChange: setExecMode,
    onCommentChange: setComment,
    onEstimateRowsChange: setEstimateRows,
    onUserQueryChange: setUserQuery,
    onAddUser: user => {
      setSelectedUsers(prev => prev.some(item => item.id === user.id) ? prev : [...prev, user])
      setUserQuery('')
      setUserResults([])
    },
    onRemoveUser: userId => {
      setSelectedUsers(prev => prev.filter(item => item.id !== userId))
    },
    onCreate: () => { void handleCreate() },
    onRefresh: () => { if (order !== null) void refreshOrder(order.orderId) },
    onSyncRows: () => { void handleSyncRows() },
    onToggleEditSql: setEditingSql,
    onRevisedSqlChange: setRevisedSql,
    onSubmitRevisedSql: () => { void handleSubmitRevisedSql() },
    onToggleConfirmClose: setConfirmingClose,
    onConfirmClose: () => { void handleConfirmClose() },
    onSubmitApproval: () => { void handleSubmitApproval() },
    onCopyOrderId: handleCopyOrderId,
    onResubmit: canResubmit ? handleResubmit : undefined,
    onClose: props.onClose,
  })

  return (
    <ModalDialog
      open
      onOpenChange={open => { if (!open) props.onClose() }}
      title={d.orderDialogTitle}
      titleIcon={<ShieldCheck size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />}
      headerExtra={headerExtra}
      footer={footer}
      size="md"
      closeLabel={d.close}
    >
      {body}
    </ModalDialog>
  )
}
