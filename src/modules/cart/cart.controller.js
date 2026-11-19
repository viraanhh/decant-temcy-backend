const Cart = require('./cart.model');
const CartItem = require('./cart_item.model');
const Product = require('../products/product.model');

const itemPk = CartItem.primaryKeyAttribute;

// Helper: get price by size (termasuk ukuran 10ml)
const getPriceBySizeMl = (product, size_ml) => {
  const priceMap = { 1: product.price_1ml, 2: product.price_2ml, 3: product.price_3ml, 5: product.price_5ml, 10: product.price_10ml };
  return priceMap[size_ml] || 0;
};

const stockMlOf = (product) => parseFloat(product.stock_ml) || 0;

// ml yang sudah ada di keranjang untuk produk ini (semua ukuran), kecuali satu baris
const mlInCart = async (cartId, productId, excludeItemId = null) => {
  const lines = await CartItem.findAll({ where: { cart_id: cartId, product_id: productId } });
  return lines
    .filter((l) => excludeItemId === null || String(l[itemPk]) !== String(excludeItemId))
    .reduce((sum, l) => sum + (parseInt(l.size_ml) || 0) * (parseInt(l.quantity) || 0), 0);
};

// Item hanya boleh diakses pemilik keranjangnya
const findOwnItem = async (userId, itemId) => {
  const cart = await Cart.findOne({ where: { user_id: userId } });
  if (!cart) return null;
  return CartItem.findOne({ where: { [itemPk]: itemId, cart_id: cart.cart_id } });
};

// Get cart
const getCart = async (req, res) => {
  try {
    let cart = await Cart.findOne({
      where: { user_id: req.user.user_id },
      include: [{ model: CartItem, as: 'items', include: [{ model: Product, as: 'product' }] }]
    });

    if (!cart) cart = await Cart.create({ user_id: req.user.user_id });

    return res.status(200).json({ cart });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Add to cart: validasi sisa ml, semua baris produk yang sama dihitung bersama
const addToCart = async (req, res) => {
  try {
    const { product_id } = req.body;
    const size_ml = parseInt(req.body.size_ml);
    const quantity = req.body.quantity === undefined ? 1 : parseInt(req.body.quantity);

    if (!product_id || !size_ml) {
      return res.status(400).json({ message: 'product_id dan size_ml wajib diisi' });
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      return res.status(400).json({ message: 'Jumlah tidak valid' });
    }

    const product = await Product.findByPk(product_id);
    if (!product || product.is_active === false) {
      return res.status(404).json({ message: 'Produk tidak ditemukan' });
    }

    const price = getPriceBySizeMl(product, size_ml);
    if (!price) return res.status(400).json({ message: 'Ukuran tidak tersedia' });

    let cart = await Cart.findOne({ where: { user_id: req.user.user_id } });
    if (!cart) cart = await Cart.create({ user_id: req.user.user_id });

    const existingItem = await CartItem.findOne({
      where: { cart_id: cart.cart_id, product_id, size_ml }
    });

    const newQty = (existingItem ? existingItem.quantity : 0) + quantity;
    const otherMl = await mlInCart(cart.cart_id, product_id, existingItem ? existingItem[itemPk] : null);
    
    const stock = stockMlOf(product);
    if (stock < 1) return res.status(400).json({ message: 'Stok produk habis' });

    const totalRequestedMl = (size_ml * newQty) + otherMl;

    if (totalRequestedMl > stock) {
      return res.status(400).json({ 
        message: `Stok tidak mencukupi. Sisa stok tersedia: ${Math.max(0, stock - otherMl)} ml` 
      });
    }

    if (existingItem) {
      await existingItem.update({ quantity: newQty });
    } else {
      await CartItem.create({ cart_id: cart.cart_id, product_id, size_ml, quantity, price });
    }

    return res.status(200).json({ message: 'Produk berhasil ditambahkan ke keranjang' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Update quantity: validasi sisa ml
const updateCartItem = async (req, res) => {
  try {
    const quantity = parseInt(req.body.quantity);
    if (!Number.isInteger(quantity)) {
      return res.status(400).json({ message: 'Jumlah tidak valid' });
    }

    const item = await findOwnItem(req.user.user_id, req.params.itemId);
    if (!item) return res.status(404).json({ message: 'Item tidak ditemukan' });

    if (quantity <= 0) {
      await item.destroy();
      return res.status(200).json({ message: 'Item dihapus dari keranjang' });
    }

    const product = await Product.findByPk(item.product_id);
    if (product) {
      const otherMl = await mlInCart(item.cart_id, item.item_product_id || item.product_id, item[itemPk]);
      const stock = stockMlOf(product);
      if (stock < 1) return res.status(400).json({ message: 'Stok produk habis' });

      const size_ml = parseInt(item.size_ml);
      const totalRequestedMl = (size_ml * quantity) + otherMl;

      if (totalRequestedMl > stock) {
        return res.status(400).json({ 
          message: `Stok tidak mencukupi. Sisa stok tersedia: ${Math.max(0, stock - otherMl)} ml` 
        });
      }
    }

    await item.update({ quantity });
    return res.status(200).json({ message: 'Keranjang berhasil diupdate' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Remove item
const removeCartItem = async (req, res) => {
  try {
    const item = await findOwnItem(req.user.user_id, req.params.itemId);
    if (!item) return res.status(404).json({ message: 'Item tidak ditemukan' });

    await item.destroy();
    return res.status(200).json({ message: 'Item berhasil dihapus' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { getCart, addToCart, updateCartItem, removeCartItem };