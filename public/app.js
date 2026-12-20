const AUTH_URL = 'http://localhost:3000';
const PRODUCT_URL = 'http://localhost:3001';
const REPORT_URL = 'http://localhost:3003';
const TOKEN_KEY = 'orderdesk.jwt';

const loginView = document.querySelector('#login-view');
const dashboardView = document.querySelector('#dashboard-view');
const loginForm = document.querySelector('#login-form');
const loginMessage = document.querySelector('#login-message');
const logoutButton = document.querySelector('#logout-button');
const dashboardMessage = document.querySelector('#dashboard-message');
const productsBody = document.querySelector('#products-body');
const ordersBody = document.querySelector('#orders-body');
const productSelect = document.querySelector('#order-product');
const orderQuantity = document.querySelector('#order-quantity');
const orderPreview = document.querySelector('#order-preview');
const productReportsBody = document.querySelector('#product-reports-body');
const orderReportsBody = document.querySelector('#order-reports-body');
const amount = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
let products = [];

function formatAmount(value) {
  return `${amount.format(Number(value))} ₫`;
}

function encodePassword(password) {
  const bytes = new TextEncoder().encode(password);
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function setMessage(element, message, isError = false) {
  element.textContent = message;
  if (element === dashboardMessage) {
    element.classList.toggle('error', isError);
    element.classList.toggle('hidden', !message);
  }
}

async function request(url, options = {}) {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const headers = { ...(options.headers || {}) };
  if (options.body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(url, { ...options, headers });
  } catch (error) {
    throw new Error(`Không kết nối được đến ${new URL(url).host}. Hãy kiểm tra service đang chạy.`);
  }

  if (!response.ok) {
    let message = `Yêu cầu thất bại (${response.status}).`;
    try {
      const body = await response.json();
      if (body.message) message = body.message;
    } catch (error) {
      // Keep the HTTP status when an error response has no JSON body.
    }
    if (response.status === 401 && token) {
      showLogin('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    }
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

function showDashboard(userName) {
  loginView.classList.add('hidden');
  dashboardView.classList.remove('hidden');
  logoutButton.classList.remove('hidden');
  document.querySelector('#welcome-user').textContent = userName || 'bạn';
  refreshDashboard();
}

function showLogin(message = '') {
  sessionStorage.removeItem(TOKEN_KEY);
  dashboardView.classList.add('hidden');
  loginView.classList.remove('hidden');
  logoutButton.classList.add('hidden');
  setMessage(loginMessage, message);
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  setMessage(loginMessage, '');
  const form = new FormData(loginForm);
  const button = loginForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await request(`${AUTH_URL}/`, {
      method: 'POST',
      body: JSON.stringify({
        userName: form.get('userName'),
        password: encodePassword(form.get('password'))
      })
    });
    sessionStorage.setItem(TOKEN_KEY, result.token);
    showDashboard(form.get('userName'));
  } catch (error) {
    setMessage(loginMessage, error.message);
  } finally {
    button.disabled = false;
  }
});

logoutButton.addEventListener('click', () => {
  showLogin();
  loginForm.reset();
  loginForm.elements.userName.value = 'admin';
  loginForm.elements.password.value = '';
  setMessage(loginMessage, '');
});

document.querySelector('#refresh-button').addEventListener('click', refreshDashboard);

async function refreshDashboard() {
  dashboardMessage.classList.add('hidden');
  try {
    const [orderData, productData] = await Promise.all([
      request('/orders'),
      request(`${PRODUCT_URL}/products`)
    ]);
    products = productData;
    renderProducts();
    renderOrders(orderData);
    renderProductOptions();
    document.querySelector('#order-count').textContent = orderData.length;
    document.querySelector('#product-count').textContent = productData.length;
    document.querySelector('#orders-count').textContent = `${orderData.length} đơn hàng`;
    document.querySelector('#stock-count').textContent = `${productData.length} sản phẩm`;
    const revenue = orderData
      .filter((order) => order.status !== 'cancelled')
      .reduce((sum, order) => sum + Number(order.total_amount), 0);
    document.querySelector('#revenue-total').textContent = formatAmount(revenue);
    updateOrderPreview();
  } catch (error) {
    setMessage(dashboardMessage, error.message, true);
    return;
  }

  try {
    const [productReports, orderReports] = await Promise.all([
      request(`${REPORT_URL}/reports/products`),
      request(`${REPORT_URL}/reports/orders`)
    ]);
    renderReports(productReports, orderReports);
  } catch (error) {
    setMessage(dashboardMessage, `Không tải được báo cáo: ${error.message}`, true);
  }
}

function renderProducts() {
  const empty = document.querySelector('#products-empty');
  empty.classList.toggle('hidden', products.length > 0);
  productsBody.innerHTML = products.map((product) => {
    const stockClass = product.quantity === 0 ? 'out' : product.quantity < 4 ? 'low' : '';
    return `<tr>
      <td><span class="product-name">${escapeHtml(product.name)}</span><span class="product-description">${escapeHtml(product.description)}</span></td>
      <td>${formatAmount(product.price)}</td>
      <td>${formatAmount(product.cost)}</td>
      <td><span class="stock-badge ${stockClass}">${product.quantity} còn lại</span></td>
    </tr>`;
  }).join('');
}

function renderProductOptions() {
  const availableProducts = products.filter((product) => product.quantity > 0);
  if (availableProducts.length === 0) {
    productSelect.innerHTML = '<option value="">Thêm sản phẩm còn hàng trước</option>';
    return;
  }
  productSelect.innerHTML = '<option value="">Chọn sản phẩm</option>' + availableProducts.map((product) => (
    `<option value="${product.id}">${escapeHtml(product.name)} · ${formatAmount(product.price)} · còn ${product.quantity}</option>`
  )).join('');
}

function formatDate(value) {
  const date = new Date(`${value.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? escapeHtml(value) : new Intl.DateTimeFormat('vi-VN').format(date);
}

function renderOrders(orders) {
  const empty = document.querySelector('#orders-empty');
  empty.classList.toggle('hidden', orders.length > 0);
  ordersBody.innerHTML = [...orders].reverse().map((order) => {
    const productsLabel = order.items.map((item) => `${item.product_name} × ${item.quantity}`).join(', ');
    const statusNames = { pending: 'Chờ xử lý', completed: 'Hoàn thành', cancelled: 'Đã hủy' };
    const statusClass = `status-${order.status}`;
    return `<tr>
      <td><strong>#${order.id}</strong></td>
      <td><span class="product-name">${escapeHtml(order.customer_name)}</span><span class="product-description">${escapeHtml(order.customer_email)}</span></td>
      <td>${escapeHtml(productsLabel)}</td>
      <td><strong>${formatAmount(order.total_amount)}</strong></td>
      <td><select class="order-status ${statusClass}" data-order-id="${order.id}" aria-label="Trạng thái đơn hàng ${order.id}">
        ${['pending', 'completed', 'cancelled'].map((status) => `<option value="${status}" ${status === order.status ? 'selected' : ''}>${statusNames[status]}</option>`).join('')}
      </select></td>
      <td>${formatDate(order.created_at)}</td>
      <td><button class="delete-button" type="button" data-delete-order="${order.id}" aria-label="Xóa đơn hàng ${order.id}">×</button></td>
    </tr>`;
  }).join('');
}

function renderReports(productReports, orderReports) {
  const productEmpty = document.querySelector('#product-reports-empty');
  const orderEmpty = document.querySelector('#order-reports-empty');
  productEmpty.classList.toggle('hidden', productReports.length > 0);
  orderEmpty.classList.toggle('hidden', orderReports.length > 0);
  productReportsBody.innerHTML = productReports.map((report) => {
    const profitClass = report.profit < 0 ? 'profit-negative' : 'profit-positive';
    return `<tr>
      <td><span class="product-name">${escapeHtml(report.product_name)}</span></td>
      <td>${report.inventory_quantity}</td>
      <td>${report.total_sold}</td>
      <td>${formatAmount(report.revenue)}</td>
      <td>${formatAmount(report.cost)}</td>
      <td class="${profitClass}"><strong>${formatAmount(report.profit)}</strong></td>
    </tr>`;
  }).join('');
  orderReportsBody.innerHTML = [...orderReports].reverse().map((report) => {
    const statusNames = { pending: 'Chờ xử lý', completed: 'Hoàn thành', cancelled: 'Đã hủy' };
    const profitClass = report.total_profit < 0 ? 'profit-negative' : 'profit-positive';
    return `<tr>
      <td><strong>#${report.order_id}</strong></td>
      <td>${escapeHtml(statusNames[report.status] || report.status)}</td>
      <td>${formatAmount(report.total_revenue)}</td>
      <td>${formatAmount(report.total_cost)}</td>
      <td class="${profitClass}"><strong>${formatAmount(report.total_profit)}</strong></td>
    </tr>`;
  }).join('');
}

document.querySelector('#generate-reports-button').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await Promise.all([
      request(`${REPORT_URL}/reports/products`, { method: 'POST' }),
      request(`${REPORT_URL}/reports/orders`, { method: 'POST' })
    ]);
    setMessage(dashboardMessage, 'Đã tạo và cập nhật báo cáo sản phẩm, đơn hàng.');
    await refreshDashboard();
  } catch (error) {
    setMessage(dashboardMessage, error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#product-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const values = new FormData(form);
    await request(`${PRODUCT_URL}/products`, {
      method: 'POST',
      body: JSON.stringify({
        name: values.get('name'),
        description: values.get('description'),
        price: Number(values.get('price')),
        cost: Number(values.get('cost')),
        quantity: Number(values.get('quantity'))
      })
    });
    form.reset();
    setMessage(dashboardMessage, 'Đã thêm sản phẩm.');
    await refreshDashboard();
  } catch (error) {
    setMessage(dashboardMessage, error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#order-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  let createdOrder = null;
  try {
    const values = new FormData(form);
    const customerName = values.get('customer_name').trim();
    const customerEmail = values.get('customer_email').trim();
    const productId = Number(values.get('product_id'));
    const quantity = Number(values.get('quantity'));

    createdOrder = await request('/orders', {
      method: 'POST',
      body: JSON.stringify({
        customer_name: customerName,
        customer_email: customerEmail
      })
    });
    await request('/order_items', {
      method: 'POST',
      body: JSON.stringify({
        order_id: createdOrder.id,
        product_id: productId,
        quantity
      })
    });

    const product = await request(`${PRODUCT_URL}/products/${productId}`);
    await request(`${PRODUCT_URL}/products/${productId}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: product.name,
        description: product.description,
        price: product.price,
        cost: product.cost,
        quantity: product.quantity - quantity
      })
    });

    form.reset();
    form.elements.quantity.value = '1';
    setMessage(dashboardMessage, 'Đã tạo đơn hàng, thêm sản phẩm và cập nhật tồn kho.');
    await refreshDashboard();
  } catch (error) {
    if (createdOrder) {
      try {
        await request(`/orders/${createdOrder.id}`, { method: 'DELETE' });
      } catch (rollbackError) {
        setMessage(
          dashboardMessage,
          `${error.message} Không thể hoàn tác đơn hàng #${createdOrder.id}: ${rollbackError.message}`,
          true
        );
        return;
      }
    }
    setMessage(dashboardMessage, error.message, true);
  } finally {
    button.disabled = false;
  }
});

ordersBody.addEventListener('change', async (event) => {
  if (!event.target.matches('.order-status')) return;
  const select = event.target;
  select.disabled = true;
  try {
    await request(`/orders/${select.dataset.orderId}`, {
      method: 'PUT',
      body: JSON.stringify({ status: select.value })
    });
    setMessage(dashboardMessage, 'Đã cập nhật trạng thái đơn hàng.');
    await refreshDashboard();
  } catch (error) {
    setMessage(dashboardMessage, error.message, true);
    await refreshDashboard();
  } finally {
    select.disabled = false;
  }
});

ordersBody.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-delete-order]');
  if (!button || !window.confirm(`Xóa đơn hàng #${button.dataset.deleteOrder}?`)) return;
  button.disabled = true;
  try {
    await request(`/orders/${button.dataset.deleteOrder}`, { method: 'DELETE' });
    setMessage(dashboardMessage, 'Đã xóa đơn hàng.');
    await refreshDashboard();
  } catch (error) {
    setMessage(dashboardMessage, error.message, true);
    button.disabled = false;
  }
});

productSelect.addEventListener('change', updateOrderPreview);
orderQuantity.addEventListener('input', updateOrderPreview);

function updateOrderPreview() {
  const product = products.find((item) => item.id === Number(productSelect.value));
  if (!product) {
    orderPreview.textContent = 'Chọn sản phẩm để xem thành tiền.';
    return;
  }
  const quantity = Math.max(0, Number(orderQuantity.value) || 0);
  const total = product.price * quantity;
  const stockWarning = quantity > product.quantity
    ? ` · Chỉ còn ${product.quantity} sản phẩm`
    : '';
  orderPreview.innerHTML = `Thành tiền: <strong>${formatAmount(total)}</strong>${escapeHtml(stockWarning)}`;
}

if (sessionStorage.getItem(TOKEN_KEY)) {
  showDashboard('admin');
}
