const Product = require('../modules/products/product.model');

// ml yang dipakai satu baris pesanan/keranjang: ukuran x jumlah
const mlOf = (item) => (parseInt(item.size_ml) || 0) * (parseInt(item.quantity) || 0);

// Total ml yang dibutuhkan per produk (semua ukuran dihitung bersama)
const mlNeededByProduct = (items = []) => {
  const need = {};
  items.forEach((it) => {
    need[it.product_id] = (need[it.product_id] || 0) + mlOf(it);
  });
  return need;
};

// Kembalikan pesan error kalau stok tidak cukup, atau null kalau aman
const checkStockMl = async (items = []) => {
  const need = mlNeededByProduct(items);
  for (const [productId, ml] of Object.entries(need)) {
    const p = await Product.findByPk(productId);
    if (!p || p.is_active === false) return 'Produk tidak ditemukan';
    const have = parseFloat(p.stock_ml) || 0;
    if (have < 1) return `Stok ${p.product_name} habis`;
    if (ml > have) {
      return `Stok ${p.product_name} tidak cukup (sisa ${have} ml, dibutuhkan ${ml} ml)`;
    }
  }
  return null;
};

// Kurangi stok (ml) dan tambah jumlah terjual
const deductStockMl = async (items = []) => {
  for (const item of items) {
    const p = await Product.findByPk(item.product_id);
    if (!p) continue;
    const next = Math.max(0, (parseFloat(p.stock_ml) || 0) - mlOf(item));
    await p.update({
      stock_ml: next,
      sold_count: (p.sold_count || 0) + (parseInt(item.quantity) || 0)
    });
  }
};

// Kembalikan stok (ml) saat pesanan batal/kedaluwarsa. Panggil sekali per pesanan.
const restoreStockMl = async (items = []) => {
  for (const item of items) {
    const p = await Product.findByPk(item.product_id);
    if (!p) continue;
    const next = (parseFloat(p.stock_ml) || 0) + mlOf(item);
    await p.update({
      stock_ml: next,
      stock_ml_initial: Math.max(parseFloat(p.stock_ml_initial) || 0, next),
      sold_count: Math.max(0, (p.sold_count || 0) - (parseInt(item.quantity) || 0))
    });
  }
};

module.exports = { mlOf, checkStockMl, deductStockMl, restoreStockMl };