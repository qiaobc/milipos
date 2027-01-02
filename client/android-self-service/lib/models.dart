/// 商品（对接 /api/pos/products 的 ERP 字段口径）
class Product {
  final int skuId;
  final String skuCode;
  final String barCode;
  final String name;
  final String shortName;
  final double salePrice;
  final double memberPrice;
  final String unit;
  final String spec;
  final String categoryName;
  final String pyCode; // 拼音码，便于搜索
  final int manageType; // 1标品 2称重 3其他
  final double stockQty;
  // 电子秤店内码解析结果（仅扫码命中秤码时有值）
  final double scaleQty; // 秤上重量(kg)，金额码时为 0
  final double scaleAmount; // 秤上金额(元)，重量码时为 0
  final String scaleMode; // weight / amount / both
  final String image; // 商品图片：后台 /uploads/product/xxx.jpg 或完整 URL，空串=无图

  Product({
    required this.skuId,
    required this.skuCode,
    required this.barCode,
    required this.name,
    required this.shortName,
    required this.salePrice,
    required this.memberPrice,
    required this.unit,
    required this.spec,
    required this.categoryName,
    required this.pyCode,
    required this.manageType,
    required this.stockQty,
    this.scaleQty = 0,
    this.scaleAmount = 0,
    this.scaleMode = '',
    this.image = '',
  });

  factory Product.fromJson(Map<String, dynamic> j) {
    num n(dynamic v) => v == null ? 0 : (v is num ? v : num.tryParse('$v') ?? 0);
    return Product(
      skuId: n(j['sku_id']).toInt(),
      skuCode: '${j['sku_code'] ?? ''}',
      barCode: '${j['bar_code'] ?? ''}',
      name: '${j['name'] ?? ''}',
      shortName: '${j['short_name'] ?? j['name'] ?? ''}',
      salePrice: n(j['sale_price']).toDouble(),
      memberPrice: n(j['member_price']).toDouble(),
      unit: '${j['unit'] ?? ''}',
      spec: '${j['spec'] ?? ''}',
      categoryName: '${j['category_name'] ?? ''}',
      pyCode: '${j['py_code'] ?? ''}',
      manageType: n(j['manage_type']).toInt(),
      stockQty: n(j['stock_qty']).toDouble(),
      scaleQty: n(j['scale_qty']).toDouble(),
      scaleAmount: n(j['scale_amount']).toDouble(),
      scaleMode: '${j['scale_mode'] ?? ''}',
      image: '${j['image'] ?? ''}',
    );
  }

  Map<String, dynamic> toJson() => {
        'sku_id': skuId, 'sku_code': skuCode, 'bar_code': barCode,
        'name': name, 'short_name': shortName, 'sale_price': salePrice,
        'member_price': memberPrice, 'unit': unit, 'spec': spec,
        'category_name': categoryName, 'py_code': pyCode,
        'manage_type': manageType, 'stock_qty': stockQty,
        'scale_qty': scaleQty, 'scale_amount': scaleAmount, 'scale_mode': scaleMode,
        'image': image,
      };
}

/// 购物车行
class CartLine {
  final String clientId; // 本地行 id，促销试算回贴用
  final Product product;
  double qty;
  double price; // 单价（改价时修改；折扣走 discountRate，不改单价）
  double discountRate; // 0~100，100 表示不打折
  String stamp; // 促销印章：特/折/减/赠/会 等
  double lineDiscount;
  double memberDiscount;
  bool isGift; // 赠品行：结算上报 source='gift'，后台按 0 元入账
  String giftKind; // manual=手工赠送 / promo=促销赠品
  double? promoPrice; // 后台促销试算给出的促销单价（仅本地计价用，上报仍发档案价让后台重算促销）

  CartLine({
    required this.clientId,
    required this.product,
    required this.qty,
    required this.price,
    this.discountRate = 100,
    this.stamp = '',
    this.lineDiscount = 0,
    this.memberDiscount = 0,
    this.isGift = false,
    this.giftKind = '',
    this.promoPrice,
  });

  /// 本地行金额：赠品 0 元；有促销试算价时用促销价，否则按改价+折扣率算
  double get amount {
    if (isGift) return 0;
    final unit = promoPrice ?? (price * discountRate / 100);
    return unit * qty;
  }

  /// 上报后台的单价：始终发档案价/会员价或人工改价，促销由后台自行重算
  double get reportPrice => price;
}

/// 会员
class Member {
  final int id;
  final String name;
  final String phone;
  final String cardNo;
  final double balance;
  final int points;
  final String? categoryName;

  Member({
    required this.id,
    required this.name,
    required this.phone,
    required this.balance,
    required this.points,
    this.cardNo = '',
    this.categoryName,
  });

  factory Member.fromJson(Map<String, dynamic> j) {
    num n(dynamic v) => v == null ? 0 : (v is num ? v : num.tryParse('$v') ?? 0);
    return Member(
      id: n(j['id'] ?? j['member_id']).toInt(),
      name: '${j['name'] ?? j['memberName'] ?? ''}',
      phone: '${j['phone'] ?? j['mobile'] ?? ''}',
      cardNo: '${j['card_no'] ?? j['cardNo'] ?? ''}',
      balance: n(j['balance']).toDouble(),
      points: n(j['points']).toInt(),
      categoryName: j['memberCategory'] != null
          ? '${j['memberCategory']['name'] ?? ''}'
          : (j['category_name'] != null ? '${j['category_name']}' : null),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'phone': phone,
        'card_no': cardNo,
        'balance': balance,
        'points': points,
        'category_name': categoryName,
      };
}

/// 支付方式
class PayMethod {
  final String code;
  final String name;
  final bool rechargeAllowed;
  final bool channelReady;
  PayMethod(this.code, this.name, {this.rechargeAllowed = true, this.channelReady = true});
  factory PayMethod.fromJson(Map<String, dynamic> j) => PayMethod(
        '${j['code'] ?? ''}',
        '${j['name'] ?? ''}',
        rechargeAllowed: j['recharge_allowed'] != false,
        channelReady: j['channel_ready'] != false,
      );
}

/// 结算成功结果
class CheckoutResult {
  final int orderId;
  final String orderNo;
  final double payable;
  final double paid;
  final String localOrderNo;
  CheckoutResult({
    required this.orderId,
    required this.orderNo,
    required this.payable,
    required this.paid,
    required this.localOrderNo,
  });
  factory CheckoutResult.fromJson(Map<String, dynamic> j) {
    num n(dynamic v) => v == null ? 0 : (v is num ? v : num.tryParse('$v') ?? 0);
    return CheckoutResult(
      orderId: n(j['order_id']).toInt(),
      orderNo: '${j['order_no'] ?? ''}',
      payable: n(j['payable']).toDouble(),
      paid: n(j['paid']).toDouble(),
      localOrderNo: '${j['local_order_no'] ?? ''}',
    );
  }
}
