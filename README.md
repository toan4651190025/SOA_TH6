# JWT Auth Demo

An Express REST API exercise demonstrating an Express Router, JWT login, and authentication middleware. User data is an in-memory sample in `db.js`, not a production database.

## Product Management Service

The product service runs as a separate process on port `3001` by default and stores products in its own SQLite database (`data/products.sqlite`). It validates the same JWTs as the auth service using the shared `JWT_SECRET`; start the auth service first to obtain a token. The built-in `node:sqlite` module requires Node.js 22.13 or newer.

1. Configure `JWT_SECRET` in `.env` as described above.
2. Start the authentication service with `npm start`.
3. In another terminal, start the product service with `npm run start:products`.
4. Send the JWT as `Authorization: Bearer <token>` with each product request.

Product endpoints (base URL: `http://localhost:3001`):

| Method | Path | Result |
| --- | --- | --- |
| `GET` | `/products` | List products |
| `GET` | `/products/:id` | Get one product |
| `POST` | `/products` | Create a product (`201`) |
| `PUT` | `/products/:id` | Replace a product |
| `DELETE` | `/products/:id` | Delete a product (`204`) |

`POST` and `PUT` accept JSON with all product fields except the generated ID and timestamps:

```json
{
  "name": "Keyboard",
  "description": "Mechanical keyboard",
  "price": 89.99,
  "cost": 55.00,
  "quantity": 12
}
```

`cost` is the purchase price per unit. It defaults to zero when omitted for backward compatibility. Set `PRODUCT_PORT` to change the service port or `PRODUCT_DB_PATH` to change its database file. Existing products are migrated with a cost of zero and can be updated with their actual purchase cost.

## Order Management Service

The order service runs independently on port `3002` by default and stores orders and order items in its own SQLite database (`data/orders.sqlite`). It uses the same JWT authentication middleware as the authentication and product services. Order creation and order-item changes query the product service to verify stock and save the product name, selling price, and purchase cost as an order-time snapshot.

1. Configure the shared `JWT_SECRET` in `.env`.
2. Start the authentication service with `npm start`.
3. Start the product service with `npm run start:products`.
4. Start the order service with `npm run start:orders`.
5. Open `http://localhost:3002` for the order-management demo dashboard, then sign in with the auth service account.
6. API clients must send the JWT as `Authorization: Bearer <token>` with each protected request.

Order endpoints (base URL: `http://localhost:3002`):

| Method | Path | Result |
| --- | --- | --- |
| `GET` | `/orders` | List orders, including their items |
| `GET` | `/orders/:id` | Get one order and its items |
| `POST` | `/orders` | Create an order after checking inventory (`201`) |
| `PUT` | `/orders/:id` | Update the status (`pending`, `completed`, or `cancelled`) |
| `DELETE` | `/orders/:id` | Delete an order and its items (`204`) |
| `GET` | `/order_items` | List all order items |
| `GET` | `/order_items/:id` | Get one order item |
| `POST` | `/order_items` | Add an item after checking inventory (`201`) |
| `PUT` | `/order_items/:id` | Replace an item after checking inventory |
| `DELETE` | `/order_items/:id` | Delete an item (`204`) |

Create an order with customer information and one or more requested product quantities:

```json
{
  "customer_name": "Ada Lovelace",
  "customer_email": "ada@example.com",
  "items": [
    { "product_id": 1, "quantity": 2 }
  ]
}
```

Add or replace an order item with `order_id`, `product_id`, and `quantity`. Order totals are calculated from the saved item prices and recalculated when items change. Set `ORDER_PORT` to change the service port, `ORDER_DB_PATH` to change its database file, or `PRODUCT_SERVICE_URL` to point to a product service running at a different URL (default `http://localhost:3001`). The built-in `node:sqlite` module requires Node.js 22.13 or newer.

## Reporting Service

The reporting service runs independently on port `3003` and stores reporting snapshots in its own SQLite database (`data/reports.sqlite`). It validates the same JWT and reads product and order data from their service APIs, forwarding the caller's token. Start the authentication, product, and order services first:

1. Start the authentication service with `npm start`.
2. Start the product service with `npm run start:products`.
3. Start the order service with `npm run start:orders`.
4. Start the reporting service with `npm run start:reports`.
5. Open `http://localhost:3002` and sign in. The dashboard's **Báo cáo kinh doanh** section generates and displays reports.

Reporting endpoints (base URL: `http://localhost:3003`; every `/reports` endpoint requires a Bearer JWT):

| Method | Path | Result |
| --- | --- | --- |
| `GET` | `/reports/products` | List reports aggregated by product, including current stock |
| `GET` | `/reports/products/:id` | Get a product report by product ID |
| `POST` | `/reports/products` | Refresh product reports from product and order services (`201`) |
| `DELETE` | `/reports/products/:id` | Delete all report rows for a product ID (`204`) |
| `GET` | `/reports/orders` | List order reports |
| `GET` | `/reports/orders/:id` | Get an order report by order ID |
| `POST` | `/reports/orders` | Refresh reports from the order service (`201`) |
| `DELETE` | `/reports/orders/:id` | Delete an order report by order ID (`204`) |

Financial totals and quantities sold include only `completed` orders. Pending and cancelled orders remain visible in order reports with zero recognized revenue, cost, and profit. Product reports include all products, even products with no completed sales. Profit is revenue minus cost. Product cost is snapshotted on each order item when an order is created or edited, so later product cost changes do not rewrite historical reports. Existing order items are migrated with cost zero because their original purchase cost was not recorded; set product costs before creating new orders for accurate profit calculations. After order statuses or source records change, send `POST` to the report endpoints again to refresh their snapshots.

Set `REPORT_PORT`, `REPORT_DB_PATH`, `PRODUCT_SERVICE_URL`, and `ORDER_SERVICE_URL` to configure the service. Relative database paths are resolved from the process working directory. Node.js 22.13 or newer is required for the built-in SQLite module.

## Run locally

1. Copy `.env.example` to `.env` and set a long, random `JWT_SECRET`.
2. Run `npm install`.
3. Run `npm start` (or `npm run dev` for automatic restart).
4. The service listens at `http://localhost:3000` by default.

## Purchase workflow (Bài thực hành số 6)

The order dashboard connects the product, order, and report services in one client workflow:

1. `GET /products` on the product service loads available products.
2. `POST /orders` on the order service creates the order with customer information.
3. `POST /order_items` adds each requested product to the order.
4. `PUT /products/:id` updates the remaining stock with the complete product payload.
5. `PUT /orders/:id` changes the order status to `completed` after payment and shipping are confirmed.
6. `POST /reports/orders` and `POST /reports/products` refresh reporting snapshots.

The dashboard rolls back the newly created order if a later workflow step fails. The order service also accepts `POST /orders` without an `items` array so the client can create the order first and add items in a separate request.

Sample credentials: username `admin`, password `123456`. For the login request, send the password as MD5 (`e10adc3949ba59abbe56e057f20f883e`) or Base64 (`MTIzNDU2`).

## API

### Login and issue a JWT

Send `POST /` with JSON:

```json
{
  "userName": "admin",
  "password": "MTIzNDU2"
}
```

A successful response contains a three-part JWT in `token`, its type (`Bearer`), and its lifetime (3600 seconds).

### Authenticate a JWT

Send `GET /auth` with the header `Authorization: Bearer <token>`. A valid token returns `authenticated: true`; a missing, invalid, or expired token returns HTTP 401.

### Protected Hello World API

Send `GET /hello` with the same Bearer token. The response includes `Hello World`. This route uses the JWT verification middleware.

## Postman quick test

1. Create a `POST http://localhost:3000/` request. Select **Body → raw → JSON**, enter the login JSON above, and send it.
2. Copy the complete value of the response's `token` field.
3. Create a `GET http://localhost:3000/auth` request. Under **Authorization**, choose **Bearer Token** and paste the token into the Token field.
4. Repeat with `GET http://localhost:3000/hello`.

> Base64 is encoding, not encryption, and MD5 is not appropriate for protecting passwords in production. This exercise accepts those formats to match the assignment. Real applications should use HTTPS and a password hashing algorithm such as Argon2 or bcrypt, and store user accounts in a database.
