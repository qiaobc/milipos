-- 1.21.1 「允许配送」口径纠正
-- 语义：允许配送 = 这家机构能不能「给其他门店配货」，是总部 / 配送中心的属性；
--       门店（直营店 / 加盟店）只能被配送，不能对外配货。
-- 1.21.0 上线时把三个开关一律置 1，导致门店也被标成可配送，这里按机构类型纠正一次。
-- 机构类型：1=总部 2=直营店 3=加盟店 4=配送中心
UPDATE `store` SET `allow_delivery` = 1 WHERE `type` IN (1, 4) AND `is_deleted` = 0;
UPDATE `store` SET `allow_delivery` = 0 WHERE `type` NOT IN (1, 4) AND `is_deleted` = 0;
