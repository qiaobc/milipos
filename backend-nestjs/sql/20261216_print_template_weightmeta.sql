-- 打印模板：毛重/皮重/净重整块改为可自动隐藏的占位符 {{weightMeta}}
-- 已存在的模板同步更新；可重复执行（已替换过的再执行不影响）

UPDATE print_template
SET content = REPLACE(
      content,
      '<div>毛重：{{grossWeight}}　皮重：{{tareWeight}}　净重：{{netWeight}}</div>',
      '{{weightMeta}}'
    )
WHERE content LIKE '%毛重：{{grossWeight}}%';

-- 旧版「毛重/皮重/净重：{{grossWeight}} / {{tareWeight}} / {{netWeight}}」写法一并替换
UPDATE print_template
SET content = REPLACE(
      content,
      '<div>毛重/皮重/净重：{{grossWeight}} / {{tareWeight}} / {{netWeight}}</div>',
      '{{weightMeta}}'
    )
WHERE content LIKE '%毛重/皮重/净重：{{grossWeight}}%';
