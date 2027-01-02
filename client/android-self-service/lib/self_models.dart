import 'models.dart';

/// 自助机购物车行
class SelfCartItem {
  final Product product;
  double qty;
  double price;

  SelfCartItem({required this.product, required this.qty, required this.price});

  double get amount => qty * price;

  Map<String, dynamic> toCheckoutItem() => {
        'sku_id': product.skuId,
        'qty': qty,
        'price': price,
      };
}
