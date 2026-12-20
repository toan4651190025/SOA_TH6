const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const databasePath = path.resolve(
  process.env.PRODUCT_DB_PATH || path.join(__dirname, 'data', 'products.sqlite')
);
fs.mkdirSync(path.dirname(databasePath), { recursive: true });

const database = new DatabaseSync(databasePath);
database.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name VARCHAR(255) NOT NULL CHECK(length(name) BETWEEN 1 AND 255),
    description TEXT NOT NULL,
    price DECIMAL(10, 2) NOT NULL
      CHECK(price >= 0 AND price <= 99999999.99 AND round(price, 2) = price),
    quantity INTEGER NOT NULL CHECK(quantity >= 0 AND quantity <= 2147483647),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);

const productColumns = database.prepare('PRAGMA table_info(products)').all();
if (!productColumns.some((column) => column.name === 'cost')) {
  database.exec(`
    ALTER TABLE products
    ADD COLUMN cost DECIMAL(10, 2) NOT NULL DEFAULT 0
      CHECK(cost >= 0 AND cost <= 99999999.99 AND round(cost, 2) = cost)
  `);
}

const selectColumns = `
  id,
  name,
  description,
  price,
  cost,
  quantity,
  created_at,
  updated_at
`;

function getAll() {
  return database.prepare(`SELECT ${selectColumns} FROM products ORDER BY id`).all();
}

function getById(id) {
  return database.prepare(`SELECT ${selectColumns} FROM products WHERE id = ?`).get(id);
}

function create(product) {
  const result = database.prepare(`
    INSERT INTO products (name, description, price, cost, quantity)
    VALUES (?, ?, ?, ?, ?)
  `).run(product.name, product.description, product.price, product.cost ?? 0, product.quantity);

  return getById(Number(result.lastInsertRowid));
}

function update(id, product) {
  const result = database.prepare(`
    UPDATE products
    SET name = ?, description = ?, price = ?, cost = ?, quantity = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(product.name, product.description, product.price, product.cost, product.quantity, id);

  return result.changes === 0 ? null : getById(id);
}

function remove(id) {
  return database.prepare('DELETE FROM products WHERE id = ?').run(id).changes > 0;
}

module.exports = { create, getAll, getById, remove, update };
