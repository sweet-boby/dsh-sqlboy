import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DMS_ORDER_MAX_TEXT_SQL_BYTES,
  dmsOrderDetailUrl,
  dmsOrderUrlForPlugin,
  estimateInsertAffectRows,
  extractOrderCommentHint,
  isDmsChangeSql,
  parseDmsActionAck,
  parseDmsClassifyList,
  parseDmsCreateOrderResponse,
  parseDmsExecModeList,
  parseDmsOrderDetail,
  parseDmsOrderList,
  parseDmsSubmitConfirmInfo,
  parseDmsUserSearch,
  validateCreateOrderInput,
} from '../lib/domain/dms-order.js'
import { DmsQueryError } from '../lib/domain/dms-target.js'

test('dmsOrderDetailUrl formats DATA_CORRECT detail URL', () => {
  assert.equal(
    dmsOrderDetailUrl(123456),
    'https://dms.aliyun.com/order/page/DATA_CORRECT/detail/123456',
  )
})

test('isDmsChangeSql detects write/ddl/multi-statement scripts and excludes read-only SQL', () => {
  assert.equal(isDmsChangeSql('UPDATE users SET status = 1 WHERE id = 10;'), true)
  assert.equal(isDmsChangeSql('SELECT 1; DELETE FROM temp_rows WHERE id = 2;'), true)
  assert.equal(isDmsChangeSql('SELECT 1; SHOW TABLES;'), false)
  assert.equal(isDmsChangeSql('-- just a comment\n   '), false)
  assert.equal(isDmsChangeSql(''), false)
  // Fallback path when statementRanges returns null (unterminated comment/string or DELIMITER).
  assert.equal(isDmsChangeSql('DELIMITER $$\nINSERT INTO t VALUES (1)$$'), true)
  assert.equal(isDmsChangeSql('SELECT 1 --no-space-comment'), false)
})

test('extractOrderCommentHint reads leading comment directive and stops at SQL body', () => {
  assert.equal(
    extractOrderCommentHint('-- dms: orders-prod\n-- comment: fix stuck order status\nUPDATE t SET s = 1'),
    'fix stuck order status',
  )
  assert.equal(
    extractOrderCommentHint('# COMMENT = backfill flag\nINSERT INTO t VALUES (1)'),
    'backfill flag',
  )
  assert.equal(
    extractOrderCommentHint('UPDATE t SET s = 1\n-- comment: ignored after SQL'),
    '',
  )
  assert.equal(extractOrderCommentHint('SELECT 1'), '')
})

test('estimateInsertAffectRows counts simple multi-row VALUES tuples safely', () => {
  assert.equal(
    estimateInsertAffectRows(
      "INSERT INTO `db`.`users` (id, name) VALUES (1, 'a, (b)'), (2, 'it''s'), (3, CONCAT('x\\')', 'y'));",
    ),
    3,
  )
  assert.equal(
    estimateInsertAffectRows('INSERT IGNORE INTO a VALUES (1); INSERT INTO b VALUES (2), (3);'),
    3,
  )
  assert.equal(estimateInsertAffectRows('INSERT INTO a (id) VALUES (1), /* note */ (2)'), 2)
  assert.equal(estimateInsertAffectRows('INSERT INTO a SELECT id FROM b;'), null)
  assert.equal(estimateInsertAffectRows('INSERT INTO a SET id = 1;'), null)
  assert.equal(estimateInsertAffectRows('UPDATE a SET id = 2 WHERE id = 1;'), null)
  assert.equal(estimateInsertAffectRows('INSERT INTO a VALUES (1); UPDATE b SET x = 1;'), null)
  assert.equal(estimateInsertAffectRows('INSERT INTO a (id) VALUES (1) ON DUPLICATE KEY UPDATE id = 2;'), null)
  assert.equal(estimateInsertAffectRows('INSERT INTO a VALUES (1'), null)
})

test('validateCreateOrderInput enforces required fields, UTF-8 byte ceiling, and positive rows', () => {
  const valid = {
    connectionId: 'dms:100:mysql',
    database: 'orders',
    sql: 'UPDATE orders SET status = 1 WHERE id = 1',
    comment: 'fix order',
    classify: 'data_fix',
    execMode: 'COMMITOR',
    estimateAffectRows: 1,
  }
  assert.equal(validateCreateOrderInput(valid), null)
  assert.match(validateCreateOrderInput({ ...valid, connectionId: ' ' }) ?? '', /connectionId/)
  assert.match(validateCreateOrderInput({ ...valid, database: '' }) ?? '', /database/)
  assert.match(validateCreateOrderInput({ ...valid, sql: '  ' }) ?? '', /sql/)
  assert.match(validateCreateOrderInput({ ...valid, comment: '' }) ?? '', /comment/)
  assert.match(validateCreateOrderInput({ ...valid, classify: '' }) ?? '', /classify/)
  assert.match(validateCreateOrderInput({ ...valid, execMode: '' }) ?? '', /execMode/)
  assert.match(validateCreateOrderInput({ ...valid, estimateAffectRows: 0 }) ?? '', /estimateAffectRows/)
  assert.match(validateCreateOrderInput({ ...valid, estimateAffectRows: 1.5 }) ?? '', /estimateAffectRows/)

  // Multi-byte UTF-8 characters push byteLength past DMS_ORDER_MAX_TEXT_SQL_BYTES even with fewer chars.
  const multibyteSql = '中'.repeat(Math.ceil(DMS_ORDER_MAX_TEXT_SQL_BYTES / 3) + 1)
  assert.equal(multibyteSql.length < DMS_ORDER_MAX_TEXT_SQL_BYTES, true)
  assert.match(validateCreateOrderInput({ ...valid, sql: multibyteSql }) ?? '', /bytes/)
})

test('parseDmsClassifyList, parseDmsExecModeList, and parseDmsUserSearch normalize DMS payloads', () => {
  assert.deepEqual(
    parseDmsClassifyList(JSON.stringify({
      success: true,
      root: [
        { key: 'data_fix', value: 'Data Fix' },
        { key: 'data_fix', value: 'Duplicate' },
        'Other',
      ],
    })),
    [
      { key: 'data_fix', value: 'Data Fix' },
      { key: 'Other', value: 'Other' },
    ],
  )
  assert.deepEqual(
    parseDmsExecModeList(JSON.stringify({
      success: true,
      root: [{ code: 'COMMITOR', desc: 'Submitter executes' }],
    })),
    [{ key: 'COMMITOR', value: 'Submitter executes' }],
  )
  assert.throws(
    () => parseDmsClassifyList(JSON.stringify({ success: false, message: 'denied' })),
    err => err instanceof DmsQueryError && err.code === 'gateway-error' && err.message === 'denied',
  )

  assert.deepEqual(
    parseDmsUserSearch(JSON.stringify({
      success: true,
      root: [
        { id: 1001, nickName: 'Alice', loginName: 'alice', uid: 'u-1' },
        { id: '1001', nickName: 'Alice Dup' },
        { userId: 1002, name: 'Bob' },
        { id: 0, nickName: 'Invalid' },
      ],
    })),
    [
      { id: 1001, nickName: 'Alice', loginName: 'alice', uid: 'u-1' },
      { id: 1002, nickName: 'Bob' },
    ],
  )
})

test('parseDmsCreateOrderResponse supports array and scalar orderId and rejects failures', () => {
  assert.deepEqual(
    parseDmsCreateOrderResponse(JSON.stringify({ success: true, root: [987654] })),
    { orderId: 987654 },
  )
  assert.deepEqual(
    parseDmsCreateOrderResponse(JSON.stringify({ success: true, root: '987655' })),
    { orderId: 987655 },
  )
  assert.throws(
    () => parseDmsCreateOrderResponse(JSON.stringify({ success: false, errorMessage: 'bad sql' })),
    err => err instanceof DmsQueryError && err.message === 'bad sql',
  )
  assert.throws(
    () => parseDmsCreateOrderResponse(JSON.stringify({ success: true, root: [] })),
    DmsQueryError,
  )
})

test('parseDmsOrderDetail extracts metadata, unwraps SQL_REVIEW JSON, and computes readiness', () => {
  const detail = JSON.stringify({
    success: true,
    root: {
      id: 445566,
      statusCode: 'new',
      statusDesc: 'Pending Precheck',
      workflowStatusDesc: 'Not Submitted',
      comment: 'fix invoice',
      committer: 'alice',
      gmtCreate: '2026-12-31 10:00:00',
      pluginParam: { estimateAffectRows: 3 },
      pluginExtraData: {
        execMode: 'COMMITOR',
        dcConfigDO: { currentTaskId: 7788 },
        dcTaskDO: { actualAffectRows: 2 },
        taskCheckDOList: [
          { checkType: 'SQL_REVIEW', checkTypeDesc: 'SQL Review', checkStatus: 'RUNNING', checkResult: '' },
        ],
      },
    },
  })

  const freshChecks = JSON.stringify({
    success: true,
    root: {
      taskCheckDOList: [
        {
          checkType: 'SQL_REVIEW',
          checkTypeDesc: 'SQL Review',
          checkStatus: 'SUCCESS',
          checkResult: JSON.stringify({ message: 'All rules passed' }),
        },
        {
          checkType: 'AFFECT_ROWS',
          checkTypeDesc: 'Affect Rows',
          checkStatus: 'WARN',
          checkResult: 'Estimated 3, actual 2',
        },
      ],
    },
  })

  const ready = parseDmsOrderDetail(detail, freshChecks)
  assert.equal(ready.orderId, 445566)
  assert.equal(ready.taskId, 7788)
  assert.equal(ready.actualAffectRows, 2)
  assert.equal(ready.estimateAffectRows, 3)
  assert.equal(ready.execMode, 'COMMITOR')
  assert.equal(ready.detailUrl, 'https://dms.aliyun.com/order/page/DATA_CORRECT/detail/445566')
  assert.deepEqual(ready.checks, [
    { step: 'SQL_REVIEW', label: 'SQL Review', status: 'PASS', message: 'All rules passed' },
    { step: 'AFFECT_ROWS', label: 'Affect Rows', status: 'WARN', message: 'Estimated 3, actual 2' },
  ])
  assert.equal(ready.precheckFinished, true)
  assert.equal(ready.precheckPassed, true)
  assert.equal(ready.canSubmitApproval, true)

  const running = parseDmsOrderDetail(detail)
  assert.equal(running.precheckFinished, false)
  assert.equal(running.precheckPassed, false)
  assert.equal(running.canSubmitApproval, false)

  const failed = parseDmsOrderDetail(
    detail,
    JSON.stringify({
      success: true,
      root: {
        taskCheckDOList: [
          { checkType: 'SQL_REVIEW', checkTypeDesc: 'SQL Review', checkStatus: 'FAIL', checkResult: 'Missing WHERE' },
        ],
      },
    }),
  )
  assert.equal(failed.precheckFinished, true)
  assert.equal(failed.precheckPassed, false)
  assert.equal(failed.canSubmitApproval, false)
})

test('parseDmsSubmitConfirmInfo and parseDmsActionAck handle success and error responses', () => {
  assert.deepEqual(
    parseDmsSubmitConfirmInfo(JSON.stringify({
      success: true,
      root: {
        dbNum: 1,
        sqlNum: 2,
        sqlNumOfSuccess: 2,
        totalAffectRows: 5,
        estimateAffectRows: 5,
        ignoreAffectRows: false,
      },
    })),
    {
      dbNum: 1,
      sqlNum: 2,
      sqlNumOfSuccess: 2,
      totalAffectRows: 5,
      estimateAffectRows: 5,
      ignoreAffectRows: false,
    },
  )

  assert.doesNotThrow(() => parseDmsActionAck(JSON.stringify({ success: true })))
  assert.throws(
    () => parseDmsActionAck(JSON.stringify({ success: false, errorMessage: 'state mismatch' })),
    err => err instanceof DmsQueryError && err.code === 'gateway-error' && err.message === 'state mismatch',
  )
  assert.throws(() => parseDmsActionAck('{invalid'), DmsQueryError)
})

test('parseDmsOrderDetail maps live checkStep codes and parseDmsOrderList handles pagination and plugin URLs', () => {
  const detail = JSON.stringify({
    success: true,
    root: { id: 8811, statusCode: 'closed', statusDesc: 'Closed', comment: 'backfill' },
  })
  const liveChecks = JSON.stringify({
    success: true,
    root: [
      { checkStep: 'SQL_PARSE', checkStatus: 'SUCCESS' },
      { checkStep: 'SQL_TYPE_CHECK', checkStatus: 'SUCCESS' },
    ],
  })
  const parsed = parseDmsOrderDetail(detail, liveChecks)
  assert.deepEqual(parsed.checks, [
    { step: 'SQL_PARSE', label: 'SQL 拆分', status: 'PASS', message: '' },
    { step: 'SQL_TYPE_CHECK', label: '类型检查', status: 'PASS', message: '' },
  ])
  assert.equal(parsed.precheckFinished, true)
  assert.equal(parsed.precheckPassed, true)

  assert.equal(dmsOrderUrlForPlugin(10, 'PERM_APPLY'), 'https://dms.aliyun.com/order/page/APPLY_AUTH/detail/10')
  assert.equal(dmsOrderUrlForPlugin(11, 'DATA_EXPORT'), 'https://dms.aliyun.com/order/page/DATA_EXPORT/detail/11')
  assert.equal(dmsOrderUrlForPlugin(12, 'DC_COMMON'), 'https://dms.aliyun.com/order/page/DATA_CORRECT/detail/12')

  const listPage = parseDmsOrderList(JSON.stringify({
    success: true,
    root: {
      countVO: { totalCount: 28 },
      result: [
        {
          id: 901,
          pluginType: 'DC_COMMON',
          comment: 'Add rows',
          committer: 'Alice',
          gmtCreate: '2026-12-31 10:00:00',
          gmtModified: '2026-12-31 10:05:00',
          statusCode: 'toaudit',
          statusDesc: 'Approving',
          handlerUserNickList: ['Bob', ''],
        },
        {
          id: 902,
          pluginType: 'PERM_APPLY',
          comment: 'DB permission',
          statusCode: 'closed',
          statusDesc: 'Closed',
        },
      ],
    },
  }), 1, 15)
  assert.equal(listPage.totalCount, 28)
  assert.equal(listPage.pageNumber, 1)
  assert.equal(listPage.pageSize, 15)
  assert.equal(listPage.items.length, 2)
  assert.deepEqual(listPage.items[0].handlerNames, ['Bob'])
  assert.equal(listPage.items[0].detailUrl, 'https://dms.aliyun.com/order/page/DATA_CORRECT/detail/901')
  assert.equal(listPage.items[1].detailUrl, 'https://dms.aliyun.com/order/page/APPLY_AUTH/detail/902')
  assert.throws(() => parseDmsOrderList(JSON.stringify({ success: false, message: 'denied' }), 1, 15), DmsQueryError)
})

test('parseDmsOrderDetail extracts realStatus, SQL, metadata, HTML-stripped risk reasons, audit rejection reason, and logs', () => {
  const detail = JSON.stringify({
    success: true,
    root: {
      id: 7001,
      statusCode: 'closed',
      statusDesc: 'Closed by daily bot',
      workflowStatusDesc: 'Closed',
      workflowInstanceId: 9001,
      comment: 'Backfill config rows',
      committer: 'Alice',
      gmtCreate: '2026-12-18 14:00:00',
      gmtModified: '2026-12-19 05:00:00',
      relatedUserNickList: ['Alice', 'Bob'],
      pluginParam: {
        classifyDesc: 'Config Fix',
        execModeDesc: 'Last auditor runs',
        estimateAffectRows: 200,
      },
      pluginExtraData: {
        realStatus: 'reject',
        databaseList: [{
          searchName: 'app_db@prod.example.test:3306 [Orders]',
          envType: 'product',
          dbType: 'mysql',
        }],
        dcConfigDO: {
          currentTaskId: 3344,
          riskInfo: { riskLevel: 'high' },
        },
        dcTaskDO: { actualAffectRows: 250000 },
        detailDO: {
          exeSQL: 'UPDATE orders SET status = 2 WHERE id < 500000;',
          rbSQL: 'UPDATE orders SET status = 1 WHERE id < 500000;',
        },
        taskCheckDOList: [
          { checkStep: 'SQL_REVIEW', checkStatus: 'SUCCESS', checkResult: '{"message":"OK"}' },
        ],
      },
    },
  })
  const workflowRaw = JSON.stringify({
    success: true,
    root: {
      workflowInsCode: 'REJECT',
      runtimeMessage: 'Approval rejected',
      reasons: ['<span style="color: red;">High risk: update &gt; 100k rows<br></span>', '<b>Review required</b>'],
      currentHandlers: [{ nickName: 'Carol' }],
    },
  })
  const auditRaw = JSON.stringify({
    success: true,
    root: {
      auditNodeVOList: [
        {
          nodeId: 1,
          wfNodeName: 'Team Lead',
          nodeStatus: 'SUCCESS',
          operUserName: 'Bob',
          operTime: '2026-12-18 14:02:00',
          operComment: 'Approved',
          auditUserList: [{ auditUserName: 'Bob' }],
        },
        {
          nodeId: 2,
          wfNodeName: 'Admin',
          nodeStatus: 'FAIL',
          operUserName: 'Carol',
          operTime: '2026-12-18 14:05:00',
          operComment: 'Batch too large, split into chunks',
          auditUserList: [{ auditUserName: 'Carol' }],
        },
      ],
    },
  })
  const logsRaw = JSON.stringify({
    success: true,
    root: [
      { gmtCreate: '2026-12-18 14:00:00', userNick: 'Alice', logLevel: 'INFO', logContent: 'Order created' },
      { gmtCreate: '2026-12-18 14:05:00', userNick: 'Carol', logLevel: 'WARN', logContent: 'Order rejected' },
    ],
  })

  const parsed = parseDmsOrderDetail(detail, null, { workflowRaw, auditRaw, logsRaw })
  assert.equal(parsed.realStatus, 'reject')
  assert.equal(parsed.gmtModified, '2026-12-19 05:00:00')
  assert.equal(parsed.classifyDesc, 'Config Fix')
  assert.equal(parsed.execModeDesc, 'Last auditor runs')
  assert.equal(parsed.riskLevel, 'high')
  assert.equal(parsed.targetDbName, 'app_db@prod.example.test:3306 [Orders]')
  assert.equal(parsed.targetEnvType, 'product')
  assert.equal(parsed.targetDbType, 'mysql')
  assert.equal(parsed.execSql, 'UPDATE orders SET status = 2 WHERE id < 500000;')
  assert.equal(parsed.rollbackSql, 'UPDATE orders SET status = 1 WHERE id < 500000;')
  assert.deepEqual(parsed.relatedUsers, ['Alice', 'Bob'])
  assert.equal(parsed.workflowInstanceId, 9001)
  assert.equal(parsed.workflowStatusCode, 'REJECT')
  assert.equal(parsed.workflowMessage, 'Approval rejected')
  assert.deepEqual(parsed.riskReasons, ['High risk: update > 100k rows', 'Review required'])
  assert.deepEqual(parsed.currentHandlers, ['Carol'])
  assert.equal(parsed.rejectReason, 'Batch too large, split into chunks')
  assert.equal(parsed.auditNodes.length, 2)
  assert.equal(parsed.auditNodes[1].status, 'FAIL')
  assert.equal(parsed.logs.length, 2)
  assert.equal(parsed.logs[1].level, 'WARN')
})
