-- 打印模板：为每个未删除的门店补齐「入库单 / 退货单」默认模板
-- 已存在同门店同类型模板则跳过，可重复执行
-- 执行前请先执行 20261215_print_template.sql 建表

INSERT INTO print_template (store_id, code, name, title, content, config, is_default, status)
SELECT s.id, 'receipt', '入库单-A4标准版', '采 购 入 库 单',
'<div class="meta"><div>单据号：{{receiptNo}}</div><div>收货日期：{{receiveDate}}</div><div>供应商：{{supplierName}}（{{supplierCode}}）</div><div>收货仓库：{{warehouseName}}</div><div>来源订单：{{orderNo}}</div><div>业务员：{{buyer}}</div>{{weightMeta}}<div>制单人：{{operatorCode}} {{operatorName}}</div><div>审核人：{{auditByCode}} {{auditBy}}</div><div>审核时间：{{auditAt}}</div><div>打印次数：{{printCount}}</div><div>备注：{{remark}}</div></div>',
'{"paper":"A4","fontFamily":"sans-serif","fontSize":12,"titleSize":18,"columns":["idx","barcode","productName","spec","unitName","qty","price","amount","productionDate","expireDate"],"signatures":["operator","auditor","receiver","warehouse","supplier"],"showStamp":true,"stampText":"审 核 通 过"}',
1, 1
FROM store s
WHERE s.is_deleted = 0
  AND NOT EXISTS (SELECT 1 FROM print_template p WHERE p.store_id = s.id AND p.code = 'receipt');

INSERT INTO print_template (store_id, code, name, title, content, config, is_default, status)
SELECT s.id, 'return', '退货单-A4标准版', '采 购 退 货 单',
'<div class="meta"><div>单据号：{{returnNo}}</div><div>收货日期：{{receiveDate}}</div><div>供应商：{{supplierName}}（{{supplierCode}}）</div><div>收货仓库：{{warehouseName}}</div><div>来源订单：{{orderNo}}</div><div>业务员：{{buyer}}</div>{{weightMeta}}<div>制单人：{{operatorCode}} {{operatorName}}</div><div>审核人：{{auditByCode}} {{auditBy}}</div><div>审核时间：{{auditAt}}</div><div>打印次数：{{printCount}}</div><div>备注：{{remark}}</div></div>',
'{"paper":"A4","fontFamily":"sans-serif","fontSize":12,"titleSize":18,"columns":["idx","barcode","productName","spec","unitName","qty","price","amount","productionDate","expireDate"],"signatures":["operator","auditor","receiver","warehouse","supplier"],"showStamp":true,"stampText":"审 核 通 过"}',
1, 1
FROM store s
WHERE s.is_deleted = 0
  AND NOT EXISTS (SELECT 1 FROM print_template p WHERE p.store_id = s.id AND p.code = 'return');
