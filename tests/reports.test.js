const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { login, startTestServer } = require('./testServer');

test('report APIs generate product inventory and completed-order financial reports', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'report-service-'));
  const authServer = await startTestServer();
  const productServer = await startTestServer({
    entryPoint: 'productService.js',
    env: { PRODUCT_DB_PATH: path.join(directory, 'products.sqlite') }
  });
  const orderServer = await startTestServer({
    entryPoint: 'orderService.js',
    env: {
      ORDER_DB_PATH: path.join(directory, 'orders.sqlite'),
      PRODUCT_SERVICE_URL: productServer.baseUrl
    }
  });
  const reportServer = await startTestServer({
    entryPoint: 'reportService.js',
    env: {
      REPORT_DB_PATH: path.join(directory, 'reports.sqlite'),
      PRODUCT_SERVICE_URL: productServer.baseUrl,
      ORDER_SERVICE_URL: orderServer.baseUrl
    }
  });
  const orderOnlyReportServer = await startTestServer({
    entryPoint: 'reportService.js',
    env: {
      REPORT_DB_PATH: path.join(directory, 'orders-only-reports.sqlite'),
      PRODUCT_SERVICE_URL: 'http://127.0.0.1:1',
      ORDER_SERVICE_URL: orderServer.baseUrl
    }
  });

  try {
    const preflight = await fetch(`${reportServer.baseUrl}/reports/orders`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:3002' }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:3002');

    const { body: loginBody } = await login(authServer.baseUrl);
    const headers = {
      Authorization: `Bearer ${loginBody.token}`,
      'Content-Type': 'application/json'
    };

    const unauthorized = await fetch(`${reportServer.baseUrl}/reports/orders`);
    assert.equal(unauthorized.status, 401);

    const createProduct = async (name, price, cost, quantity) => {
      const response = await fetch(`${productServer.baseUrl}/products`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name, description: `${name} description`, price, cost, quantity })
      });
      assert.equal(response.status, 201);
      return response.json();
    };
    const keyboard = await createProduct('Keyboard', 100, 60, 12);
    const mouse = await createProduct('Mouse', 40, 15, 20);
    const monitor = await createProduct('Monitor', 300, 180, 5);

    const createOrder = async (customerName, items) => {
      const response = await fetch(`${orderServer.baseUrl}/orders`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          customer_name: customerName,
          customer_email: `${customerName.toLowerCase()}@example.com`,
          items
        })
      });
      assert.equal(response.status, 201);
      return response.json();
    };
    const completedOrder = await createOrder('Completed', [
      { product_id: keyboard.id, quantity: 2 },
      { product_id: mouse.id, quantity: 1 }
    ]);
    assert.equal(completedOrder.items[0].unit_cost, 60);
    assert.equal(completedOrder.items[1].unit_cost, 15);

    const keyboardUpdate = await fetch(`${productServer.baseUrl}/products/${keyboard.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        name: keyboard.name,
        description: keyboard.description,
        price: keyboard.price,
        cost: 80,
        quantity: keyboard.quantity
      })
    });
    assert.equal(keyboardUpdate.status, 200);

    const pendingOrder = await createOrder('Pending', [
      { product_id: keyboard.id, quantity: 1 }
    ]);
    const markCompleted = await fetch(`${orderServer.baseUrl}/orders/${completedOrder.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ status: 'completed' })
    });
    assert.equal(markCompleted.status, 200);
    const markCancelled = await fetch(`${orderServer.baseUrl}/orders/${pendingOrder.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ status: 'cancelled' })
    });
    assert.equal(markCancelled.status, 200);

    const independentOrderReport = await fetch(
      `${orderOnlyReportServer.baseUrl}/reports/orders`,
      { method: 'POST', headers }
    );
    assert.equal(independentOrderReport.status, 201);

    const createOrderReports = await fetch(`${reportServer.baseUrl}/reports/orders`, {
      method: 'POST',
      headers
    });
    assert.equal(createOrderReports.status, 201);
    const orderReportResult = await createOrderReports.json();
    assert.equal(orderReportResult.count, 2);

    const orderReportResponse = await fetch(
      `${reportServer.baseUrl}/reports/orders/${completedOrder.id}`,
      { headers }
    );
    assert.equal(orderReportResponse.status, 200);
    const orderReport = await orderReportResponse.json();
    assert.equal(orderReport.total_revenue, 240);
    assert.equal(orderReport.total_cost, 135);
    assert.equal(orderReport.total_profit, 105);

    const cancelledReportResponse = await fetch(
      `${reportServer.baseUrl}/reports/orders/${pendingOrder.id}`,
      { headers }
    );
    const cancelledReport = await cancelledReportResponse.json();
    assert.equal(cancelledReport.total_revenue, 0);
    assert.equal(cancelledReport.total_cost, 0);
    assert.equal(cancelledReport.total_profit, 0);

    const createProductReports = await fetch(`${reportServer.baseUrl}/reports/products`, {
      method: 'POST',
      headers
    });
    assert.equal(createProductReports.status, 201);
    const productReportResult = await createProductReports.json();
    assert.equal(productReportResult.count, 3);

    const keyboardReportResponse = await fetch(
      `${reportServer.baseUrl}/reports/products/${keyboard.id}`,
      { headers }
    );
    assert.equal(keyboardReportResponse.status, 200);
    const keyboardReport = await keyboardReportResponse.json();
    assert.equal(keyboardReport.total_sold, 2);
    assert.equal(keyboardReport.inventory_quantity, 12);
    assert.equal(keyboardReport.revenue, 200);
    assert.equal(keyboardReport.cost, 120);
    assert.equal(keyboardReport.profit, 80);

    const monitorReportResponse = await fetch(
      `${reportServer.baseUrl}/reports/products/${monitor.id}`,
      { headers }
    );
    const monitorReport = await monitorReportResponse.json();
    assert.equal(monitorReport.total_sold, 0);
    assert.equal(monitorReport.inventory_quantity, 5);
    assert.equal(monitorReport.profit, 0);

    const deleteSoldProduct = await fetch(
      `${productServer.baseUrl}/products/${keyboard.id}`,
      { method: 'DELETE', headers }
    );
    assert.equal(deleteSoldProduct.status, 204);
    const archivedProductReports = await fetch(`${reportServer.baseUrl}/reports/products`, {
      method: 'POST',
      headers
    });
    assert.equal(archivedProductReports.status, 201);
    const archivedKeyboard = (await archivedProductReports.json()).reports
      .find((report) => report.product_id === keyboard.id);
    assert.ok(archivedKeyboard);
    assert.equal(archivedKeyboard.inventory_quantity, 0);
    assert.equal(archivedKeyboard.total_sold, 2);

    const refreshedReports = await fetch(`${reportServer.baseUrl}/reports/products`, {
      method: 'POST',
      headers
    });
    assert.equal(refreshedReports.status, 201);
    assert.equal((await refreshedReports.json()).count, 3);

    const deleteProductReport = await fetch(
      `${reportServer.baseUrl}/reports/products/${mouse.id}`,
      { method: 'DELETE', headers }
    );
    assert.equal(deleteProductReport.status, 204);
    const missingProductReport = await fetch(
      `${reportServer.baseUrl}/reports/products/${mouse.id}`,
      { headers }
    );
    assert.equal(missingProductReport.status, 404);

    const deleteOrderReport = await fetch(
      `${reportServer.baseUrl}/reports/orders/${completedOrder.id}`,
      { method: 'DELETE', headers }
    );
    assert.equal(deleteOrderReport.status, 204);
    const missingOrderReport = await fetch(
      `${reportServer.baseUrl}/reports/orders/${completedOrder.id}`,
      { headers }
    );
    assert.equal(missingOrderReport.status, 404);
  } finally {
    await orderOnlyReportServer.stop();
    await reportServer.stop();
    await orderServer.stop();
    await productServer.stop();
    await authServer.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
