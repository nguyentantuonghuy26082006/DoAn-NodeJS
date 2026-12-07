/**
 * OpenAPI 3.0.3 Specification & Swagger UI Options for Atelier Accessories
 * Phiên bản tinh gọn gồm 7 nhóm nghiệp vụ tiêu biểu (22 endpoints cốt lõi),
 * đối khớp chính xác 100% với routes/controllers/dbStore và có sẵn dữ liệu mẫu để test trực tiếp.
 */

const bearerSec = [{ bearerAuth: [] }];

const pathParam = (name, description, example) => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: { type: 'string', ...(example !== undefined ? { example } : {}) },
});

const queryParam = (name, schema, description, required = false, example) => ({
  name,
  in: 'query',
  required,
  description,
  schema: { ...schema, ...(example !== undefined ? { example } : {}) },
});

const jsonContent = (schema, example) => ({
  'application/json': {
    schema,
    ...(example ? { example } : {}),
  },
});

const reqJson = (schema, required = true, example, description) => ({
  required,
  ...(description ? { description } : {}),
  content: jsonContent(schema, example),
});

const resp = (description, schema, example) => ({
  description,
  content: jsonContent(schema, example),
});

const errResp = (description) => resp(description, { $ref: '#/components/schemas/ErrorResponse' });

const authErrors = {
  401: errResp('Chưa đăng nhập hoặc JWT token không hợp lệ / đã hết hạn'),
  403: errResp('Không đủ quyền truy cập theo vai trò (RBAC) hoặc tài khoản bị khóa'),
};

const swaggerSpec = {
  openapi: '3.0.3',
  info: {
    title: 'API Atelier Accessories',
    version: '1.0.0',
    description:
      'Đăng nhập tại POST /auth/login để lấy JWT (data.token) rồi dán vào Authorize. Giá sản phẩm tính bằng VND.',
  },
  servers: [
    {
      url: '/api',
      description: 'Cùng máy chủ với Swagger UI',
    },
    {
      url: 'http://localhost:3000/api',
      description: 'Máy chủ phát triển cục bộ',
    },
  ],
  tags: [
    { name: 'Auth', description: 'Đăng ký, đăng nhập lấy JWT và quản lý hồ sơ cá nhân' },
    { name: 'Categories', description: 'Danh mục phụ kiện thời trang và sản phẩm theo danh mục' },
    { name: 'Products', description: 'Tra cứu và quản trị CRUD sản phẩm' },
    { name: 'Orders', description: 'Đặt hàng, tra cứu công khai, cập nhật trạng thái và hủy đơn' },
    { name: 'Reviews', description: 'Xem và gửi đánh giá sản phẩm' },
    { name: 'Payment', description: 'Theo dõi trạng thái và chuyển đổi phương thức thanh toán' },
    { name: 'System', description: 'Trạng thái máy chủ và kết nối MongoDB Atlas' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          'Nhập JWT token lấy từ trường `data.token` của API `POST /auth/login`. Swagger UI tự động thêm tiền tố `Bearer `.',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          message: { type: 'string', example: 'Dữ liệu đầu vào không hợp lệ.' },
          errors: { type: 'array', items: { type: 'string' } },
        },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'usr_1710000001' },
          name: { type: 'string', example: 'Nguyễn Minh Khang' },
          email: { type: 'string', format: 'email', example: 'user@atelier.vn' },
          phone: { type: 'string', example: '0987654321' },
          address: { type: 'string', example: '88 Đồng Khởi, Quận 1, TP.HCM' },
          role: { type: 'string', example: 'user' },
          status: { type: 'string', enum: ['active', 'locked'], example: 'active' },
          authProvider: { type: 'string', enum: ['local', 'google'], example: 'local' },
          avatar: { type: 'string', example: '/images/default-avatar.png' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['name', 'email', 'password'],
        properties: {
          name: { type: 'string', minLength: 2, example: 'Nguyễn Minh Khang' },
          email: { type: 'string', format: 'email', example: 'khachhang@example.com' },
          password: { type: 'string', minLength: 6, example: 'MatKhau@123' },
          phone: { type: 'string', example: '0987654321' },
          address: { type: 'string', example: '88 Đồng Khởi, Quận 1, TP.HCM' },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'admin@atelier.vn' },
          password: { type: 'string', example: '123456' },
        },
      },
      AuthSuccessResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string', example: 'Đăng nhập thành công!' },
          data: {
            type: 'object',
            properties: {
              user: { $ref: '#/components/schemas/User' },
              token: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
              defaultWorkspace: { type: 'string', example: '/admin' },
            },
          },
        },
      },
      UpdateProfileRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', minLength: 2, example: 'Nguyễn Minh Khang' },
          phone: { type: 'string', example: '0987654321' },
          address: { type: 'string', example: '88 Đồng Khởi, Quận 1, TP.HCM' },
        },
      },
      Category: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'cat_belts' },
          name: { type: 'string', example: 'Thắt Lưng Da' },
          slug: { type: 'string', example: 'that-lung-da' },
          description: { type: 'string', example: 'Thắt lưng da bò thật 100%, khóa kim loại titan chống gỉ cao cấp.' },
          image: { type: 'string' },
          icon: { type: 'string', example: 'shield' },
          itemCount: { type: 'integer', example: 2 },
          order: { type: 'integer', example: 1 },
          isHidden: { type: 'boolean', example: false },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      ProductColor: {
        type: 'object',
        properties: {
          name: { type: 'string', example: 'Đen Onyx' },
          hex: { type: 'string', example: '#111827' },
          image: { type: 'string' },
        },
      },
      ProductVariant: {
        type: 'object',
        required: ['name', 'price', 'stock'],
        properties: {
          id: { type: 'string', example: 'var_den_m' },
          name: { type: 'string', example: 'Đen / Size M' },
          color: { type: 'string', example: 'Đen' },
          size: { type: 'string', example: 'M' },
          sku: { type: 'string', example: 'AT-BLT-01-BLK' },
          price: { type: 'number', minimum: 0, example: 349000 },
          originalPrice: { type: 'number', minimum: 0, example: 450000 },
          stock: { type: 'integer', minimum: 0, example: 25 },
          image: { type: 'string' },
        },
      },
      Product: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'prod_1' },
          name: { type: 'string', example: 'Thắt Lưng Da Bò Ý Khóa Tự Động Black Onyx' },
          slug: { type: 'string', example: 'that-lung-da-bo-y-khoa-tu-dong-black-onyx' },
          category: { type: 'string', example: '6ae16b5a29c40613e32f901e' },
          categoryName: { type: 'string', example: 'Thắt Lưng Da' },
          categorySlug: { type: 'string', example: 'that-lung-da' },
          price: { type: 'number', example: 349000 },
          originalPrice: { type: 'number', example: 450000 },
          stock: { type: 'integer', example: 45 },
          description: { type: 'string' },
          images: { type: 'array', items: { type: 'string' } },
          colors: { type: 'array', items: { $ref: '#/components/schemas/ProductColor' } },
          hasVariants: { type: 'boolean', example: false },
          variants: { type: 'array', items: { $ref: '#/components/schemas/ProductVariant' } },
          isFeatured: { type: 'boolean', example: true },
          isSale: { type: 'boolean', example: false },
          isHidden: { type: 'boolean', example: false },
          rating: { type: 'number', example: 4.9 },
          soldCount: { type: 'integer', example: 120 },
        },
      },
      ProductInput: {
        type: 'object',
        required: ['name', 'category'],
        properties: {
          name: { type: 'string', minLength: 3, example: 'Ví Da Bò Saffiano Milano' },
          category: { type: 'string', example: 'cat_belts', description: 'ID hoặc slug của danh mục (lấy từ `GET /categories`).' },
          price: { type: 'number', minimum: 0, example: 490000, description: 'Giá bán (VND). Bắt buộc nếu không dùng `hasVariants: true`.' },
          originalPrice: { type: 'number', minimum: 0, example: 620000 },
          stock: { type: 'integer', minimum: 0, default: 20, example: 20 },
          description: { type: 'string', example: 'Da bò Ý nguyên tấm chống trầy xước, hoàn thiện thủ công.' },
          images: {
            type: 'array',
            items: { type: 'string' },
            example: ['https://images.unsplash.com/photo-1627123424574-724758594e93?auto=format&fit=crop&w=800&q=80'],
          },
          colors: { type: 'array', items: { $ref: '#/components/schemas/ProductColor' } },
          hasVariants: { type: 'boolean', default: false },
          variants: { type: 'array', items: { $ref: '#/components/schemas/ProductVariant' } },
          isFeatured: { type: 'boolean', default: false },
          isSale: { type: 'boolean', default: false },
          isHidden: { type: 'boolean', default: false },
        },
      },
      Pagination: {
        type: 'object',
        properties: {
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 12 },
          total: { type: 'integer', example: 13 },
          totalPages: { type: 'integer', example: 2 },
        },
      },
      OrderItemInput: {
        type: 'object',
        required: ['productId', 'quantity'],
        properties: {
          productId: { type: 'string', example: 'prod_1', description: 'ID sản phẩm có thật trong DB (ví dụ `prod_1`).' },
          quantity: { type: 'integer', minimum: 1, example: 1 },
          color: { type: 'string', example: 'Đen Onyx' },
          variantId: { type: 'string', description: 'Tùy chọn nếu sản phẩm có biến thể.' },
        },
      },
      OrderItem: {
        type: 'object',
        properties: {
          productId: { type: 'string', example: 'prod_1' },
          productName: { type: 'string', example: 'Thắt Lưng Da Bò Ý Khóa Tự Động Black Onyx' },
          price: { type: 'number', example: 349000 },
          quantity: { type: 'integer', example: 1 },
          color: { type: 'string', example: 'Đen Onyx' },
          image: { type: 'string' },
        },
      },
      OrderCreateRequest: {
        type: 'object',
        required: ['customerName', 'customerPhone', 'shippingAddress', 'items'],
        properties: {
          customerName: { type: 'string', minLength: 2, example: 'Nguyễn Minh Khang' },
          customerPhone: {
            type: 'string',
            pattern: '^0(3|5|7|8|9)[0-9]{8}$',
            example: '0987654321',
            description: 'Đúng 10 chữ số di động Việt Nam (đầu 03, 05, 07, 08, 09).',
          },
          customerEmail: { type: 'string', format: 'email', example: 'khang.nguyen@example.com' },
          shippingAddress: { type: 'string', minLength: 5, example: '88 Đồng Khởi, Quận 1, TP.HCM' },
          paymentMethod: { type: 'string', enum: ['cod', 'bank_transfer', 'vnpay'], default: 'cod', example: 'cod' },
          vnpayBankCode: { type: 'string', example: 'VNBANK' },
          voucherCode: { type: 'string', description: 'Mã giảm giá hợp lệ (tùy chọn — để trống nếu không áp mã).' },
          note: { type: 'string', example: 'Giao hàng giờ hành chính.' },
          items: {
            type: 'array',
            minItems: 1,
            items: { $ref: '#/components/schemas/OrderItemInput' },
          },
        },
      },
      Order: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'ord_1795060327572' },
          orderCode: { type: 'string', example: 'ORD-80049' },
          userId: { type: 'string', nullable: true },
          customerName: { type: 'string', example: 'Nguyễn Minh Khang' },
          customerPhone: { type: 'string', example: '0987654321' },
          customerEmail: { type: 'string', example: 'khang.nguyen@example.com' },
          shippingAddress: { type: 'string', example: '88 Đồng Khởi, Quận 1, TP.HCM' },
          paymentMethod: { type: 'string', enum: ['cod', 'bank_transfer', 'vnpay'] },
          paymentStatus: { type: 'string', enum: ['unpaid', 'paid'] },
          paymentSubMethod: { type: 'string', example: 'cod' },
          paymentGateway: { type: 'string', example: 'cod' },
          paymentTransactionNo: { type: 'string' },
          orderStatus: { type: 'string', enum: ['pending', 'confirmed', 'shipping', 'completed', 'cancelled'] },
          subtotal: { type: 'number', example: 349000 },
          shippingFee: { type: 'number', example: 0 },
          discountAmount: { type: 'number', example: 0 },
          voucherCode: { type: 'string' },
          totalAmount: { type: 'number', example: 349000 },
          note: { type: 'string' },
          items: { type: 'array', items: { $ref: '#/components/schemas/OrderItem' } },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      Review: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'rev_1710000001' },
          productId: { type: 'string', example: 'prod_1' },
          productName: { type: 'string', example: 'Thắt Lưng Da Bò Ý Khóa Tự Động Black Onyx' },
          productSlug: { type: 'string', example: 'that-lung-da-bo-y-khoa-tu-dong-black-onyx' },
          userId: { type: 'string', nullable: true },
          userName: { type: 'string', example: 'Hoàng Minh' },
          userAvatar: { type: 'string' },
          rating: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
          comment: { type: 'string', example: 'Chất da bò mềm mịn, khóa tự động chắc chắn, giao hàng nhanh.' },
          tags: { type: 'array', items: { type: 'string' } },
          reply: { type: 'string', nullable: true },
          isVerified: { type: 'boolean', example: false },
          isHidden: { type: 'boolean', example: false },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      ReviewCreateRequest: {
        type: 'object',
        required: ['rating', 'comment'],
        properties: {
          rating: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
          comment: { type: 'string', minLength: 2, example: 'Chất da bò mềm mịn, khóa tự động chắc chắn, giao hàng nhanh.' },
          userName: { type: 'string', example: 'Hoàng Minh' },
          tags: { type: 'array', items: { type: 'string' }, example: ['Đúng mô tả', 'Đóng gói đẹp'] },
        },
      },
      PaymentStatusData: {
        type: 'object',
        properties: {
          orderCode: { type: 'string', example: 'ORD-80049' },
          orderStatus: { type: 'string', enum: ['pending', 'confirmed', 'shipping', 'completed', 'cancelled'] },
          paymentStatus: { type: 'string', enum: ['unpaid', 'paid'] },
          paymentMethod: { type: 'string', enum: ['cod', 'bank_transfer', 'vnpay'] },
          transferDeclaredAt: { type: 'string', format: 'date-time', nullable: true },
          paidAt: { type: 'string', format: 'date-time', nullable: true },
          paymentExpiresAt: { type: 'string', format: 'date-time', nullable: true },
          paymentErrorMessage: { type: 'string', example: '' },
          paymentTransactionNo: { type: 'string', example: '' },
          totalAmount: { type: 'number', example: 349000 },
        },
      },
      SwitchPaymentRequest: {
        type: 'object',
        required: ['orderCode', 'paymentMethod'],
        properties: {
          orderCode: { type: 'string', example: 'ORD-80049' },
          paymentMethod: { type: 'string', enum: ['cod', 'bank_transfer', 'vnpay'], example: 'bank_transfer' },
          bankCode: { type: 'string', default: 'VNBANK', example: 'VNBANK' },
        },
      },
      SystemStatusResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          system: { type: 'string', example: 'Atelier Accessories Backend System' },
          timestamp: { type: 'string', format: 'date-time' },
          database: {
            type: 'object',
            properties: {
              connected: { type: 'boolean', example: true },
              engine: { type: 'string', example: 'MongoDB Atlas (Live Cloud Database)' },
              host: { type: 'string' },
              collections: {
                type: 'object',
                properties: {
                  categories: { type: 'integer' },
                  products: { type: 'integer' },
                  users: { type: 'integer' },
                  orders: { type: 'integer' },
                  reviews: { type: 'integer' },
                  blogs: { type: 'integer' },
                  contacts: { type: 'integer' },
                  vouchers: { type: 'integer' },
                },
              },
            },
          },
        },
      },
    },
  },
  paths: {
    // 1. AUTH (4)
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Đăng ký tài khoản khách hàng mới',
        requestBody: reqJson({ $ref: '#/components/schemas/RegisterRequest' }),
        responses: {
          201: resp('Đăng ký thành công, trả về thông tin người dùng và JWT', { $ref: '#/components/schemas/AuthSuccessResponse' }),
          400: errResp('Thông tin đăng ký không hợp lệ (họ tên < 2 ký tự, sai email hoặc mật khẩu < 6 ký tự)'),
          409: errResp('Email đã tồn tại trên hệ thống'),
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Đăng nhập và lấy JWT',
        description: 'Gửi email và mật khẩu để nhận `data.token` (JWT có hạn 7 ngày), sau đó dán vào nút **Authorize**.',
        requestBody: reqJson({ $ref: '#/components/schemas/LoginRequest' }),
        responses: {
          200: resp('Đăng nhập thành công', { $ref: '#/components/schemas/AuthSuccessResponse' }),
          400: errResp('Thiếu email/mật khẩu hoặc tài khoản Google chưa đặt mật khẩu cục bộ'),
          401: errResp('Sai email hoặc mật khẩu'),
          403: errResp('Tài khoản đang bị tạm khóa'),
        },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Lấy thông tin tài khoản hiện tại',
        security: bearerSec,
        responses: {
          200: resp('Thông tin tài khoản hiện tại', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: { $ref: '#/components/schemas/User' },
            },
          }),
          401: authErrors[401],
        },
      },
      put: {
        tags: ['Auth'],
        summary: 'Cập nhật hồ sơ cá nhân của tôi',
        security: bearerSec,
        requestBody: reqJson({ $ref: '#/components/schemas/UpdateProfileRequest' }),
        responses: {
          200: resp('Cập nhật hồ sơ thành công', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              message: { type: 'string', example: 'Cập nhật thông tin cá nhân thành công!' },
              data: { $ref: '#/components/schemas/User' },
            },
          }),
          400: errResp('Họ và tên không được để trống'),
          401: authErrors[401],
          404: errResp('Không tìm thấy tài khoản'),
        },
      },
    },

    // 2. CATEGORIES (2)
    '/categories': {
      get: {
        tags: ['Categories'],
        summary: 'Lấy danh sách danh mục phụ kiện',
        responses: {
          200: resp('Danh sách danh mục hiện có', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: { type: 'array', items: { $ref: '#/components/schemas/Category' } },
            },
          }),
        },
      },
    },
    '/categories/{id}/products': {
      get: {
        tags: ['Categories'],
        summary: 'Lấy sản phẩm thuộc danh mục',
        parameters: [pathParam('id', 'ID hoặc slug của danh mục (ví dụ `cat_belts` hoặc `that-lung-da`)', 'that-lung-da')],
        responses: {
          200: resp('Thông tin danh mục và danh sách sản phẩm bên trong', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              category: { $ref: '#/components/schemas/Category' },
              count: { type: 'integer', example: 2 },
              data: { type: 'array', items: { $ref: '#/components/schemas/Product' } },
            },
          }),
          404: errResp('Không tìm thấy danh mục yêu cầu'),
        },
      },
    },

    // 3. PRODUCTS (5)
    '/products': {
      get: {
        tags: ['Products'],
        summary: 'Danh sách sản phẩm có lọc, sắp xếp và phân trang',
        parameters: [
          queryParam('search', { type: 'string' }, 'Từ khóa tìm theo tên, mô tả hoặc mã sản phẩm'),
          queryParam('category', { type: 'string' }, 'Lọc theo ID hoặc slug danh mục (ví dụ `that-lung-da`)'),
          queryParam(
            'sort',
            { type: 'string', enum: ['newest', 'price_asc', 'price_desc', 'rating', 'popular', 'best_seller'] },
            'Kiểu sắp xếp sản phẩm'
          ),
          queryParam('priceMin', { type: 'number' }, 'Giá tối thiểu (VND)'),
          queryParam('priceMax', { type: 'number' }, 'Giá tối đa (VND)'),
          queryParam('isSale', { type: 'boolean' }, 'Đặt `true` để chỉ lọc sản phẩm đang giảm giá'),
          queryParam('isFeatured', { type: 'boolean' }, 'Đặt `true` để chỉ lọc sản phẩm nổi bật'),
          queryParam('page', { type: 'integer', default: 1 }, 'Trang hiện tại', false, 1),
          queryParam('limit', { type: 'integer', default: 12 }, 'Số sản phẩm mỗi trang', false, 12),
        ],
        responses: {
          200: resp('Danh sách sản phẩm và thông tin phân trang', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: { type: 'array', items: { $ref: '#/components/schemas/Product' } },
              pagination: { $ref: '#/components/schemas/Pagination' },
            },
          }),
        },
      },
      post: {
        tags: ['Products'],
        summary: 'Tạo sản phẩm mới',
        description: 'Yêu cầu quyền: `admin` hoặc `manager`. Hỗ trợ sản phẩm đơn hoặc sản phẩm có biến thể (`hasVariants: true`).',
        security: bearerSec,
        requestBody: reqJson({ $ref: '#/components/schemas/ProductInput' }),
        responses: {
          201: resp('Tạo sản phẩm mới thành công', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              message: { type: 'string', example: 'Tạo sản phẩm thành công!' },
              data: { $ref: '#/components/schemas/Product' },
            },
          }),
          400: errResp('Thiếu tên, danh mục hoặc giá/tồn kho không hợp lệ'),
          ...authErrors,
        },
      },
    },
    '/products/{id}': {
      get: {
        tags: ['Products'],
        summary: 'Xem chi tiết sản phẩm kèm đánh giá',
        parameters: [pathParam('id', 'ID hoặc slug sản phẩm (ví dụ `prod_1`)', 'prod_1')],
        responses: {
          200: resp('Chi tiết sản phẩm kèm danh sách reviews', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: {
                allOf: [
                  { $ref: '#/components/schemas/Product' },
                  {
                    type: 'object',
                    properties: {
                      reviews: { type: 'array', items: { $ref: '#/components/schemas/Review' } },
                    },
                  },
                ],
              },
            },
          }),
          404: errResp('Không tìm thấy sản phẩm yêu cầu'),
        },
      },
      put: {
        tags: ['Products'],
        summary: 'Cập nhật thông tin sản phẩm',
        description: 'Yêu cầu quyền: `admin` hoặc `manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID sản phẩm cần cập nhật', 'prod_1')],
        requestBody: reqJson({ $ref: '#/components/schemas/ProductInput' }),
        responses: {
          200: resp('Cập nhật sản phẩm thành công', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              message: { type: 'string', example: 'Cập nhật sản phẩm thành công!' },
              data: { $ref: '#/components/schemas/Product' },
            },
          }),
          ...authErrors,
          404: errResp('Không tìm thấy sản phẩm để cập nhật'),
        },
      },
      delete: {
        tags: ['Products'],
        summary: 'Xóa sản phẩm (xóa mềm hoặc vĩnh viễn)',
        description:
          'Yêu cầu quyền: `admin` hoặc `manager`. Hệ thống chặn xóa vĩnh viễn (`permanent=true`) nếu sản phẩm đã phát sinh đơn hàng lịch sử để bảo toàn hóa đơn.',
        security: bearerSec,
        parameters: [
          pathParam('id', 'ID sản phẩm cần xóa'),
          queryParam(
            'permanent',
            { type: 'boolean', default: false },
            'Đặt `true` để xóa vĩnh viễn; mặc định `false` để chuyển vào thùng rác.'
          ),
        ],
        responses: {
          200: resp('Đã xóa sản phẩm thành công', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              message: { type: 'string' },
            },
          }),
          400: errResp('Không thể xóa vĩnh viễn sản phẩm đã có đơn hàng lịch sử'),
          ...authErrors,
          404: errResp('Không tìm thấy sản phẩm để xóa'),
        },
      },
    },

    // 4. ORDERS (6)
    '/orders': {
      get: {
        tags: ['Orders'],
        summary: 'Lấy danh sách đơn hàng',
        description: 'Tài khoản `user` chỉ xem được đơn hàng của chính mình; nhân sự (`admin`, `manager`, `support`) xem được toàn bộ đơn hàng.',
        security: bearerSec,
        responses: {
          200: resp('Danh sách đơn hàng', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: { type: 'array', items: { $ref: '#/components/schemas/Order' } },
            },
          }),
          401: authErrors[401],
        },
      },
      post: {
        tags: ['Orders'],
        summary: 'Tạo đơn hàng mới',
        description:
          'Hỗ trợ cả khách vãng lai (`optionalAuth`) và thành viên. Backend tự lấy giá gốc từ MongoDB (không tin giá client), miễn phí vận chuyển từ `299.000đ` và trả kèm `paymentAction`.',
        requestBody: reqJson({ $ref: '#/components/schemas/OrderCreateRequest' }),
        responses: {
          201: resp('Đặt hàng thành công', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              message: { type: 'string', example: 'Đặt hàng thành công! Mã đơn: ORD-80049' },
              data: { $ref: '#/components/schemas/Order' },
              paymentAction: {
                type: 'object',
                properties: {
                  type: { type: 'string', example: 'cod' },
                  redirectUrl: { type: 'string', example: '/order-success?orderCode=ORD-80049' },
                },
              },
            },
          }),
          400: errResp('Sai SĐT, thiếu địa chỉ, sản phẩm không tồn tại hoặc mã giảm giá không hợp lệ'),
        },
      },
    },
    '/orders/track': {
      get: {
        tags: ['Orders'],
        summary: 'Tra cứu đơn hàng công khai theo mã đơn hoặc SĐT',
        parameters: [
          queryParam('query', { type: 'string' }, 'Mã đơn hàng (`ORD-...`), ID hoặc số điện thoại', false, 'ORD-80049'),
          queryParam('code', { type: 'string' }, 'Mã đơn hàng (tùy chọn thay cho `query`)'),
          queryParam('phone', { type: 'string' }, 'Số điện thoại đặt hàng (tùy chọn thay cho `query`)'),
        ],
        responses: {
          200: resp('Kết quả tra cứu đơn hàng', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              type: { type: 'string', enum: ['single', 'multiple'], example: 'single' },
              data: { $ref: '#/components/schemas/Order' },
            },
          }),
          400: errResp('Chưa cung cấp mã đơn hàng hoặc số điện thoại'),
          404: errResp('Không tìm thấy đơn hàng khớp từ khóa tra cứu'),
        },
      },
    },
    '/orders/{id}': {
      get: {
        tags: ['Orders'],
        summary: 'Xem chi tiết đơn hàng',
        description: 'Chỉ chủ đơn hoặc nhân sự quản trị (`admin`, `manager`, `support`) được phép xem.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID hoặc mã `orderCode` của đơn hàng', 'ord_1795060327572')],
        responses: {
          200: resp('Chi tiết đơn hàng', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: { $ref: '#/components/schemas/Order' },
            },
          }),
          ...authErrors,
          404: errResp('Không tìm thấy đơn hàng'),
        },
      },
    },
    '/orders/{id}/status': {
      patch: {
        tags: ['Orders'],
        summary: 'Cập nhật trạng thái xử lý đơn hàng',
        description: 'Yêu cầu quyền: `admin`, `manager` hoặc `support`. Đơn đã ở trạng thái `cancelled` sẽ bị khóa không cho chuyển tiếp.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID đơn hàng')],
        requestBody: reqJson({
          type: 'object',
          required: ['status'],
          properties: {
            status: {
              type: 'string',
              enum: ['pending', 'confirmed', 'shipping', 'completed', 'cancelled'],
              example: 'confirmed',
            },
          },
        }),
        responses: {
          200: resp('Cập nhật trạng thái đơn hàng thành công', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              message: { type: 'string', example: 'Đã cập nhật trạng thái đơn hàng sang: confirmed' },
              data: { $ref: '#/components/schemas/Order' },
            },
          }),
          400: errResp('Trạng thái không hợp lệ hoặc đơn hàng đã bị hủy'),
          ...authErrors,
          404: errResp('Không tìm thấy đơn hàng để cập nhật'),
        },
      },
    },
    '/orders/{id}/cancel': {
      patch: {
        tags: ['Orders'],
        summary: 'Hủy đơn hàng và hoàn tồn kho',
        description:
          'Khách hàng (`user`) chỉ hủy được đơn của chính mình khi đơn còn ở trạng thái `pending`. Nhân sự (`admin`, `manager`, `support`) có thể hủy ở mọi trạng thái trừ `completed`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID đơn hàng')],
        responses: {
          200: resp('Hủy đơn hàng thành công', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              message: { type: 'string', example: 'Hủy đơn hàng thành công!' },
              data: { $ref: '#/components/schemas/Order' },
            },
          }),
          400: errResp('Không thể hủy đơn hàng ở trạng thái hiện tại hoặc không phải chủ đơn'),
          401: authErrors[401],
        },
      },
    },

    // 5. REVIEWS (2)
    '/products/{id}/reviews': {
      get: {
        tags: ['Reviews'],
        summary: 'Lấy danh sách đánh giá của sản phẩm',
        parameters: [pathParam('id', 'ID hoặc slug sản phẩm', 'prod_1')],
        responses: {
          200: resp('Danh sách đánh giá hiển thị của sản phẩm', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: { type: 'array', items: { $ref: '#/components/schemas/Review' } },
            },
          }),
          404: errResp('Không tìm thấy sản phẩm'),
        },
      },
      post: {
        tags: ['Reviews'],
        summary: 'Gửi đánh giá mới cho sản phẩm',
        description: 'Hỗ trợ cả khách vãng lai và thành viên đã đăng nhập (`optionalAuth`).',
        parameters: [pathParam('id', 'ID hoặc slug sản phẩm', 'prod_1')],
        requestBody: reqJson({ $ref: '#/components/schemas/ReviewCreateRequest' }),
        responses: {
          201: resp('Gửi đánh giá thành công', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              message: { type: 'string', example: 'Cảm ơn bạn đã gửi đánh giá chân thực về sản phẩm!' },
              data: { $ref: '#/components/schemas/Review' },
            },
          }),
          400: errResp('Số sao phải từ 1 đến 5 hoặc bình luận quá ngắn'),
          404: errResp('Không tìm thấy sản phẩm'),
        },
      },
    },

    // 6. PAYMENT (2)
    '/payment/status/{orderCode}': {
      get: {
        tags: ['Payment'],
        summary: 'Kiểm tra trạng thái thanh toán của đơn hàng',
        parameters: [pathParam('orderCode', 'Mã đơn hàng (`ORD-...`) hoặc ID đơn hàng', 'ORD-80049')],
        responses: {
          200: resp('Trạng thái thanh toán và đơn hàng hiện tại', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: { $ref: '#/components/schemas/PaymentStatusData' },
            },
          }),
          404: errResp('Không tìm thấy đơn hàng'),
        },
      },
    },
    '/payment/switch-method': {
      post: {
        tags: ['Payment'],
        summary: 'Chuyển đổi phương thức thanh toán đơn hàng',
        description: 'Áp dụng cho đơn chưa hủy và chưa thanh toán hoàn tất (`cod` ↔ `bank_transfer` ↔ `vnpay`).',
        requestBody: reqJson({ $ref: '#/components/schemas/SwitchPaymentRequest' }),
        responses: {
          200: resp('Chuyển phương thức thanh toán thành công', {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              message: { type: 'string' },
              redirectUrl: { type: 'string' },
            },
          }),
          400: errResp('Phương thức không hợp lệ, đơn đã hủy hoặc đã thanh toán'),
          404: errResp('Không tìm thấy đơn hàng'),
        },
      },
    },

    // 7. SYSTEM (1)
    '/system/status': {
      get: {
        tags: ['System'],
        summary: 'Kiểm tra trạng thái hệ thống & kết nối MongoDB Atlas',
        responses: {
          200: resp('Trạng thái máy chủ và thống kê số bản ghi các collections', {
            $ref: '#/components/schemas/SystemStatusResponse',
          }),
        },
      },
    },
  },
};

const swaggerUiOptions = {
  explorer: false,
  customSiteTitle: 'API Atelier Accessories — Swagger UI',
  swaggerOptions: {
    url: '/openapi.json',
    persistAuthorization: true,
    displayRequestDuration: true,
    docExpansion: 'list',
    filter: false,
    defaultModelsExpandDepth: 1,
    tryItOutEnabled: false,
  },
};

module.exports = {
  swaggerSpec,
  swaggerUiOptions,
};
