/**
 * Full OpenAPI 3.0.3 Specification & Swagger UI Options for Atelier Accessories (Vấn Đáp / Q&A)
 * Bao phủ 100% toàn bộ 13 nhóm / 145 API endpoints trong src/routes/api/index.js.
 */

const bearerSec = [{ bearerAuth: [] }];
const sepaySec = [{ sepayApiKey: [] }];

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

const permanentQueryParam = queryParam(
  'permanent',
  { type: 'boolean', default: false },
  'Đặt `true` để xóa vĩnh viễn khỏi cơ sở dữ liệu; mặc định `false` để chuyển vào thùng rác.'
);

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

const reqMultipart = (fieldName, description) => ({
  required: true,
  description,
  content: {
    'multipart/form-data': {
      schema: {
        type: 'object',
        required: [fieldName],
        properties: {
          [fieldName]: {
            type: 'string',
            format: 'binary',
            description,
          },
        },
      },
    },
  },
});

const resp = (description, schema = { $ref: '#/components/schemas/SuccessResponse' }) => ({
  description,
  content: jsonContent(schema),
});

const errResp = (description) => resp(description, { $ref: '#/components/schemas/ErrorResponse' });

const stdAuthErrors = {
  401: errResp('Chưa đăng nhập hoặc JWT token không hợp lệ / đã hết hạn'),
  403: errResp('Không có quyền truy cập (RBAC) hoặc tài khoản bị khóa'),
};

const notFoundErr = {
  404: errResp('Không tìm thấy tài nguyên yêu cầu'),
};

const badReqErr = {
  400: errResp('Dữ liệu đầu vào không hợp lệ'),
};

const buildTrashPaths = ({ basePath, tag, resourceLabel, emptyRoles = 'admin', restoreRoles = 'admin, manager', emptyScope = false }) => ({
  [`${basePath}/trash`]: {
    get: {
      tags: [tag],
      summary: `Danh sách ${resourceLabel} trong thùng rác`,
      description: `Yêu cầu quyền: \`${restoreRoles}\`.`,
      security: bearerSec,
      responses: {
        200: resp(`Lấy danh sách ${resourceLabel} đã xóa mềm thành công`),
        ...stdAuthErrors,
      },
    },
  },
  [`${basePath}/trash/empty`]: {
    delete: {
      tags: [tag],
      summary: `Dọn sạch thùng rác ${resourceLabel}`,
      description: `Xóa vĩnh viễn toàn bộ ${resourceLabel} đang nằm trong thùng rác. Yêu cầu quyền: \`${emptyRoles}\`.`,
      security: bearerSec,
      parameters: emptyScope
        ? [
            queryParam(
              'scope',
              { type: 'string', enum: ['all', 'users', 'staff'] },
              'Phạm vi dọn thùng rác người dùng (mặc định xóa toàn bộ trong thùng rác).'
            ),
          ]
        : [],
      responses: {
        200: resp(`Đã dọn sạch thùng rác ${resourceLabel}`),
        ...stdAuthErrors,
      },
    },
  },
});

const buildRestorePath = ({ basePath, tag, resourceLabel, roles = 'admin, manager', idDesc = `ID của ${resourceLabel}` }) => ({
  [`${basePath}/{id}/restore`]: {
    patch: {
      tags: [tag],
      summary: `Khôi phục ${resourceLabel} từ thùng rác (PATCH)`,
      description: `Yêu cầu quyền: \`${roles}\`.`,
      security: bearerSec,
      parameters: [pathParam('id', idDesc)],
      responses: {
        200: resp(`Khôi phục ${resourceLabel} thành công`),
        ...stdAuthErrors,
        ...notFoundErr,
      },
    },
    post: {
      tags: [tag],
      summary: `Khôi phục ${resourceLabel} từ thùng rác (POST alias)`,
      description: `Endpoint tương đương với PATCH để tương thích form/client cũ. Yêu cầu quyền: \`${roles}\`.`,
      security: bearerSec,
      parameters: [pathParam('id', idDesc)],
      responses: {
        200: resp(`Khôi phục ${resourceLabel} thành công`),
        ...stdAuthErrors,
        ...notFoundErr,
      },
    },
  },
});

const buildBulkPaths = ({ basePath, tag, resourceLabel, roles = 'admin, manager' }) => ({
  [`${basePath}/bulk-delete`]: {
    post: {
      tags: [tag],
      summary: `Xóa hàng loạt ${resourceLabel}`,
      description: `Yêu cầu quyền: \`${roles}\`.`,
      security: bearerSec,
      requestBody: reqJson({ $ref: '#/components/schemas/BulkIdsRequest' }),
      responses: {
        200: resp(`Đã xóa hàng loạt ${resourceLabel}`),
        ...badReqErr,
        ...stdAuthErrors,
      },
    },
  },
  [`${basePath}/bulk-restore`]: {
    post: {
      tags: [tag],
      summary: `Khôi phục hàng loạt ${resourceLabel}`,
      description: `Yêu cầu quyền: \`${roles}\`.`,
      security: bearerSec,
      requestBody: reqJson({
        type: 'object',
        required: ['ids'],
        properties: {
          ids: { type: 'array', items: { type: 'string' }, example: ['id_1', 'id_2'] },
        },
      }),
      responses: {
        200: resp(`Đã khôi phục hàng loạt ${resourceLabel}`),
        ...badReqErr,
        ...stdAuthErrors,
      },
    },
  },
});

const swaggerFullSpec = {
  openapi: '3.0.3',
  info: {
    title: 'API Atelier Accessories (Toàn Bộ Hệ Thống — Vấn Đáp)',
    version: '1.0.0',
    description:
      'Tài liệu OpenAPI 3.0.3 **đầy đủ 100% (13 nhóm / 145 endpoints)** của đồ án **Atelier Accessories** dùng để trình bày & giải đáp vấn đáp chuyên sâu (JWT, Google OAuth, OTP Email, Upload Multipart, VNPAY 4 lớp, VietQR Webhook, RBAC động, Thùng rác & Khôi phục).\n\n' +
      'Đăng nhập tại `POST /auth/login` để lấy `data.token` rồi dán vào **Authorize**. Bản rút gọn 22 API tiêu biểu xem tại `/docs/`.',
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
    { name: 'Auth', description: 'Đăng ký, đăng nhập JWT, Google OAuth, hồ sơ cá nhân và khôi phục mật khẩu OTP' },
    { name: 'Products', description: 'Danh sách, chi tiết, CRUD sản phẩm, biến thể, upload ảnh và thùng rác' },
    { name: 'Categories', description: 'Quản lý danh mục phụ kiện, sản phẩm theo danh mục và thùng rác' },
    { name: 'Orders', description: 'Đặt hàng, tra cứu đơn, kiểm tra voucher, xác nhận/hủy/cập nhật trạng thái và thùng rác' },
    { name: 'Payment', description: 'Cổng thanh toán VNPAY (ATM/OTP/QR), VietQR, chuyển phương thức, trạng thái và Webhook' },
    { name: 'Reviews', description: 'Đánh giá sản phẩm, kiểm duyệt, phản hồi Admin và thùng rác' },
    { name: 'Users', description: 'Quản lý tài khoản người dùng, phân quyền, khóa/mở và ảnh đại diện' },
    { name: 'Vouchers', description: 'Mã giảm giá khả dụng cho khách hàng và quản trị khuyến mãi' },
    { name: 'Blogs', description: 'Tạp chí thời trang, bài viết, upload ảnh và thùng rác' },
    { name: 'Contacts', description: 'Liên hệ khách hàng, phản hồi email và quản trị hộp thư' },
    { name: 'Newsletter', description: 'Đăng ký bản tin nhận voucher VIP, gửi email và xuất CSV' },
    { name: 'Roles', description: 'Vai trò hệ thống và phân quyền động theo module (RBAC)' },
    { name: 'System', description: 'Trạng thái hệ thống và kết nối cơ sở dữ liệu MongoDB Atlas' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Nhập JWT token lấy từ `POST /auth/login` (`data.token`). Swagger UI tự động gắn tiền tố `Bearer `.',
      },
      sepayApiKey: {
        type: 'apiKey',
        in: 'header',
        name: 'Authorization',
        description: 'API key xác thực webhook ngân hàng SePay theo định dạng `Apikey <SEPAY_API_KEY>`.',
      },
    },
    schemas: {
      SuccessResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string', example: 'Thao tác thành công.' },
          data: { type: 'object', additionalProperties: true, nullable: true },
        },
      },
      ErrorResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          message: { type: 'string', example: 'Dữ liệu không hợp lệ hoặc không có quyền truy cập.' },
          errors: { type: 'array', items: { type: 'string' } },
        },
      },
      BulkIdsRequest: {
        type: 'object',
        required: ['ids'],
        properties: {
          ids: {
            type: 'array',
            items: { type: 'string' },
            example: ['item_1', 'item_2'],
          },
          permanent: {
            type: 'boolean',
            default: false,
            description: 'Đặt true để xóa vĩnh viễn.',
          },
        },
      },
      BulkStatusRequest: {
        type: 'object',
        required: ['ids', 'status'],
        properties: {
          ids: { type: 'array', items: { type: 'string' }, example: ['ord_1795060327572'] },
          status: {
            type: 'string',
            enum: ['pending', 'confirmed', 'shipping', 'completed', 'cancelled'],
            example: 'confirmed',
          },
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
      CategoryInput: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', example: 'Phụ Kiện Du Lịch' },
          slug: { type: 'string', example: 'phu-kien-du-lich' },
          description: { type: 'string', example: 'Túi đựng hộ chiếu, thẻ hành lý da bò cao cấp' },
          image: { type: 'string' },
          icon: { type: 'string', example: 'briefcase' },
          order: { type: 'integer', example: 8 },
          isHidden: { type: 'boolean', default: false },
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
          sku: { type: 'string', example: 'AT-WAL-01-BLK' },
          price: { type: 'number', example: 349000 },
          originalPrice: { type: 'number', example: 450000 },
          stock: { type: 'integer', example: 25 },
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
          category: { type: 'string', example: 'cat_belts', description: 'ID hoặc slug danh mục (`cat_belts`, `that-lung-da`, ...).' },
          price: { type: 'number', minimum: 0, example: 490000, description: 'Bắt buộc nếu không dùng `hasVariants: true`.' },
          originalPrice: { type: 'number', minimum: 0, example: 620000 },
          stock: { type: 'integer', minimum: 0, example: 20 },
          description: { type: 'string', example: 'Da bò Saffiano chống trầy, may thủ công.' },
          images: { type: 'array', items: { type: 'string' } },
          colors: { type: 'array', items: { $ref: '#/components/schemas/ProductColor' } },
          hasVariants: { type: 'boolean', default: false },
          variants: { type: 'array', items: { $ref: '#/components/schemas/ProductVariant' } },
          isFeatured: { type: 'boolean', default: false },
          isSale: { type: 'boolean', default: false },
          isHidden: { type: 'boolean', default: false },
        },
      },
      OrderItemInput: {
        type: 'object',
        required: ['productId', 'quantity'],
        properties: {
          productId: { type: 'string', example: 'prod_1' },
          quantity: { type: 'integer', minimum: 1, example: 1 },
          color: { type: 'string', example: 'Đen Onyx' },
          variantId: { type: 'string' },
        },
      },
      OrderCreateRequest: {
        type: 'object',
        required: ['customerName', 'customerPhone', 'shippingAddress', 'items'],
        properties: {
          customerName: { type: 'string', minLength: 2, example: 'Nguyễn Minh Khang' },
          customerPhone: { type: 'string', pattern: '^0(3|5|7|8|9)[0-9]{8}$', example: '0987654321' },
          customerEmail: { type: 'string', format: 'email', example: 'khang.nguyen@example.com' },
          shippingAddress: { type: 'string', minLength: 5, example: '88 Đồng Khởi, Quận 1, TP.HCM' },
          paymentMethod: { type: 'string', enum: ['cod', 'bank_transfer', 'vnpay'], default: 'cod', example: 'cod' },
          vnpayBankCode: { type: 'string', example: 'VNBANK' },
          reservedOrderCode: { type: 'string' },
          voucherCode: { type: 'string', description: 'Mã giảm giá hợp lệ (để trống nếu không áp mã).' },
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
          shippingAddress: { type: 'string' },
          paymentMethod: { type: 'string', enum: ['cod', 'bank_transfer', 'vnpay'] },
          paymentStatus: { type: 'string', enum: ['unpaid', 'paid'] },
          orderStatus: { type: 'string', enum: ['pending', 'confirmed', 'shipping', 'completed', 'cancelled'] },
          subtotal: { type: 'number', example: 349000 },
          discountAmount: { type: 'number', example: 0 },
          shippingFee: { type: 'number', example: 0 },
          voucherCode: { type: 'string' },
          totalAmount: { type: 'number', example: 349000 },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      Review: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'rev_1710000001' },
          productId: { type: 'string', example: 'prod_1' },
          userName: { type: 'string', example: 'Hoàng Minh' },
          rating: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
          comment: { type: 'string', example: 'Chất da bò mềm mịn, đóng gói chỉn chu.' },
          tags: { type: 'array', items: { type: 'string' } },
          reply: { type: 'string', nullable: true },
          isHidden: { type: 'boolean', example: false },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      ReviewCreateRequest: {
        type: 'object',
        required: ['rating', 'comment'],
        properties: {
          rating: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
          comment: { type: 'string', minLength: 2, example: 'Chất liệu hoàn thiện sắc nét, giao hàng nhanh.' },
          userName: { type: 'string', example: 'Hoàng Minh' },
          tags: { type: 'array', items: { type: 'string' }, example: ['Đúng mô tả', 'Đóng gói đẹp'] },
        },
      },
      Voucher: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'vch_atelier10' },
          code: { type: 'string', example: 'ATELIER10' },
          name: { type: 'string', example: 'Giảm 10% Toàn Bộ Phụ Kiện' },
          description: { type: 'string' },
          type: { type: 'string', enum: ['percent', 'fixed'], example: 'percent' },
          value: { type: 'number', example: 10 },
          maxDiscount: { type: 'number', example: 200000 },
          minOrderValue: { type: 'number', example: 299000 },
          usageLimit: { type: 'integer', example: 100 },
          usedCount: { type: 'integer', example: 0 },
          perUserLimit: { type: 'integer', example: 1 },
          targetAudience: { type: 'string', example: 'all' },
          isActive: { type: 'boolean', example: true },
          startDate: { type: 'string', format: 'date-time', nullable: true },
          endDate: { type: 'string', format: 'date-time', nullable: true },
        },
      },
      VoucherInput: {
        type: 'object',
        required: ['code', 'type', 'value'],
        properties: {
          code: { type: 'string', example: 'ATELIER15' },
          name: { type: 'string', example: 'Ưu đãi Bộ sưu tập mới' },
          description: { type: 'string', example: 'Giảm 15% cho đơn từ 500.000đ' },
          type: { type: 'string', enum: ['percent', 'fixed'], example: 'percent' },
          value: { type: 'number', example: 15 },
          maxDiscount: { type: 'number', example: 300000 },
          minOrderValue: { type: 'number', example: 500000 },
          usageLimit: { type: 'integer', example: 50 },
          perUserLimit: { type: 'integer', example: 1 },
          targetAudience: { type: 'string', enum: ['all', 'logged_in', 'subscriber'], default: 'all' },
          isActive: { type: 'boolean', default: true },
          startDate: { type: 'string', format: 'date-time' },
          endDate: { type: 'string', format: 'date-time' },
        },
      },
      Blog: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'blg_1710000001' },
          title: { type: 'string', example: 'Nghệ thuật chọn thắt lưng da cùng suit Ý' },
          slug: { type: 'string', example: 'nghe-thuat-chon-that-lung-da' },
          category: { type: 'string', example: 'Phong Cách' },
          excerpt: { type: 'string' },
          content: { type: 'string' },
          thumbnail: { type: 'string' },
          isHidden: { type: 'boolean', example: false },
          views: { type: 'integer', example: 128 },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      BlogInput: {
        type: 'object',
        required: ['title', 'content'],
        properties: {
          title: { type: 'string', example: 'Xu hướng phụ kiện tối giản 2026' },
          category: { type: 'string', example: 'Tạp Chí' },
          excerpt: { type: 'string', example: 'Những điểm nhấn tinh tế cho trang phục công sở.' },
          content: { type: 'string', example: '<p>Nội dung bài viết chi tiết...</p>' },
          thumbnail: { type: 'string', example: '/uploads/blogs/minimalist.jpg' },
          author: { type: 'string', example: 'Atelier Editorial' },
          isHidden: { type: 'boolean', default: false },
        },
      },
      Contact: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'cnt_1710000001' },
          name: { type: 'string', example: 'Lê Hoàng Nam' },
          email: { type: 'string', format: 'email', example: 'namle@example.com' },
          phone: { type: 'string', example: '0912345678' },
          topic: { type: 'string', example: 'Tư vấn quà tặng doanh nghiệp' },
          message: { type: 'string', example: 'Mình cần đặt 30 bộ ví da khắc tên.' },
          status: { type: 'string', enum: ['new', 'processing', 'replied', 'resolved'], example: 'new' },
          replyContent: { type: 'string', nullable: true },
        },
      },
      ContactCreateRequest: {
        type: 'object',
        required: ['name', 'email', 'message'],
        properties: {
          name: { type: 'string', example: 'Lê Hoàng Nam' },
          email: { type: 'string', format: 'email', example: 'namle@example.com' },
          phone: { type: 'string', example: '0912345678' },
          topic: { type: 'string', example: 'Tư vấn sản phẩm' },
          message: { type: 'string', example: 'Xin tư vấn kích thước dây lưng nam.' },
        },
      },
      NewsletterSubscriber: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'sub_1710000001' },
          email: { type: 'string', format: 'email', example: 'vip@example.com' },
          source: { type: 'string', example: 'footer' },
          voucherCode: { type: 'string', example: 'VIP-9281' },
          status: { type: 'string', enum: ['active', 'unsubscribed'], example: 'active' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      Role: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'manager' },
          name: { type: 'string', example: 'manager' },
          label: { type: 'string', example: 'Quản lý cửa hàng' },
          description: { type: 'string', example: 'Quản lý sản phẩm, đơn hàng, đánh giá và bài viết.' },
          permissions: { type: 'array', items: { type: 'string' }, example: ['products', 'categories', 'orders'] },
          isSystem: { type: 'boolean', example: true },
        },
      },
    },
  },
  paths: {
    // 1. AUTH (12)
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Đăng ký tài khoản khách hàng mới',
        requestBody: reqJson({ $ref: '#/components/schemas/RegisterRequest' }),
        responses: {
          201: resp('Đăng ký thành công, trả về thông tin user và JWT token'),
          ...badReqErr,
          409: errResp('Email đã được đăng ký'),
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Đăng nhập và lấy JWT',
        description: 'Trả về `data.token` (JWT). Sao chép token này dán vào nút **Authorize** ở góc trên để test các API cần phân quyền.',
        requestBody: reqJson({ $ref: '#/components/schemas/LoginRequest' }),
        responses: {
          200: resp('Đăng nhập thành công (trả về `data.user`, `data.token`, `data.defaultWorkspace`)'),
          ...badReqErr,
          401: errResp('Sai email hoặc mật khẩu'),
          403: errResp('Tài khoản đang bị khóa'),
        },
      },
    },
    '/auth/google': {
      get: {
        tags: ['Auth'],
        summary: 'Chuyển hướng sang trang đăng nhập Google OAuth',
        responses: {
          302: { description: 'Chuyển hướng 302 đến Google OAuth consent screen' },
        },
      },
      post: {
        tags: ['Auth'],
        summary: 'Đăng nhập / đăng ký bằng Google Identity token hoặc profile',
        requestBody: reqJson({
          type: 'object',
          properties: {
            credential: { type: 'string', description: 'Google ID Token (JWT) từ Google Sign-In client.' },
            email: { type: 'string', format: 'email' },
            name: { type: 'string' },
            googleId: { type: 'string' },
            avatar: { type: 'string' },
          },
        }),
        responses: {
          200: resp('Đăng nhập Google thành công, trả về JWT token'),
          ...badReqErr,
          403: errResp('Tài khoản bị khóa'),
        },
      },
    },
    '/auth/google/callback': {
      get: {
        tags: ['Auth'],
        summary: 'Callback nhận authorization code từ Google OAuth',
        parameters: [
          queryParam('code', { type: 'string' }, 'Mã ủy quyền từ Google'),
          queryParam('error', { type: 'string' }, 'Mã lỗi nếu người dùng từ chối cấp quyền'),
        ],
        responses: {
          302: { description: 'Thiết lập cookie JWT và chuyển hướng về trang chủ hoặc Admin' },
        },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Đăng xuất và xóa cookie phiên đăng nhập',
        responses: {
          200: resp('Đăng xuất thành công'),
        },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Lấy thông tin tài khoản hiện tại (JWT)',
        security: bearerSec,
        responses: {
          200: resp('Thông tin người dùng hiện tại', { $ref: '#/components/schemas/User' }),
          401: errResp('Chưa đăng nhập hoặc token không hợp lệ'),
        },
      },
      put: {
        tags: ['Auth'],
        summary: 'Cập nhật hồ sơ cá nhân của tôi',
        security: bearerSec,
        requestBody: reqJson({
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string', minLength: 2, example: 'Nguyễn Minh Khang' },
            phone: { type: 'string', example: '0987654321' },
            address: { type: 'string', example: '88 Đồng Khởi, Quận 1, TP.HCM' },
          },
        }),
        responses: {
          200: resp('Cập nhật hồ sơ thành công'),
          ...badReqErr,
          401: errResp('Chưa đăng nhập'),
          ...notFoundErr,
        },
      },
    },
    '/auth/change-password': {
      put: {
        tags: ['Auth'],
        summary: 'Đổi mật khẩu tài khoản hiện tại',
        security: bearerSec,
        requestBody: reqJson({
          type: 'object',
          required: ['currentPassword', 'newPassword'],
          properties: {
            currentPassword: { type: 'string', example: 'MatKhauCu123' },
            newPassword: { type: 'string', minLength: 6, example: 'MatKhauMoi@2026' },
          },
        }),
        responses: {
          200: resp('Đổi mật khẩu thành công'),
          ...badReqErr,
          401: errResp('Chưa đăng nhập hoặc mật khẩu hiện tại không đúng'),
        },
      },
    },
    '/auth/forgot-password': {
      post: {
        tags: ['Auth'],
        summary: 'Gửi mã OTP khôi phục mật khẩu qua email',
        requestBody: reqJson({
          type: 'object',
          required: ['email'],
          properties: {
            email: { type: 'string', format: 'email', example: 'user@atelier.vn' },
          },
        }),
        responses: {
          200: resp('Đã gửi mã OTP 6 số đến email đăng ký'),
          ...badReqErr,
          403: errResp('Tài khoản đang bị khóa hoặc không hỗ trợ đặt lại mật khẩu'),
          ...notFoundErr,
        },
      },
    },
    '/auth/verify-reset-otp': {
      post: {
        tags: ['Auth'],
        summary: 'Xác thực OTP để nhận resetToken',
        requestBody: reqJson({
          type: 'object',
          required: ['email', 'otp'],
          properties: {
            email: { type: 'string', format: 'email', example: 'user@atelier.vn' },
            otp: { type: 'string', example: '482910' },
          },
        }),
        responses: {
          200: resp('Xác thực OTP thành công, trả về `resetToken`'),
          ...badReqErr,
        },
      },
    },
    '/auth/reset-password': {
      post: {
        tags: ['Auth'],
        summary: 'Đặt lại mật khẩu mới bằng resetToken',
        requestBody: reqJson({
          type: 'object',
          required: ['resetToken', 'newPassword'],
          properties: {
            resetToken: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
            newPassword: { type: 'string', minLength: 6, example: 'MatKhauMoi@2026' },
          },
        }),
        responses: {
          200: resp('Đặt lại mật khẩu thành công'),
          ...badReqErr,
          ...notFoundErr,
        },
      },
    },

    // 2. CATEGORIES (13)
    ...buildTrashPaths({ basePath: '/categories', tag: 'Categories', resourceLabel: 'danh mục' }),
    ...buildBulkPaths({ basePath: '/categories', tag: 'Categories', resourceLabel: 'danh mục' }),
    '/categories': {
      get: {
        tags: ['Categories'],
        summary: 'Lấy danh sách tất cả danh mục',
        responses: {
          200: resp('Danh sách danh mục phụ kiện'),
        },
      },
      post: {
        tags: ['Categories'],
        summary: 'Tạo danh mục mới',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        requestBody: reqJson({ $ref: '#/components/schemas/CategoryInput' }),
        responses: {
          201: resp('Tạo danh mục thành công', { $ref: '#/components/schemas/Category' }),
          ...badReqErr,
          ...stdAuthErrors,
        },
      },
    },
    '/categories/{id}': {
      get: {
        tags: ['Categories'],
        summary: 'Lấy chi tiết danh mục theo ID hoặc slug',
        parameters: [pathParam('id', 'ID hoặc slug của danh mục', 'that-lung-da')],
        responses: {
          200: resp('Chi tiết danh mục', { $ref: '#/components/schemas/Category' }),
          ...notFoundErr,
        },
      },
      put: {
        tags: ['Categories'],
        summary: 'Cập nhật thông tin danh mục',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID của danh mục', 'cat_belts')],
        requestBody: reqJson({ $ref: '#/components/schemas/CategoryInput' }),
        responses: {
          200: resp('Cập nhật danh mục thành công'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
      delete: {
        tags: ['Categories'],
        summary: 'Xóa danh mục (xóa mềm hoặc vĩnh viễn)',
        description: 'Không cho xóa nếu danh mục còn sản phẩm đang hoạt động. Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID của danh mục'), permanentQueryParam],
        responses: {
          200: resp('Xóa danh mục thành công'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/categories/{id}/products': {
      get: {
        tags: ['Categories'],
        summary: 'Lấy danh sách sản phẩm thuộc danh mục',
        parameters: [pathParam('id', 'ID hoặc slug danh mục', 'that-lung-da')],
        responses: {
          200: resp('Danh sách sản phẩm theo danh mục'),
          ...notFoundErr,
        },
      },
    },
    '/categories/{id}/toggle-visibility': {
      patch: {
        tags: ['Categories'],
        summary: 'Ẩn / hiện danh mục',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID của danh mục', 'cat_belts')],
        responses: {
          200: resp('Đã thay đổi trạng thái hiển thị danh mục'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    ...buildRestorePath({ basePath: '/categories', tag: 'Categories', resourceLabel: 'danh mục' }),

    // 3. PRODUCTS (13)
    ...buildTrashPaths({ basePath: '/products', tag: 'Products', resourceLabel: 'sản phẩm' }),
    ...buildBulkPaths({ basePath: '/products', tag: 'Products', resourceLabel: 'sản phẩm' }),
    '/products': {
      get: {
        tags: ['Products'],
        summary: 'Danh sách sản phẩm có lọc, tìm kiếm và phân trang',
        parameters: [
          queryParam('search', { type: 'string' }, 'Từ khóa tìm theo tên, mô tả hoặc mã sản phẩm'),
          queryParam('category', { type: 'string' }, 'Lọc theo ID hoặc slug danh mục (ví dụ `that-lung-da`)'),
          queryParam('sort', { type: 'string', enum: ['newest', 'price_asc', 'price_desc', 'rating', 'popular', 'best_seller'] }, 'Kiểu sắp xếp'),
          queryParam('page', { type: 'integer', default: 1 }, 'Số trang', false, 1),
          queryParam('limit', { type: 'integer', default: 12 }, 'Số sản phẩm mỗi trang', false, 12),
          queryParam('priceMin', { type: 'number' }, 'Giá tối thiểu (VND)'),
          queryParam('priceMax', { type: 'number' }, 'Giá tối đa (VND)'),
          queryParam('isSale', { type: 'boolean' }, 'Chỉ lấy sản phẩm đang giảm giá'),
          queryParam('isFeatured', { type: 'boolean' }, 'Chỉ lấy sản phẩm nổi bật'),
        ],
        responses: {
          200: resp('Danh sách sản phẩm và metadata phân trang'),
        },
      },
      post: {
        tags: ['Products'],
        summary: 'Tạo sản phẩm mới',
        description: 'Yêu cầu quyền: `admin, manager`. Hỗ trợ sản phẩm đơn hoặc có biến thể (`hasVariants: true` + `variants`).',
        security: bearerSec,
        requestBody: reqJson({ $ref: '#/components/schemas/ProductInput' }),
        responses: {
          201: resp('Tạo sản phẩm thành công', { $ref: '#/components/schemas/Product' }),
          ...badReqErr,
          ...stdAuthErrors,
        },
      },
    },
    '/products/upload-image': {
      post: {
        tags: ['Products'],
        summary: 'Upload ảnh sản phẩm',
        description: 'Multipart/form-data với field tên **`image`** (tối đa 10MB). Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        requestBody: reqMultipart('image', 'File ảnh sản phẩm (jpg, png, webp, tối đa 10MB)'),
        responses: {
          200: resp('Upload thành công, trả về `imageUrl`'),
          ...badReqErr,
          ...stdAuthErrors,
        },
      },
    },
    '/products/{id}': {
      get: {
        tags: ['Products'],
        summary: 'Xem chi tiết sản phẩm kèm đánh giá',
        parameters: [pathParam('id', 'ID hoặc slug sản phẩm', 'prod_1')],
        responses: {
          200: resp('Thông tin chi tiết sản phẩm và danh sách reviews', { $ref: '#/components/schemas/Product' }),
          ...notFoundErr,
        },
      },
      put: {
        tags: ['Products'],
        summary: 'Cập nhật thông tin sản phẩm',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID sản phẩm', 'prod_1')],
        requestBody: reqJson({ $ref: '#/components/schemas/ProductInput' }),
        responses: {
          200: resp('Cập nhật sản phẩm thành công'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
      delete: {
        tags: ['Products'],
        summary: 'Xóa sản phẩm (xóa mềm hoặc vĩnh viễn)',
        description: 'Chặn xóa vĩnh viễn nếu sản phẩm đã phát sinh đơn hàng lịch sử. Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID sản phẩm'), permanentQueryParam],
        responses: {
          200: resp('Đã xóa sản phẩm'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/products/{id}/toggle-visibility': {
      patch: {
        tags: ['Products'],
        summary: 'Ẩn / hiện sản phẩm trên storefront',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID sản phẩm', 'prod_1')],
        responses: {
          200: resp('Đã cập nhật trạng thái hiển thị sản phẩm'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    ...buildRestorePath({ basePath: '/products', tag: 'Products', resourceLabel: 'sản phẩm' }),

    // 4. REVIEWS (13)
    ...buildTrashPaths({ basePath: '/reviews', tag: 'Reviews', resourceLabel: 'đánh giá' }),
    ...buildBulkPaths({ basePath: '/reviews', tag: 'Reviews', resourceLabel: 'đánh giá' }),
    '/products/{id}/reviews': {
      get: {
        tags: ['Reviews'],
        summary: 'Lấy danh sách đánh giá hiển thị của sản phẩm',
        parameters: [pathParam('id', 'ID sản phẩm', 'prod_1')],
        responses: {
          200: resp('Danh sách đánh giá của sản phẩm'),
          ...notFoundErr,
        },
      },
      post: {
        tags: ['Reviews'],
        summary: 'Gửi đánh giá cho sản phẩm',
        description: 'Hỗ trợ cả khách vãng lai (`optionalAuth`) và thành viên đã đăng nhập.',
        parameters: [pathParam('id', 'ID sản phẩm', 'prod_1')],
        requestBody: reqJson({ $ref: '#/components/schemas/ReviewCreateRequest' }),
        responses: {
          201: resp('Gửi đánh giá thành công', { $ref: '#/components/schemas/Review' }),
          ...badReqErr,
          ...notFoundErr,
        },
      },
    },
    '/reviews': {
      get: {
        tags: ['Reviews'],
        summary: 'Quản lý toàn bộ đánh giá (Admin / Manager / Support)',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        parameters: [
          queryParam('search', { type: 'string' }, 'Tìm theo tên khách hoặc nội dung bình luận'),
          queryParam('rating', { type: 'integer', minimum: 1, maximum: 5 }, 'Lọc theo số sao'),
          queryParam('productId', { type: 'string' }, 'Lọc theo ID sản phẩm'),
          queryParam('visibility', { type: 'string', enum: ['visible', 'hidden'] }, 'Trạng thái hiển thị'),
        ],
        responses: {
          200: resp('Danh sách toàn bộ đánh giá'),
          ...stdAuthErrors,
        },
      },
      post: {
        tags: ['Reviews'],
        summary: 'Tạo đánh giá trực tiếp (kèm productId trong body)',
        requestBody: reqJson({
          allOf: [
            {
              type: 'object',
              required: ['productId'],
              properties: { productId: { type: 'string', example: 'prod_1' } },
            },
            { $ref: '#/components/schemas/ReviewCreateRequest' },
          ],
        }),
        responses: {
          201: resp('Tạo đánh giá thành công'),
          ...badReqErr,
          ...notFoundErr,
        },
      },
    },
    '/reviews/{id}/visibility': {
      patch: {
        tags: ['Reviews'],
        summary: 'Ẩn / hiện đánh giá',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID đánh giá')],
        responses: {
          200: resp('Đã cập nhật trạng thái hiển thị đánh giá'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/reviews/{id}/reply': {
      patch: {
        tags: ['Reviews'],
        summary: 'Admin phản hồi đánh giá của khách hàng',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID đánh giá')],
        requestBody: reqJson({
          type: 'object',
          required: ['reply'],
          properties: {
            reply: { type: 'string', example: 'Atelier cảm ơn bạn đã tin tưởng và ủng hộ!' },
          },
        }),
        responses: {
          200: resp('Đã lưu phản hồi đánh giá'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/reviews/{id}': {
      delete: {
        tags: ['Reviews'],
        summary: 'Xóa đánh giá (xóa mềm hoặc vĩnh viễn)',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID đánh giá'), permanentQueryParam],
        responses: {
          200: resp('Đã xóa đánh giá'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    ...buildRestorePath({ basePath: '/reviews', tag: 'Reviews', resourceLabel: 'đánh giá' }),

    // 5. ORDERS (18)
    '/orders/track': {
      get: {
        tags: ['Orders'],
        summary: 'Tra cứu đơn hàng công khai (GET)',
        parameters: [
          queryParam('query', { type: 'string' }, 'Mã đơn hàng (`ORD-...`) hoặc SĐT', false, 'ORD-80049'),
          queryParam('code', { type: 'string' }, 'Mã đơn hàng'),
          queryParam('phone', { type: 'string' }, 'Số điện thoại nhận hàng'),
        ],
        responses: {
          200: resp('Thông tin trạng thái đơn hàng'),
          ...badReqErr,
          ...notFoundErr,
        },
      },
      post: {
        tags: ['Orders'],
        summary: 'Tra cứu đơn hàng công khai (POST)',
        requestBody: reqJson({
          type: 'object',
          properties: {
            query: { type: 'string', example: 'ORD-80049' },
            code: { type: 'string', example: 'ORD-80049' },
            phone: { type: 'string', example: '0987654321' },
          },
        }),
        responses: {
          200: resp('Thông tin trạng thái đơn hàng'),
          ...badReqErr,
          ...notFoundErr,
        },
      },
    },
    ...buildTrashPaths({ basePath: '/orders', tag: 'Orders', resourceLabel: 'đơn hàng' }),
    '/orders': {
      get: {
        tags: ['Orders'],
        summary: 'Lấy danh sách đơn hàng',
        description: 'Tài khoản `user` chỉ xem được đơn hàng của chính mình; nhân sự quản trị (`admin, manager, support`) xem được toàn bộ đơn hàng.',
        security: bearerSec,
        responses: {
          200: resp('Danh sách đơn hàng'),
          401: errResp('Chưa đăng nhập'),
        },
      },
      post: {
        tags: ['Orders'],
        summary: 'Tạo đơn hàng mới',
        description: 'Hỗ trợ cả khách vãng lai (`optionalAuth`) và thành viên. Tự động kiểm tra giá gốc từ DB, áp mã giảm giá và tạo QR/URL thanh toán nếu chọn `bank_transfer` hoặc `vnpay`.',
        requestBody: reqJson({ $ref: '#/components/schemas/OrderCreateRequest' }),
        responses: {
          201: resp('Đặt hàng thành công', { $ref: '#/components/schemas/Order' }),
          ...badReqErr,
        },
      },
    },
    '/orders/verify-voucher': {
      post: {
        tags: ['Orders'],
        summary: 'Kiểm tra và tính mức giảm mã Voucher cho giỏ hàng',
        requestBody: reqJson({
          type: 'object',
          required: ['code', 'subtotal'],
          properties: {
            code: { type: 'string', example: 'ATELIER10' },
            subtotal: { type: 'number', example: 1200000 },
            email: { type: 'string', format: 'email' },
            phone: { type: 'string' },
            strict: { type: 'boolean', default: false },
          },
        }),
        responses: {
          200: resp('Voucher hợp lệ, trả về số tiền giảm và thông tin voucher'),
          ...badReqErr,
          ...notFoundErr,
        },
      },
    },
    '/orders/{id}': {
      get: {
        tags: ['Orders'],
        summary: 'Xem chi tiết một đơn hàng',
        description: 'Chỉ chủ đơn hoặc nhân sự quản trị mới được xem.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID hoặc orderCode của đơn hàng', 'ord_1795060327572')],
        responses: {
          200: resp('Chi tiết đơn hàng', { $ref: '#/components/schemas/Order' }),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
      delete: {
        tags: ['Orders'],
        summary: 'Xóa đơn hàng (xóa mềm hoặc vĩnh viễn)',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID đơn hàng'), permanentQueryParam],
        responses: {
          200: resp('Đã xóa đơn hàng'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/orders/{id}/confirm': {
      patch: {
        tags: ['Orders'],
        summary: 'Xác nhận đơn hàng',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID đơn hàng')],
        responses: {
          200: resp('Đã xác nhận đơn hàng'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/orders/{id}/cancel': {
      patch: {
        tags: ['Orders'],
        summary: 'Hủy đơn hàng và hoàn tồn kho',
        description:
          'Khách hàng (`user`) chỉ hủy được đơn của chính mình khi đơn còn ở trạng thái `pending`. Nhân sự (`admin, manager, support`) có thể hủy ở mọi trạng thái trừ `completed`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID đơn hàng')],
        responses: {
          200: resp('Đã hủy đơn hàng'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/orders/{id}/status': {
      patch: {
        tags: ['Orders'],
        summary: 'Cập nhật trạng thái xử lý đơn hàng',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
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
          200: resp('Cập nhật trạng thái đơn hàng thành công'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/orders/{id}/payment-status': {
      patch: {
        tags: ['Orders'],
        summary: 'Cập nhật trạng thái thanh toán đơn hàng (Admin đối soát)',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID đơn hàng')],
        requestBody: reqJson({
          type: 'object',
          required: ['paymentStatus'],
          properties: {
            paymentStatus: { type: 'string', enum: ['paid', 'unpaid'], example: 'paid' },
            paymentTransactionNo: { type: 'string', example: 'VNP14528891' },
          },
        }),
        responses: {
          200: resp('Cập nhật trạng thái thanh toán thành công'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    ...buildRestorePath({ basePath: '/orders', tag: 'Orders', resourceLabel: 'đơn hàng' }),
    ...buildBulkPaths({ basePath: '/orders', tag: 'Orders', resourceLabel: 'đơn hàng' }),
    '/orders/bulk-status': {
      post: {
        tags: ['Orders'],
        summary: 'Cập nhật trạng thái hàng loạt đơn hàng',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        requestBody: reqJson({ $ref: '#/components/schemas/BulkStatusRequest' }),
        responses: {
          200: resp('Đã cập nhật trạng thái hàng loạt đơn hàng'),
          ...badReqErr,
          ...stdAuthErrors,
        },
      },
    },

    // 6. PAYMENT (12)
    '/payment/vnpay/create-url': {
      post: {
        tags: ['Payment'],
        summary: 'Khởi tạo URL thanh toán VNPAY có chữ ký HMAC-SHA512',
        requestBody: reqJson({
          type: 'object',
          required: ['orderCode'],
          properties: {
            orderCode: { type: 'string', example: 'ORD-80049' },
            bankCode: { type: 'string', example: 'VNBANK', description: '`VNBANK`, `VNPAYQR` hoặc mã ngân hàng.' },
          },
        }),
        responses: {
          200: resp('Trả về `paymentUrl` đã ký `vnp_SecureHash`'),
          ...badReqErr,
          ...notFoundErr,
        },
      },
    },
    '/payment/vnpay/request-otp': {
      post: {
        tags: ['Payment'],
        summary: 'Kiểm tra BIN/Luhn thẻ ATM nội địa & gửi OTP xác thực chủ thẻ',
        description: 'Cơ chế chống giả mạo 4 lớp: BIN ngân hàng + thuật toán Luhn + đối chiếu hồ sơ ngân hàng + Dynamic OTP gửi về Email/SĐT chính chủ.',
        requestBody: reqJson({
          type: 'object',
          required: ['gatewayQuery', 'bankCode', 'cardNumber', 'cardHolder', 'issueDate'],
          properties: {
            gatewayQuery: { type: 'string', description: 'Chuỗi query chứa các tham số `vnp_*` và `vnp_SecureHash` của phiên cổng thanh toán.' },
            bankCode: { type: 'string', example: 'NCB' },
            cardNumber: { type: 'string', example: '9704198526191432198' },
            cardHolder: { type: 'string', example: 'NGUYEN VAN A' },
            issueDate: { type: 'string', example: '07/15' },
            otpEmail: { type: 'string', format: 'email' },
          },
        }),
        responses: {
          200: resp('Thẻ hợp lệ, đã phát hành và gửi mã OTP 6 số'),
          ...badReqErr,
          403: errResp('Thông tin thẻ hoặc chữ ký giao dịch không hợp lệ'),
          ...notFoundErr,
        },
      },
    },
    '/payment/vnpay/confirm-card': {
      post: {
        tags: ['Payment'],
        summary: 'Xác thực OTP và hoàn tất/hủy giao dịch thẻ VNPAY',
        requestBody: reqJson({
          type: 'object',
          required: ['gatewayQuery', 'action'],
          properties: {
            gatewayQuery: { type: 'string', description: 'Chuỗi query giao dịch VNPAY đã ký.' },
            action: { type: 'string', enum: ['pay', 'cancel'], example: 'pay' },
            channel: { type: 'string', enum: ['VNBANK', 'VNPAYQR'], default: 'VNBANK' },
            bankCode: { type: 'string', example: 'NCB' },
            cardNumber: { type: 'string', example: '9704198526191432198' },
            cardHolder: { type: 'string', example: 'NGUYEN VAN A' },
            issueDate: { type: 'string', example: '07/15' },
            otp: { type: 'string', example: '123456' },
          },
        }),
        responses: {
          200: resp('Xác nhận giao dịch thành công, trả về `redirectUrl` vnpay-return'),
          ...badReqErr,
          403: errResp('Mã OTP sai hoặc quá số lần thử'),
          ...notFoundErr,
        },
      },
    },
    '/payment/vnpay-return': {
      get: {
        tags: ['Payment'],
        summary: 'Return URL trình duyệt quay về từ VNPAY',
        parameters: [
          queryParam('vnp_TxnRef', { type: 'string' }, 'Mã tham chiếu giao dịch (`ORD-xxxx_timestamp`)'),
          queryParam('vnp_Amount', { type: 'string' }, 'Số tiền * 100'),
          queryParam('vnp_ResponseCode', { type: 'string' }, '`00` nếu thanh toán thành công'),
          queryParam('vnp_TransactionNo', { type: 'string' }, 'Mã giao dịch phía VNPAY'),
          queryParam('vnp_SecureHash', { type: 'string' }, 'Chữ ký HMAC-SHA512 kiểm tra toàn vẹn'),
        ],
        responses: {
          302: { description: 'Xác thực chữ ký & chuyển hướng người dùng đến trang kết quả đơn hàng' },
        },
      },
    },
    '/payment/vnpay-ipn': {
      get: {
        tags: ['Payment'],
        summary: 'VNPAY IPN Server-to-Server Callback',
        description: 'Endpoint nhận thông báo thanh toán tự động từ máy chủ VNPAY, đối chiếu `vnp_SecureHash`, số tiền và cập nhật trạng thái thanh toán.',
        parameters: [
          queryParam('vnp_TxnRef', { type: 'string' }, 'Mã giao dịch', true),
          queryParam('vnp_Amount', { type: 'string' }, 'Số tiền * 100', true),
          queryParam('vnp_ResponseCode', { type: 'string' }, 'Mã kết quả VNPAY (`00` thành công)', true),
          queryParam('vnp_SecureHash', { type: 'string' }, 'Chữ ký HMAC-SHA512', true),
        ],
        responses: {
          200: resp('Phản hồi chuẩn IPN `{ RspCode, Message }`'),
        },
      },
    },
    '/payment/vietqr/declare': {
      post: {
        tags: ['Payment'],
        summary: 'Khách hàng báo đã chuyển khoản VietQR (chờ đối soát)',
        requestBody: reqJson({
          type: 'object',
          required: ['orderCode'],
          properties: {
            orderCode: { type: 'string', example: 'ORD-80049' },
          },
        }),
        responses: {
          200: resp('Đã ghi nhận khai báo chuyển khoản chờ đối soát'),
          ...badReqErr,
          ...notFoundErr,
        },
      },
    },
    '/payment/switch-method': {
      post: {
        tags: ['Payment'],
        summary: 'Đổi phương thức thanh toán cho đơn hàng chưa thanh toán',
        requestBody: reqJson({
          type: 'object',
          required: ['orderCode', 'paymentMethod'],
          properties: {
            orderCode: { type: 'string', example: 'ORD-80049' },
            paymentMethod: { type: 'string', enum: ['cod', 'bank_transfer', 'vnpay'], example: 'bank_transfer' },
            bankCode: { type: 'string', example: 'VNBANK' },
          },
        }),
        responses: {
          200: resp('Chuyển phương thức thanh toán thành công'),
          ...badReqErr,
          ...notFoundErr,
        },
      },
    },
    '/payment/cancel-unpaid': {
      post: {
        tags: ['Payment'],
        summary: 'Hủy đơn hàng chưa thanh toán khi hết hạn hoặc người dùng hủy tại cổng',
        requestBody: reqJson({
          type: 'object',
          required: ['orderCode'],
          properties: {
            orderCode: { type: 'string', example: 'ORD-80049' },
            token: { type: 'string', description: 'Token xác thực phiên thanh toán (nếu có)' },
          },
        }),
        responses: {
          200: resp('Đã hủy đơn chưa thanh toán và hoàn tồn kho'),
          ...badReqErr,
          ...notFoundErr,
        },
      },
    },
    '/payment/status/{orderCode}': {
      get: {
        tags: ['Payment'],
        summary: 'Kiểm tra trạng thái thanh toán thời gian thực (Polling)',
        parameters: [pathParam('orderCode', 'Mã đơn hàng', 'ORD-80049')],
        responses: {
          200: resp('Trạng thái thanh toán và đơn hàng hiện tại'),
          ...notFoundErr,
        },
      },
    },
    '/payment/vietqr-webhook': {
      post: {
        tags: ['Payment'],
        summary: 'Webhook biến động số dư VietQR / SePay',
        description: 'Xác thực bằng header `Authorization: Apikey <SEPAY_API_KEY>` (khi cấu hình `SEPAY_API_KEY`). Tự động khớp mã `ORD-xxxx` trong nội dung chuyển khoản và gạch nợ đơn hàng.',
        security: sepaySec,
        requestBody: reqJson({
          type: 'object',
          properties: {
            id: { type: 'integer', example: 981231 },
            gateway: { type: 'string', example: 'MBBank' },
            transferAmount: { type: 'number', example: 349000 },
            content: { type: 'string', example: 'ATELIER ORD80049' },
            referenceCode: { type: 'string', example: 'FT2611239918' },
          },
        }),
        responses: {
          200: resp('Webhook xử lý thành công'),
          401: errResp('Sai hoặc thiếu API Key SePay'),
        },
      },
    },
    '/payment/sepay-webhook': {
      post: {
        tags: ['Payment'],
        summary: 'Webhook SePay tự động đối soát chuyển khoản (alias)',
        description: 'Cùng handler với `/payment/vietqr-webhook`. Yêu cầu header `Authorization: Apikey <SEPAY_API_KEY>`.',
        security: sepaySec,
        requestBody: reqJson({
          type: 'object',
          properties: {
            id: { type: 'integer', example: 981231 },
            transferAmount: { type: 'number', example: 349000 },
            content: { type: 'string', example: 'ATELIER ORD80049' },
            referenceCode: { type: 'string', example: 'FT2611239918' },
          },
        }),
        responses: {
          200: resp('Webhook SePay xử lý thành công'),
          401: errResp('Sai hoặc thiếu API Key SePay'),
        },
      },
    },
    '/payment/payos-webhook': {
      post: {
        tags: ['Payment'],
        summary: 'Webhook xác nhận thanh toán từ PayOS (HMAC-SHA256)',
        requestBody: reqJson({
          type: 'object',
          required: ['data', 'signature'],
          properties: {
            data: { type: 'object', additionalProperties: true },
            signature: { type: 'string', example: 'a4b9c8d7...' },
          },
        }),
        responses: {
          200: resp('Webhook PayOS xử lý thành công'),
          ...badReqErr,
        },
      },
    },

    // 7. USERS (15)
    ...buildTrashPaths({ basePath: '/users', tag: 'Users', resourceLabel: 'người dùng', restoreRoles: 'admin', emptyScope: true }),
    ...buildBulkPaths({ basePath: '/users', tag: 'Users', resourceLabel: 'người dùng', roles: 'admin' }),
    '/users/avatar': {
      post: {
        tags: ['Users'],
        summary: 'Tải lên ảnh đại diện cho tài khoản đang đăng nhập',
        description: 'Multipart/form-data với field **`avatar`** (tối đa 5MB).',
        security: bearerSec,
        requestBody: reqMultipart('avatar', 'File ảnh đại diện (jpg, png, webp, tối đa 5MB)'),
        responses: {
          200: resp('Cập nhật ảnh đại diện thành công, trả về `avatar`'),
          ...badReqErr,
          401: errResp('Chưa đăng nhập'),
        },
      },
    },
    '/users/avatar/default': {
      post: {
        tags: ['Users'],
        summary: 'Khôi phục ảnh đại diện mặc định cho tài khoản đang đăng nhập',
        security: bearerSec,
        responses: {
          200: resp('Đã đặt lại ảnh đại diện mặc định'),
          401: errResp('Chưa đăng nhập'),
        },
      },
    },
    '/users': {
      get: {
        tags: ['Users'],
        summary: 'Danh sách tài khoản người dùng & nhân sự',
        description: 'Yêu cầu quyền: `admin`.',
        security: bearerSec,
        parameters: [
          queryParam('search', { type: 'string' }, 'Tìm theo tên, email hoặc số điện thoại'),
          queryParam('role', { type: 'string' }, 'Lọc theo vai trò'),
          queryParam('status', { type: 'string', enum: ['active', 'locked'] }, 'Lọc theo trạng thái tài khoản'),
          queryParam('authProvider', { type: 'string', enum: ['local', 'google'] }, 'Lọc theo nguồn đăng nhập'),
        ],
        responses: {
          200: resp('Danh sách tài khoản'),
          ...stdAuthErrors,
        },
      },
      post: {
        tags: ['Users'],
        summary: 'Admin tạo tài khoản mới',
        description: 'Yêu cầu quyền: `admin`.',
        security: bearerSec,
        requestBody: reqJson({
          type: 'object',
          required: ['name', 'email', 'password'],
          properties: {
            name: { type: 'string', example: 'Phạm Quản Lý' },
            email: { type: 'string', format: 'email', example: 'manager@atelier.vn' },
            password: { type: 'string', minLength: 6, example: 'Manager@123' },
            role: { type: 'string', default: 'user', example: 'manager' },
            phone: { type: 'string', example: '0909888777' },
            address: { type: 'string' },
            status: { type: 'string', enum: ['active', 'locked'], default: 'active' },
          },
        }),
        responses: {
          201: resp('Tạo tài khoản thành công', { $ref: '#/components/schemas/User' }),
          ...badReqErr,
          ...stdAuthErrors,
          409: errResp('Email đã tồn tại'),
        },
      },
    },
    '/users/{id}': {
      get: {
        tags: ['Users'],
        summary: 'Xem chi tiết người dùng theo ID',
        description: 'Yêu cầu quyền: `admin`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID người dùng')],
        responses: {
          200: resp('Chi tiết người dùng', { $ref: '#/components/schemas/User' }),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
      put: {
        tags: ['Users'],
        summary: 'Admin cập nhật thông tin người dùng',
        description: 'Yêu cầu quyền: `admin`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID người dùng')],
        requestBody: reqJson({
          type: 'object',
          properties: {
            name: { type: 'string' },
            email: { type: 'string', format: 'email' },
            phone: { type: 'string' },
            address: { type: 'string' },
            role: { type: 'string' },
            status: { type: 'string', enum: ['active', 'locked'] },
            password: { type: 'string', minLength: 6 },
          },
        }),
        responses: {
          200: resp('Cập nhật người dùng thành công'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
      delete: {
        tags: ['Users'],
        summary: 'Xóa tài khoản người dùng (xóa mềm hoặc vĩnh viễn)',
        description: 'Không thể tự xóa chính tài khoản Admin đang đăng nhập. Yêu cầu quyền: `admin`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID người dùng'), permanentQueryParam],
        responses: {
          200: resp('Đã xóa tài khoản'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/users/{id}/role': {
      patch: {
        tags: ['Users'],
        summary: 'Phân quyền vai trò cho người dùng',
        description: 'Yêu cầu quyền: `admin`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID người dùng')],
        requestBody: reqJson({
          type: 'object',
          required: ['role'],
          properties: {
            role: { type: 'string', example: 'manager' },
          },
        }),
        responses: {
          200: resp('Đã cập nhật vai trò người dùng'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/users/{id}/status': {
      patch: {
        tags: ['Users'],
        summary: 'Khóa / mở khóa tài khoản người dùng',
        description: 'Yêu cầu quyền: `admin`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID người dùng')],
        responses: {
          200: resp('Đã chuyển đổi trạng thái tài khoản'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    ...buildRestorePath({ basePath: '/users', tag: 'Users', resourceLabel: 'người dùng', roles: 'admin' }),

    // 8. VOUCHERS (11)
    '/vouchers/available': {
      get: {
        tags: ['Vouchers'],
        summary: 'Lấy danh sách mã giảm giá khả dụng cho khách hàng',
        parameters: [
          queryParam('email', { type: 'string', format: 'email' }, 'Email khách hàng để lọc voucher cá nhân hóa'),
          queryParam('phone', { type: 'string' }, 'Số điện thoại khách hàng'),
        ],
        responses: {
          200: resp('Danh sách voucher đang hiệu lực'),
        },
      },
    },
    ...buildTrashPaths({ basePath: '/vouchers', tag: 'Vouchers', resourceLabel: 'voucher', emptyRoles: 'admin, vouchers', restoreRoles: 'admin, vouchers' }),
    '/vouchers': {
      get: {
        tags: ['Vouchers'],
        summary: 'Danh sách tất cả voucher quản trị',
        description: 'Yêu cầu quyền: `admin, vouchers`.',
        security: bearerSec,
        parameters: [
          queryParam('search', { type: 'string' }, 'Tìm theo mã code hoặc mô tả'),
          queryParam('type', { type: 'string', enum: ['percent', 'fixed'] }, 'Loại giảm giá'),
          queryParam('targetAudience', { type: 'string' }, 'Đối tượng áp dụng'),
          queryParam('status', { type: 'string', enum: ['active', 'inactive', 'expired'] }, 'Trạng thái hiệu lực'),
        ],
        responses: {
          200: resp('Danh sách voucher'),
          ...stdAuthErrors,
        },
      },
      post: {
        tags: ['Vouchers'],
        summary: 'Tạo mã giảm giá mới',
        description: 'Yêu cầu quyền: `admin, vouchers`.',
        security: bearerSec,
        requestBody: reqJson({ $ref: '#/components/schemas/VoucherInput' }),
        responses: {
          201: resp('Tạo voucher thành công', { $ref: '#/components/schemas/Voucher' }),
          ...badReqErr,
          ...stdAuthErrors,
          409: errResp('Mã voucher đã tồn tại'),
        },
      },
    },
    '/vouchers/{id}': {
      get: {
        tags: ['Vouchers'],
        summary: 'Xem chi tiết voucher theo ID',
        description: 'Yêu cầu quyền: `admin, vouchers`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID voucher', 'vch_atelier10')],
        responses: {
          200: resp('Chi tiết voucher', { $ref: '#/components/schemas/Voucher' }),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
      put: {
        tags: ['Vouchers'],
        summary: 'Cập nhật thông tin voucher',
        description: 'Yêu cầu quyền: `admin, vouchers`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID voucher', 'vch_atelier10')],
        requestBody: reqJson({ $ref: '#/components/schemas/VoucherInput' }),
        responses: {
          200: resp('Cập nhật voucher thành công'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
      delete: {
        tags: ['Vouchers'],
        summary: 'Xóa voucher (xóa mềm hoặc vĩnh viễn)',
        description: 'Yêu cầu quyền: `admin, vouchers`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID voucher'), permanentQueryParam],
        responses: {
          200: resp('Đã xóa voucher'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/vouchers/{id}/toggle': {
      patch: {
        tags: ['Vouchers'],
        summary: 'Bật / tắt trạng thái kích hoạt voucher',
        description: 'Yêu cầu quyền: `admin, vouchers`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID voucher', 'vch_atelier10')],
        responses: {
          200: resp('Đã thay đổi trạng thái kích hoạt voucher'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    ...buildRestorePath({ basePath: '/vouchers', tag: 'Vouchers', resourceLabel: 'voucher', roles: 'admin, vouchers' }),

    // 9. BLOGS (13)
    ...buildTrashPaths({ basePath: '/blogs', tag: 'Blogs', resourceLabel: 'bài viết' }),
    ...buildBulkPaths({ basePath: '/blogs', tag: 'Blogs', resourceLabel: 'bài viết' }),
    '/blogs': {
      get: {
        tags: ['Blogs'],
        summary: 'Lấy danh sách bài viết tạp chí thời trang',
        parameters: [
          queryParam('search', { type: 'string' }, 'Từ khóa tìm theo tiêu đề hoặc nội dung'),
          queryParam('category', { type: 'string' }, 'Chuyên mục bài viết'),
          queryParam('visibility', { type: 'string', enum: ['visible', 'hidden', 'all'] }, 'Lọc hiển thị (chỉ Staff xem được bài ẩn)'),
          queryParam('sort', { type: 'string', enum: ['newest', 'oldest', 'views'] }, 'Kiểu sắp xếp'),
          queryParam('page', { type: 'integer', default: 1 }, 'Số trang'),
          queryParam('limit', { type: 'integer', default: 10 }, 'Số bài mỗi trang'),
        ],
        responses: {
          200: resp('Danh sách bài viết'),
        },
      },
      post: {
        tags: ['Blogs'],
        summary: 'Tạo bài viết mới',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        requestBody: reqJson({ $ref: '#/components/schemas/BlogInput' }),
        responses: {
          201: resp('Tạo bài viết thành công', { $ref: '#/components/schemas/Blog' }),
          ...badReqErr,
          ...stdAuthErrors,
        },
      },
    },
    '/blogs/upload-image': {
      post: {
        tags: ['Blogs'],
        summary: 'Upload ảnh cho bài viết',
        description: 'Multipart/form-data với field **`image`** (tối đa 20MB). Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        requestBody: reqMultipart('image', 'File ảnh minh họa bài viết (tối đa 20MB)'),
        responses: {
          200: resp('Upload thành công, trả về `url`'),
          ...badReqErr,
          ...stdAuthErrors,
        },
      },
    },
    '/blogs/{id}': {
      get: {
        tags: ['Blogs'],
        summary: 'Xem chi tiết bài viết theo ID hoặc slug',
        parameters: [pathParam('id', 'ID hoặc slug bài viết')],
        responses: {
          200: resp('Nội dung bài viết chi tiết', { $ref: '#/components/schemas/Blog' }),
          ...notFoundErr,
        },
      },
      put: {
        tags: ['Blogs'],
        summary: 'Cập nhật nội dung bài viết',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID bài viết')],
        requestBody: reqJson({ $ref: '#/components/schemas/BlogInput' }),
        responses: {
          200: resp('Cập nhật bài viết thành công'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
      delete: {
        tags: ['Blogs'],
        summary: 'Xóa bài viết (xóa mềm hoặc vĩnh viễn)',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID bài viết'), permanentQueryParam],
        responses: {
          200: resp('Đã xóa bài viết'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/blogs/{id}/visibility': {
      patch: {
        tags: ['Blogs'],
        summary: 'Ẩn / hiện bài viết',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID bài viết')],
        responses: {
          200: resp('Đã thay đổi trạng thái hiển thị bài viết'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    ...buildRestorePath({ basePath: '/blogs', tag: 'Blogs', resourceLabel: 'bài viết' }),

    // 10. CONTACTS (10)
    ...buildTrashPaths({ basePath: '/contacts', tag: 'Contacts', resourceLabel: 'liên hệ' }),
    '/contacts': {
      post: {
        tags: ['Contacts'],
        summary: 'Khách hàng gửi biểu mẫu liên hệ',
        requestBody: reqJson({ $ref: '#/components/schemas/ContactCreateRequest' }),
        responses: {
          201: resp('Gửi liên hệ thành công', { $ref: '#/components/schemas/Contact' }),
          ...badReqErr,
        },
      },
      get: {
        tags: ['Contacts'],
        summary: 'Lấy danh sách yêu cầu liên hệ (Admin / Manager / Support)',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        parameters: [
          queryParam('status', { type: 'string', enum: ['new', 'processing', 'replied', 'resolved'] }, 'Lọc theo trạng thái xử lý'),
          queryParam('search', { type: 'string' }, 'Tìm theo tên, email, chủ đề hoặc nội dung'),
        ],
        responses: {
          200: resp('Danh sách liên hệ'),
          ...stdAuthErrors,
        },
      },
    },
    '/contacts/{id}': {
      get: {
        tags: ['Contacts'],
        summary: 'Xem chi tiết liên hệ theo ID',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID liên hệ')],
        responses: {
          200: resp('Chi tiết yêu cầu liên hệ', { $ref: '#/components/schemas/Contact' }),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
      delete: {
        tags: ['Contacts'],
        summary: 'Xóa liên hệ (xóa mềm hoặc vĩnh viễn)',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID liên hệ'), permanentQueryParam],
        responses: {
          200: resp('Đã xóa liên hệ'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/contacts/{id}/status': {
      patch: {
        tags: ['Contacts'],
        summary: 'Cập nhật trạng thái xử lý liên hệ',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID liên hệ')],
        requestBody: reqJson({
          type: 'object',
          required: ['status'],
          properties: {
            status: { type: 'string', enum: ['new', 'processing', 'replied', 'resolved'], example: 'resolved' },
          },
        }),
        responses: {
          200: resp('Cập nhật trạng thái liên hệ thành công'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/contacts/{id}/reply': {
      post: {
        tags: ['Contacts'],
        summary: 'Phản hồi khách hàng và gửi email thông báo',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID liên hệ')],
        requestBody: reqJson({
          type: 'object',
          required: ['replyContent'],
          properties: {
            replyContent: { type: 'string', example: 'Chào bạn, Atelier gửi bạn bảng báo giá chi tiết qua email nhé.' },
            sendEmail: { type: 'boolean', default: true },
          },
        }),
        responses: {
          200: resp('Đã gửi phản hồi liên hệ'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    ...buildRestorePath({ basePath: '/contacts', tag: 'Contacts', resourceLabel: 'liên hệ' }),

    // 11. NEWSLETTER (7)
    '/newsletter/subscribe': {
      post: {
        tags: ['Newsletter'],
        summary: 'Đăng ký nhận bản tin & mã giảm giá VIP',
        requestBody: reqJson({
          type: 'object',
          required: ['email'],
          properties: {
            email: { type: 'string', format: 'email', example: 'khachvip@example.com' },
            source: { type: 'string', default: 'website', example: 'footer' },
          },
        }),
        responses: {
          201: resp('Đã lưu đăng ký mới. Trường emailSent cho biết kết quả gửi thư chào mừng.'),
          200: resp('Email đã đăng ký trước đó'),
          503: resp('Chưa lưu được đăng ký'),
          ...badReqErr,
        },
      },
    },
    '/newsletter/subscribers': {
      get: {
        tags: ['Newsletter'],
        summary: 'Danh sách người đăng ký nhận tin',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        parameters: [
          queryParam('source', { type: 'string' }, 'Lọc theo nguồn đăng ký'),
          queryParam('search', { type: 'string' }, 'Tìm theo email hoặc nguồn đăng ký'),
        ],
        responses: {
          200: resp('Danh sách subscribers', {
            type: 'array',
            items: { $ref: '#/components/schemas/NewsletterSubscriber' },
          }),
          ...stdAuthErrors,
        },
      },
    },
    '/newsletter/subscribers/{id}/resend': {
      post: {
        tags: ['Newsletter'],
        summary: 'Gửi lại email mã giảm giá VIP cho subscriber',
        description: 'Yêu cầu quyền: `admin, manager, support`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID subscriber')],
        responses: {
          200: resp('Đã gửi lại email voucher VIP'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/newsletter/subscribers/{id}/toggle-status': {
      patch: {
        tags: ['Newsletter'],
        summary: 'Kích hoạt / hủy kích hoạt subscriber',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID subscriber')],
        responses: {
          200: resp('Đã thay đổi trạng thái subscriber'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/newsletter/subscribers/{id}/send-email': {
      post: {
        tags: ['Newsletter'],
        summary: 'Gửi email trực tiếp tới subscriber',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID subscriber')],
        requestBody: reqJson({
          type: 'object',
          required: ['subject', 'content'],
          properties: {
            subject: { type: 'string', example: 'Ưu đãi đặc quyền Bộ sưu tập Thu Đông' },
            content: { type: 'string', example: 'Kính mời quý khách trải nghiệm bộ sưu tập mới...' },
          },
        }),
        responses: {
          200: resp('Đã gửi email thành công'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/newsletter/subscribers/{id}': {
      delete: {
        tags: ['Newsletter'],
        summary: 'Xóa subscriber khỏi danh sách nhận tin',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID subscriber')],
        responses: {
          200: resp('Đã xóa subscriber'),
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/newsletter/export': {
      get: {
        tags: ['Newsletter'],
        summary: 'Xuất danh sách subscribers ra file CSV',
        description: 'Yêu cầu quyền: `admin, manager`.',
        security: bearerSec,
        responses: {
          200: {
            description: 'Tệp CSV danh sách subscribers',
            content: {
              'text/csv': {
                schema: { type: 'string' },
              },
            },
          },
          ...stdAuthErrors,
        },
      },
    },

    // 12. ROLES & PERMISSIONS (7)
    '/roles': {
      get: {
        tags: ['Roles'],
        summary: 'Lấy danh sách các vai trò hệ thống (RBAC)',
        description: 'Yêu cầu quyền: `admin, roles`.',
        security: bearerSec,
        responses: {
          200: resp('Danh sách vai trò', { type: 'array', items: { $ref: '#/components/schemas/Role' } }),
          ...stdAuthErrors,
        },
      },
      post: {
        tags: ['Roles'],
        summary: 'Tạo vai trò phân quyền mới',
        description: 'Yêu cầu quyền: `admin, roles`.',
        security: bearerSec,
        requestBody: reqJson({
          type: 'object',
          required: ['name', 'label'],
          properties: {
            name: { type: 'string', example: 'warehouse_staff' },
            label: { type: 'string', example: 'Nhân viên kho' },
            description: { type: 'string', example: 'Xử lý đóng gói và cập nhật vận chuyển đơn hàng' },
            permissions: { type: 'array', items: { type: 'string' }, example: ['orders', 'products'] },
          },
        }),
        responses: {
          201: resp('Tạo vai trò thành công', { $ref: '#/components/schemas/Role' }),
          ...badReqErr,
          ...stdAuthErrors,
          409: errResp('Vai trò đã tồn tại'),
        },
      },
    },
    '/roles/modules': {
      get: {
        tags: ['Roles'],
        summary: 'Danh sách các module chức năng dùng để phân quyền RBAC',
        description: 'Yêu cầu quyền: `admin, roles`.',
        security: bearerSec,
        responses: {
          200: resp('Danh sách module hệ thống'),
          ...stdAuthErrors,
        },
      },
    },
    '/roles/reset-default': {
      post: {
        tags: ['Roles'],
        summary: 'Khôi phục cấu hình phân quyền mặc định',
        description: 'Yêu cầu quyền: `admin, roles`.',
        security: bearerSec,
        responses: {
          200: resp('Đã khôi phục vai trò và quyền mặc định'),
          ...stdAuthErrors,
        },
      },
    },
    '/roles/{id}/permissions': {
      patch: {
        tags: ['Roles'],
        summary: 'Cập nhật toàn bộ danh sách quyền cho vai trò',
        description: 'Yêu cầu quyền: `admin, roles`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID hoặc tên vai trò', 'manager')],
        requestBody: reqJson({
          type: 'object',
          required: ['permissions'],
          properties: {
            permissions: {
              type: 'array',
              items: { type: 'string' },
              example: ['products', 'categories', 'orders', 'reviews', 'blogs'],
            },
          },
        }),
        responses: {
          200: resp('Đã cập nhật phân quyền cho vai trò'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/roles/{id}/toggle-module': {
      post: {
        tags: ['Roles'],
        summary: 'Bật / tắt quyền truy cập một module cho vai trò',
        description: 'Yêu cầu quyền: `admin, roles`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID hoặc tên vai trò', 'support')],
        requestBody: reqJson({
          type: 'object',
          required: ['module', 'enabled'],
          properties: {
            module: { type: 'string', example: 'orders' },
            enabled: { type: 'boolean', example: true },
          },
        }),
        responses: {
          200: resp('Đã cập nhật quyền module'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },
    '/roles/{id}': {
      delete: {
        tags: ['Roles'],
        summary: 'Xóa vai trò tùy chỉnh',
        description: 'Không cho phép xóa các vai trò hệ thống mặc định. Yêu cầu quyền: `admin, roles`.',
        security: bearerSec,
        parameters: [pathParam('id', 'ID vai trò')],
        responses: {
          200: resp('Đã xóa vai trò'),
          ...badReqErr,
          ...stdAuthErrors,
          ...notFoundErr,
        },
      },
    },

    // 13. SYSTEM (1)
    '/system/status': {
      get: {
        tags: ['System'],
        summary: 'Kiểm tra trạng thái hệ thống & kết nối MongoDB Atlas',
        responses: {
          200: resp('Trạng thái hoạt động của máy chủ và số lượng bản ghi các collections'),
        },
      },
    },
  },
};

const swaggerFullUiOptions = {
  explorer: false,
  customSiteTitle: 'API Atelier Accessories (Full — Vấn Đáp) — Swagger UI',
  swaggerOptions: {
    url: '/openapi-full.json',
    persistAuthorization: true,
    displayRequestDuration: true,
    docExpansion: 'list',
    filter: true,
    defaultModelsExpandDepth: 1,
    tryItOutEnabled: false,
  },
};

module.exports = {
  swaggerFullSpec,
  swaggerFullUiOptions,
};

