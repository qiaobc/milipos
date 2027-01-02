"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DATA_IO_TYPES = void 0;
exports.findType = findType;
exports.enumLabel = enumLabel;
const STATUS = { 启用: 1, 停用: 0 };
exports.DATA_IO_TYPES = [
    {
        key: 'products', name: '商品档案', perm: 'product:list', unique: ['barcode'],
        fields: [
            { key: 'sku', title: '商品编码', max: 64, sample: 'SK300001', note: '留空自动生成' },
            { key: 'barcode', title: '国际条码', required: true, max: 50, sample: '6901234567890', note: '唯一键，已存在则更新该商品' },
            { key: 'name', title: '商品名称', required: true, max: 200, sample: '可口可乐 330ml' },
            { key: 'spec', title: '规格', max: 50, sample: '330ml' },
            { key: 'categoryName', title: '商品类别', required: true, ref: 'category', sample: '酒水饮料', note: '已存在的类别名称或编码' },
            { key: 'brandName', title: '品牌', ref: 'brand', sample: '可口可乐' },
            { key: 'supplierName', title: '供应商', ref: 'supplier', sample: '菏泽宏发供应链管理供应链有限公司' },
            { key: 'unitName', title: '单位', ref: 'unit', sample: '瓶', note: '留空默认「个」' },
            { key: 'salePrice', title: '零售价', type: 'num', required: true, sample: '3.50' },
            { key: 'memberPrice', title: '会员价', type: 'num', sample: '3.20' },
            { key: 'costPrice', title: '进价', type: 'num', sample: '2.40' },
            { key: 'purchaseFactor', title: '采购因子', type: 'int', sample: '1' },
            { key: 'deliveryFactor', title: '配送因子', type: 'int', sample: '1' },
            { key: 'wholesaleFactor', title: '批发因子', type: 'int', sample: '1' },
            { key: 'shelfLifeDays', title: '保质期天数', type: 'int', sample: '270' },
            { key: 'isWeigh', title: '是否称重', type: 'bool', sample: '否' },
            { key: 'status', title: '商品状态', type: 'enum', enumMap: { 新品: 1, 正常: 2, 停购: 3, 停售: 4, 淘汰: 5 }, sample: '正常' },
            { key: 'mnemonic', title: '助记码', max: 20, sample: 'KKKL' },
            { key: 'remark', title: '备注', max: 200 },
        ],
    },
    {
        key: 'categories', name: '商品类别', perm: 'product:category', unique: ['name', 'parentName'],
        fields: [
            { key: 'code', title: '类别编码', max: 30, sample: '010101' },
            { key: 'name', title: '类别名称', required: true, max: 100, sample: '叶菜类' },
            { key: 'parentName', title: '上级类别', ref: 'category', sample: '蔬菜', note: '留空为一级类别' },
            { key: 'sort', title: '排序', type: 'int', sample: '0' },
            { key: 'status', title: '状态', type: 'enum', enumMap: STATUS, sample: '启用' },
        ],
    },
    {
        key: 'brands', name: '商品品牌', perm: 'product:brand', unique: ['name'],
        fields: [
            { key: 'code', title: '品牌编码', max: 30, sample: 'B001' },
            { key: 'name', title: '品牌名称', required: true, max: 100, sample: '可口可乐' },
            { key: 'status', title: '状态', type: 'enum', enumMap: STATUS, sample: '启用' },
        ],
    },
    {
        key: 'units', name: '商品单位', perm: 'product:unit', unique: ['name'],
        fields: [
            { key: 'name', title: '单位名称', required: true, max: 50, sample: '瓶', note: '如 个/瓶/箱/公斤' },
        ],
    },
    {
        key: 'suppliers', name: '供应商', perm: 'supplier:list', unique: ['name'],
        fields: [
            { key: 'code', title: '供应商编码', max: 30, sample: 'GYS001' },
            { key: 'name', title: '供应商名称', required: true, max: 100, sample: '菏泽宏发供应链管理有限公司' },
            { key: 'supplierType', title: '供应商类型', type: 'enum', enumMap: { 经销: 1, 代销: 2, 联营: 3, 租赁: 4 }, sample: '经销' },
            { key: 'contact', title: '联系人', max: 50, sample: '王经理' },
            { key: 'phone', title: '联系电话', max: 30, sample: '13800001234' },
            { key: 'settlementType', title: '结算方式', type: 'enum', enumMap: { 现结: 1, 月结: 2, 代销: 3 }, sample: '月结' },
            { key: 'address', title: '地址', max: 200 },
            { key: 'mnemonic', title: '助记码', max: 20 },
            { key: 'status', title: '状态', type: 'enum', enumMap: STATUS, sample: '启用' },
        ],
    },
    {
        key: 'members', name: '会员档案', perm: 'member:list', unique: ['phone'],
        fields: [
            { key: 'memberNo', title: '会员号', max: 50, sample: 'M001', note: '留空自动生成' },
            { key: 'name', title: '会员姓名', required: true, max: 50, sample: '张三' },
            { key: 'phone', title: '手机号', required: true, max: 20, sample: '13800009999', note: '唯一键，已存在则更新' },
            { key: 'gender', title: '性别', type: 'enum', enumMap: { 未知: 0, 男: 1, 女: 2 }, sample: '男' },
            { key: 'birthday', title: '生日', type: 'date', sample: '1990-05-20' },
            { key: 'cardNo', title: '卡号', max: 50 },
            { key: 'levelName', title: '会员等级', ref: 'memberLevel', sample: '金卡' },
            { key: 'status', title: '状态', type: 'enum', enumMap: STATUS, sample: '启用' },
        ],
    },
    {
        key: 'wholesale', name: '批发客户', perm: 'wholesale:customer', unique: ['code'],
        fields: [
            { key: 'code', title: '客户编码', required: true, max: 50, sample: 'PF002', note: '唯一键，已存在则更新' },
            { key: 'name', title: '客户名称', required: true, max: 100, sample: '王记超市' },
            { key: 'levelName', title: '客户等级', ref: 'wholesaleLevel', sample: '一级批发商' },
            { key: 'area', title: '所属区域', max: 50, sample: '临沂兰山' },
            { key: 'contact', title: '联系人', max: 50, sample: '王老板' },
            { key: 'phone', title: '联系电话', max: 30, sample: '13800001111' },
            { key: 'address', title: '地址', max: 200 },
            { key: 'remark', title: '备注', max: 200 },
            { key: 'status', title: '状态', type: 'enum', enumMap: STATUS, sample: '启用' },
        ],
    },
    {
        key: 'warehouses', name: '仓库档案', perm: 'warehouse:list', unique: ['code'],
        fields: [
            { key: 'code', title: '仓库编码', required: true, max: 50, sample: 'CK001', note: '唯一键，已存在则更新' },
            { key: 'name', title: '仓库名称', required: true, max: 100, sample: '罗庄店常温仓' },
            { key: 'storeName', title: '所属门店', ref: 'store', sample: '临沂罗庄店', note: '填门店名称或编码；总部编码 000' },
            { key: 'category', title: '仓库分类', max: 30, sample: '常温仓', note: '常温仓/冷藏仓/冷冻仓' },
            { key: 'area', title: '面积(㎡)', type: 'num', sample: '120' },
            { key: 'manager', title: '负责人', max: 50 },
            { key: 'phone', title: '联系电话', max: 30 },
            { key: 'address', title: '地址', max: 200 },
            { key: 'isDefault', title: '是否主仓', type: 'bool', sample: '否' },
            { key: 'status', title: '状态', type: 'enum', enumMap: STATUS, sample: '启用' },
        ],
    },
    {
        key: 'stores', name: '门店档案', perm: 'store:list', unique: ['code'],
        fields: [
            { key: 'code', title: '门店编码', required: true, max: 50, sample: '003', note: '唯一键；3 位数字，总部固定 000，门店 001~999' },
            { key: 'name', title: '门店名称', required: true, max: 100, sample: '临沂河东店' },
            { key: 'region', title: '所属区域', max: 100, sample: '临沂河东' },
            { key: 'category', title: '门店分类', max: 50, sample: '直营店' },
            { key: 'property', title: '门店性质', max: 50, sample: '租赁' },
            { key: 'phone', title: '联系电话', max: 20, sample: '0539-8888888' },
            { key: 'address', title: '地址', max: 200, sample: '临沂市河东区解放路 1 号' },
            { key: 'supervisor', title: '店长/督导', max: 50, sample: '王五' },
            { key: 'mnemonic', title: '助记码', max: 50, sample: 'LYHD' },
            { key: 'status', title: '状态', type: 'enum', enumMap: STATUS, sample: '启用', note: '有销售记录的门店只能停用，不能删除' },
        ],
    },
    {
        key: 'users', name: '员工账号', perm: 'system:user', unique: ['username'],
        fields: [
            { key: 'username', title: '登录账号', required: true, max: 50, sample: 'cashier02', note: '唯一键，已存在则更新资料（不改密码）' },
            { key: 'realName', title: '姓名', required: true, max: 50, sample: '李四' },
            { key: 'password', title: '初始密码', max: 50, note: '新增时留空默认 123456；更新时忽略' },
            { key: 'phone', title: '手机号', max: 20 },
            { key: 'storeName', title: '所属门店', ref: 'store', sample: '临沂罗庄店', note: '留空为总部' },
            { key: 'userType', title: '账号类型', type: 'enum', enumMap: { 老板: 1, 店员: 2, 管理员: 3 }, sample: '店员' },
            { key: 'status', title: '状态', type: 'enum', enumMap: STATUS, sample: '启用' },
        ],
    },
];
function findType(key) {
    const t = exports.DATA_IO_TYPES.find((x) => x.key === key);
    if (!t)
        throw new Error('不支持的导入类型：' + key);
    return t;
}
function enumLabel(f, v) {
    if (!f.enumMap)
        return v == null ? '' : String(v);
    for (const [label, val] of Object.entries(f.enumMap)) {
        if (String(val) === String(v))
            return label;
    }
    return v == null ? '' : String(v);
}
//# sourceMappingURL=data-io.defs.js.map