const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const databasePath = path.resolve(
  process.env.REPORT_DB_PATH || path.join(__dirname, 'data', 'reports.sqlite')
);
fs.mkdirSync(path.dirname(databasePath), { recursive: true });

const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS orders_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL UNIQUE,
    status VARCHAR(50) NOT NULL,
    order_created_at TEXT NOT NULL,
    total_revenue DECIMAL(10, 2) NOT NULL
      CHECK(total_revenue >= 0 AND total_revenue <= 99999999.99),
    total_cost DECIMAL(10, 2) NOT NULL
      CHECK(total_cost >= 0 AND total_cost <= 99999999.99),
    total_profit DECIMAL(10, 2) NOT NULL
      CHECK(total_profit >= -99999999.99 AND total_profit <= 99999999.99),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS product_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_report_id INTEGER REFERENCES orders_reports(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL,
    product_name VARCHAR(255) NOT NULL,
    inventory_quantity INTEGER NOT NULL CHECK(inventory_quantity >= 0),
    total_sold INTEGER NOT NULL CHECK(total_sold >= 0),
    revenue DECIMAL(10, 2) NOT NULL
      CHECK(revenue >= 0 AND revenue <= 99999999.99),
    cost DECIMAL(10, 2) NOT NULL CHECK(cost >= 0 AND cost <= 99999999.99),
    profit DECIMAL(10, 2) NOT NULL
      CHECK(profit >= -99999999.99 AND profit <= 99999999.99),
    UNIQUE(order_report_id, product_id)
  );
  CREATE INDEX IF NOT EXISTS idx_product_reports_product_id
    ON product_reports(product_id);
`);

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

function saveOrders(sourceOrders) {
  const upsert = database.prepare(`
    INSERT INTO orders_reports
      (order_id, status, order_created_at, total_revenue, total_cost, total_profit, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(order_id) DO UPDATE SET
      status = excluded.status,
      order_created_at = excluded.order_created_at,
      total_revenue = excluded.total_revenue,
      total_cost = excluded.total_cost,
      total_profit = excluded.total_profit,
      updated_at = CURRENT_TIMESTAMP
  `);

  for (const order of sourceOrders) {
    const revenue = order.status === 'completed' ? order.total_revenue : 0;
    const cost = order.status === 'completed' ? order.total_cost : 0;
    upsert.run(order.id, order.status, order.created_at, revenue, cost, revenue - cost);
  }
}

function syncOrders(sourceOrders) {
  return transaction(() => {
    saveOrders(sourceOrders);
    return getAllOrders();
  });
}

function syncProducts(products, sourceOrders) {
  return transaction(() => {
    saveOrders(sourceOrders);
    database.exec('DELETE FROM product_reports WHERE order_report_id IS NULL');

    const findOrderReport = database.prepare(
      'SELECT id FROM orders_reports WHERE order_id = ?'
    );
    const insertProductReport = database.prepare(`
      INSERT INTO product_reports
        (order_report_id, product_id, product_name, inventory_quantity,
         total_sold, revenue, cost, profit)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(order_report_id, product_id) DO UPDATE SET
        product_name = excluded.product_name,
        inventory_quantity = excluded.inventory_quantity,
        total_sold = excluded.total_sold,
        revenue = excluded.revenue,
        cost = excluded.cost,
        profit = excluded.profit
    `);

    for (const product of products) {
      if (sourceOrders.length === 0) {
        insertProductReport.run(
          null,
          product.id,
          product.name,
          product.quantity,
          0,
          0,
          0,
          0
        );
        continue;
      }

      for (const order of sourceOrders) {
        const orderReport = findOrderReport.get(order.id);
        const soldItem = order.status === 'completed'
          ? order.items.find((item) => item.product_id === product.id)
          : null;
        const totalSold = soldItem ? soldItem.quantity : 0;
        const revenue = soldItem ? soldItem.revenue : 0;
        const cost = soldItem ? soldItem.cost : 0;
        insertProductReport.run(
          orderReport.id,
          product.id,
          product.name,
          product.quantity,
          totalSold,
          revenue,
          cost,
          revenue - cost
        );
      }
    }

    return getAllProducts();
  });
}

function getAllOrders() {
  return database.prepare(`
    SELECT id, order_id, status, order_created_at, total_revenue,
           total_cost, total_profit, updated_at
    FROM orders_reports ORDER BY order_id
  `).all();
}

function getOrderById(orderId) {
  return database.prepare(`
    SELECT id, order_id, status, order_created_at, total_revenue,
           total_cost, total_profit, updated_at
    FROM orders_reports WHERE order_id = ?
  `).get(orderId);
}

function removeOrder(orderId) {
  return database.prepare('DELETE FROM orders_reports WHERE order_id = ?').run(orderId).changes > 0;
}

function getAllProducts() {
  return database.prepare(`
    SELECT product_id AS id, product_id, product_name,
           MAX(inventory_quantity) AS inventory_quantity,
           SUM(total_sold) AS total_sold,
           SUM(revenue) AS revenue,
           SUM(cost) AS cost,
           SUM(profit) AS profit,
           COUNT(DISTINCT order_report_id) AS order_count,
           MAX(updated_at) AS updated_at
    FROM (
      SELECT pr.*, COALESCE(orr.updated_at, '') AS updated_at
      FROM product_reports pr
      LEFT JOIN orders_reports orr ON orr.id = pr.order_report_id
    )
    GROUP BY product_id, product_name
    ORDER BY product_id
  `).all();
}

function getProductById(productId) {
  return getAllProducts().find((report) => report.product_id === productId);
}

function removeProduct(productId) {
  return database.prepare('DELETE FROM product_reports WHERE product_id = ?')
    .run(productId).changes > 0;
}

module.exports = {
  getAllOrders,
  getAllProducts,
  getOrderById,
  getProductById,
  removeOrder,
  removeProduct,
  syncOrders,
  syncProducts
};
