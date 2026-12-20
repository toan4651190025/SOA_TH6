function corsMiddleware(req, res, next) {
  const origin = req.get('Origin');
  const allowedOrigin = process.env.WEB_ORIGIN || 'http://localhost:3002';

  if (origin === allowedOrigin) {
    res.set('Access-Control-Allow-Origin', allowedOrigin);
    res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.vary('Origin');
  }

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  return next();
}

module.exports = corsMiddleware;
