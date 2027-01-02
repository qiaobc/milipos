-- 2.23c 授权对象改为弹窗多选：上万条 id 需要长文本字段（原 varchar(300/500) 装不下）
ALTER TABLE sys_user
  MODIFY COLUMN scope_store_ids MEDIUMTEXT NULL COMMENT '机构数据范围指定机构id csv（data_scope=3 生效）',
  MODIFY COLUMN scope_salesman_ids MEDIUMTEXT NULL COMMENT '指定业务员id csv（salesman_scope=2 生效）',
  MODIFY COLUMN scope_supplier_ids MEDIUMTEXT NULL COMMENT '指定供应商id csv（空=不限）',
  MODIFY COLUMN scope_category_ids MEDIUMTEXT NULL COMMENT '指定商品类别id csv（空=不限）';
