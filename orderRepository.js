const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const databasePath = path.resolve(
  process.env.ORDER_DB_PATH || path.join(__dirname, 'data', 'orders.sqlite')
);
fs.mkdirSync(path.dirname(databasePath), { recursive: true });

const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name VARCHAR(255) NOT NULL CHECK(length(customer_name) BETWEEN 1 AND 255),
    customer_email VARCHAR(255) NOT NULL CHECK(length(customer_email) BETWEEN 1 AND 255),
    total_amount DECIMAL(10, 2) NOT NULL
      CHECK(total_amount >= 0 AND total_amount <= 99999999.99),
    status VARCHAR(50) NOT NULL DEFAULT 'pending'
      CHECK(status IN ('pending', 'completed', 'cancelled')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL,
    product_name VARCHAR(255) NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0 AND quantity <= 2147483647),
    unit_price DECIMAL(10, 2) NOT NULL CHECK(unit_price >= 0 AND unit_price <= 99999999.99),
    total_price DECIMAL(10, 2) NOT NULL CHECK(total_price >= 0 AND total_price <= 99999999.99)
  )
`);

const itemTableColumns = database.prepare('PRAGMA table_info(order_items)').all();
if (!itemTableColumns.some((column) => column.name === 'unit_cost')) {
  database.exec(`
    ALTER TABLE order_items
    ADD COLUMN unit_cost DECIMAL(10, 2) NOT NULL DEFAULT 0
      CHECK(unit_cost >= 0 AND unit_cost <= 99999999.99)
  `);
}

const orderColumns = `
  id, customer_name, customer_email, total_amount, status, created_at, updated_at
`;
const itemColumns = `
  id, order_id, product_id, product_name, quantity, unit_price, unit_cost, total_price
`;

function getItemsByOrderId(orderId) {
  return database.prepare(`
    SELECT ${itemColumns} FROM order_items WHERE order_id = ? ORDER BY id
  `).all(orderId);
}

function getById(id) {
  const order = database.prepare(`SELECT ${orderColumns} FROM orders WHERE id = ?`).get(id);
  return order ? { ...order, items: getItemsByOrderId(id) } : null;
}

function getAll() {
  const orders = database.prepare(`SELECT ${orderColumns} FROM orders ORDER BY id`).all();
  const items = database.prepare(`SELECT ${itemColumns} FROM order_items ORDER BY id`).all();
  const itemsByOrder = new Map();
  for (const item of items) {
    const orderItems = itemsByOrder.get(item.order_id) || [];
    orderItems.push(item);
    itemsByOrder.set(item.order_id, orderItems);
  }
  return orders.map((order) => ({
    ...order,
    items: itemsByOrder.get(order.id) || []
  }));
}

function transaction(callback) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

function orderTotal(items) {
  const totalCents = items.reduce(
    (sum, item) => sum + Math.round(item.unit_price * 100) * item.quantity,
    0
  );
  if (!Number.isSafeInteger(totalCents) || totalCents > 9999999999) {
    throw Object.assign(new Error('Order total exceeds the supported amount.'), { status: 400 });
  }
  return totalCents / 100;
}

function create(order) {
  return transaction(() => {
    const total = orderTotal(order.items);
    const result = database.prepare(`
      INSERT INTO orders (customer_name, customer_email, total_amount)
      VALUES (?, ?, ?)
    `).run(order.customer_name, order.customer_email, total);
    const orderId = Number(result.lastInsertRowid);
    const insertItem = database.prepare(`
      INSERT INTO order_items
        (order_id, product_id, product_name, quantity, unit_price, unit_cost, total_price)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of order.items) {
      insertItem.run(
        orderId,
        item.product_id,
        item.product_name,
        item.quantity,
        item.unit_price,
        item.unit_cost,
        Number((item.unit_price * item.quantity).toFixed(2))
      );
    }
    return getById(orderId);
  });
}

function updateStatus(id, status) {
  const result = database.prepare(`
    UPDATE orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `).run(status, id);
  return result.changes === 0 ? null : getById(id);
}

function remove(id) {
  return database.prepare('DELETE FROM orders WHERE id = ?').run(id).changes > 0;
}

function getItemById(id) {
  return database.prepare(`SELECT ${itemColumns} FROM order_items WHERE id = ?`).get(id);
}

function getAllItems() {
  return database.prepare(`SELECT ${itemColumns} FROM order_items ORDER BY id`).all();
}

function recalculateOrderTotal(orderId) {
  const totalCents = database.prepare(`
    SELECT COALESCE(SUM(ROUND(total_price * 100)), 0) AS total_cents
    FROM order_items WHERE order_id = ?
  `).get(orderId).total_cents;
  if (!Number.isSafeInteger(totalCents) || totalCents > 9999999999) {
    throw Object.assign(new Error('Order total exceeds the supported amount.'), { status: 400 });
  }
  database.prepare(`
    UPDATE orders SET total_amount = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `).run(totalCents / 100, orderId);
}

function createItem(item) {
  return transaction(() => {
    const result = database.prepare(`
      INSERT INTO order_items
        (order_id, product_id, product_name, quantity, unit_price, unit_cost, total_price)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      item.order_id,
      item.product_id,
      item.product_name,
      item.quantity,
      item.unit_price,
      item.unit_cost,
      Number((item.unit_price * item.quantity).toFixed(2))
    );
    recalculateOrderTotal(item.order_id);
    return getItemById(Number(result.lastInsertRowid));
  });
}

function updateItem(id, item) {
  return transaction(() => {
    const existing = getItemById(id);
    if (!existing) {
      return null;
    }
    database.prepare(`
      UPDATE order_items
      SET order_id = ?, product_id = ?, product_name = ?, quantity = ?,
          unit_price = ?, unit_cost = ?, total_price = ?
      WHERE id = ?
    `).run(
      item.order_id,
      item.product_id,
      item.product_name,
      item.quantity,
      item.unit_price,
      item.unit_cost,
      Number((item.unit_price * item.quantity).toFixed(2)),
      id
    );
    recalculateOrderTotal(existing.order_id);
    if (item.order_id !== existing.order_id) {
      recalculateOrderTotal(item.order_id);
    }
    return getItemById(id);
  });
}

function removeItem(id) {
  return transaction(() => {
    const existing = getItemById(id);
    if (!existing) {
      return false;
    }
    database.prepare('DELETE FROM order_items WHERE id = ?').run(id);
    recalculateOrderTotal(existing.order_id);
    return true;
  });
}

module.exports = {
  create,
  createItem,
  getAll,
  getAllItems,
  getById,
  getItemById,
  remove,
  removeItem,
  updateItem,
  updateStatus
};
