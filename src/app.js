process.env.TZ = process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh';

const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
require('dotenv').config();

const mongoose = require('mongoose');
const mongoWriteTracker = require('./utils/mongoWriteTracker');
mongoWriteTracker.install(mongoose);
const { isServerless } = require('./utils/runtimeEnv');

const connectDB = require('./config/db');
const dbStore = require('./services/dbStore');
const stockAlertStore = require('./services/stockAlertStore');
const notificationStore = require('./services/notificationStore');
const apiRoutes = require('./routes/api');
const webRoutes = require('./routes/web');
const { swaggerSpec, swaggerUiOptions } = require('./config/swagger');
const { swaggerFullSpec, swaggerFullUiOptions } = require('./config/swaggerFull');
const { VN_TIMEZONE, formatVnDate, formatVnTime, formatVnDateTime } = require('./utils/vnTime');

const app = express();

// Trust reverse proxy headers (X-Forwarded-Proto / X-Forwarded-For) for HTTPS & real client IP behind Nginx/Render/Railway/Cloudflare
app.set('trust proxy', 1);

// 1. Template Engine Setup (Pug SSR)
app.set('view engine', 'pug');
app.set('views', path.join(__dirname, '../views'));
app.locals.VN_TIMEZONE = VN_TIMEZONE;
app.locals.formatVnDate = formatVnDate;
app.locals.formatVnTime = formatVnTime;
app.locals.formatVnDateTime = formatVnDateTime;

// 2. Built-in Middlewares (Hỗ trợ tải ảnh / bài viết dung lượng lớn)
app.use(morgan('dev'));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, '../public')));

// 3. Connect to Database (with auto-fallback to Store)
connectDB();

// Ensure initial MongoDB Atlas cold-start sync completes before handling dynamic routes
app.use(async (req, res, next) => {
  try {
    if (dbStore.mongoReadyPromise) {
      await dbStore.mongoReadyPromise;
    }
    if (isServerless) {
      await dbStore.ensureFreshFromMongo();
    }
  } catch (e) {}

  if (isServerless && (req.originalUrl.startsWith('/api') || req.originalUrl.startsWith('/admin'))) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  }
  const origEnd = res.end.bind(res);
  let endScheduled = false;
  res.end = function (...args) {
    if (endScheduled) return res;
    endScheduled = true;
    const needDbFlush = isServerless && dbStore.hasPendingWrites();
    const needStockFlush = isServerless && stockAlertStore.hasPendingDispatches();
    const needNotifFlush = notificationStore.hasPendingWrites();
    if (!needDbFlush && !needStockFlush && !needNotifFlush) {
      return origEnd(...args);
    }
    const tasks = [];
    if (needDbFlush) tasks.push(dbStore.flushPendingMongoWrites(8000));
    if (needStockFlush) tasks.push(stockAlertStore.flushPendingNotifications(8000));
    if (needNotifFlush) tasks.push(notificationStore.flushPendingWrites(5000));
    Promise.allSettled(tasks)
      .catch(err => console.error('[Flush Error]:', err?.message || err))
      .finally(() => {
        origEnd(...args);
      });
    return res;
  };
  next();
});

// 4. Mount Routes & Swagger OpenAPI Documentation
app.get('/openapi.json', (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(200).json(swaggerSpec);
});
app.get('/openapi-full.json', (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(200).json(swaggerFullSpec);
});
function renderSwaggerUiHtml(uiOptions = {}) {
  const title = String(uiOptions.customSiteTitle || 'API Documentation — Swagger UI')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const swaggerConfig = JSON.stringify(uiOptions.swaggerOptions || {})
    .replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <link rel="icon" type="image/png" href="/vendor/swagger-ui/favicon-32x32.png" sizes="32x32">
  <link rel="stylesheet" href="/vendor/swagger-ui/swagger-ui.css">
  <style>
    html { box-sizing: border-box; overflow-y: scroll; }
    *, *:before, *:after { box-sizing: inherit; }
    body { margin: 0; background: #fafafa; }
    .swagger-ui .topbar .download-url-wrapper { display: none; }
  </style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="/vendor/swagger-ui/swagger-ui-bundle.js"></script>
  <script src="/vendor/swagger-ui/swagger-ui-standalone-preset.js"></script>
  <script>
    window.onload = function () {
      var cfg = ${swaggerConfig};
      window.ui = SwaggerUIBundle(Object.assign({
        dom_id: '#swagger-ui',
        deepLinking: true,
        presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
        plugins: [SwaggerUIBundle.plugins.DownloadUrl],
        layout: 'StandaloneLayout'
      }, cfg));
    };
  </script>
</body>
</html>`;
}

app.get(['/docs/full', '/docs/full/', '/docs/full/index.html'], (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(renderSwaggerUiHtml(swaggerFullUiOptions));
});
app.get(['/docs', '/docs/', '/docs/index.html'], (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(renderSwaggerUiHtml(swaggerUiOptions));
});

app.use('/api', apiRoutes); // RESTful API Routes
app.use('/', webRoutes);    // Server-side Rendering Routes

// 5. 404 Not Found Handler
app.use((req, res, next) => {
  if (req.originalUrl.startsWith('/api')) {
    return res.status(404).json({
      success: false,
      message: `Endpoint API "${req.originalUrl}" không tồn tại trên hệ thống.`
    });
  }
  return res.status(404).render('pages/404', {
    title: '404 - Không Tìm Thấy Trang | Atelier Accessories',
    message: `Đường dẫn "${req.originalUrl}" không tồn tại hoặc đã được chuyển dời.`
  });
});

// 6. Global Error Handling Middleware (Prevents server crash)
app.use((err, req, res, next) => {
  console.error('[Server Error]:', err.stack);
  const statusCode = err.status || 500;

  if (req.originalUrl.startsWith('/api')) {
    return res.status(statusCode).json({
      success: false,
      message: err.message || 'Lỗi hệ thống nội bộ máy chủ (500)',
      error: process.env.NODE_ENV === 'development' ? err.stack : undefined
    });
  }

  return res.status(statusCode).render('pages/404', {
    title: 'Lỗi Máy Chủ | Atelier Accessories',
    message: 'Đã xảy ra lỗi trong quá trình xử lý yêu cầu. Vui lòng thử lại sau.'
  });
});

module.exports = app;
