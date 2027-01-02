-- ============================================================
-- 升级 2.23：用户详细信息（基础信息 + 授权信息）
-- 执行一次即可（列已存在则跳过本文件的 ALTER 部分）
-- ============================================================

ALTER TABLE `sys_user`
  ADD COLUMN `user_code` varchar(20) NULL COMMENT '用户编码',
  ADD COLUMN `department` varchar(50) NULL COMMENT '所属部门',
  ADD COLUMN `duty` varchar(50) NULL COMMENT '职务',
  ADD COLUMN `contact_phone` varchar(20) NULL COMMENT '联系电话',
  ADD COLUMN `address` varchar(120) NULL COMMENT '地址',
  ADD COLUMN `person_types` varchar(100) NULL COMMENT '人员类型，逗号分隔：operator,salesman,cashier,supervisor,picker,delivery,buyer',
  ADD COLUMN `hide_prices` varchar(50) NULL COMMENT '屏蔽价格：cost,wholesale,delivery',
  ADD COLUMN `col_public` tinyint(4) NOT NULL DEFAULT '0' COMMENT '列设置权限：1允许公共列设置',
  ADD COLUMN `data_scope` tinyint(4) NOT NULL DEFAULT '2' COMMENT '数据权限机构范围：1全部机构 2本机构及下级 3指定机构',
  ADD COLUMN `scope_store_ids` varchar(300) NULL COMMENT '数据权限指定机构ID，逗号分隔',
  ADD COLUMN `salesman_scope` tinyint(4) NOT NULL DEFAULT '1' COMMENT '数据权限业务员范围：1全部业务员 2指定业务员',
  ADD COLUMN `scope_salesman_ids` varchar(300) NULL COMMENT '指定业务员ID，逗号分隔',
  ADD COLUMN `scope_supplier_ids` varchar(500) NULL COMMENT '查看指定供应商ID，逗号分隔，空=不限',
  ADD COLUMN `scope_category_ids` varchar(500) NULL COMMENT '查看指定商品类别ID，逗号分隔，空=不限',
  ADD COLUMN `purchase_price_up_limit` int(11) NOT NULL DEFAULT '0' COMMENT '标品采购单据进价调高上限%，0-999，0=不允许调高',
  ADD COLUMN `fresh_price_up_limit` int(11) NOT NULL DEFAULT '0' COMMENT '生鲜采购单据进价调高上限%，0-999，0=不允许调高',
  ADD COLUMN `wholesale_price_down_limit` int(11) NOT NULL DEFAULT '0' COMMENT '批发单据单价调低上限%，0-99，0=不允许调低',
  ADD UNIQUE KEY `uk_user_code` (`user_code`);

-- 存量用户回填编码：id+1000，五位补零（id=1 → 01001）
UPDATE `sys_user` SET `user_code` = LPAD(`id` + 1000, 5, '0') WHERE `user_code` IS NULL OR `user_code` = '';

-- 存量用户按角色初始化人员类型：老板/店长/超管 → 操作员，店员 → 收银员
UPDATE `sys_user` SET `person_types` = 'operator' WHERE (`person_types` IS NULL OR `person_types`='') AND `user_type` IN (1,3);
UPDATE `sys_user` SET `person_types` = 'cashier'  WHERE (`person_types` IS NULL OR `person_types`='') AND `user_type` = 2;
