# Atelier Accessories — Website Thương Mại Điện Tử Phụ Kiện Thời Trang

> **Đồ án môn học:** Lập trình Web phía Máy chủ (**Nhóm 10+1**)  
> **Kiến trúc:** MVC · Node.js (Express 5) · Pug SSR · RESTful API · MongoDB Atlas · Vercel Cloud

[![Live Website](https://img.shields.io/badge/Website-ntthuy.store-111827?style=flat-square)](https://www.ntthuy.store)
[![Swagger Docs](https://img.shields.io/badge/API%20Docs-Swagger%20UI-9A6B32?style=flat-square)](https://www.ntthuy.store/docs)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-339933?style=flat-square)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express-5.3.0-000000?style=flat-square)](https://expressjs.com)

---

## 1. Thông tin dự án & Liên kết trực tuyến

* **Website trực tuyến:** https://www.ntthuy.store
* **Tài liệu API (Swagger UI):** https://www.ntthuy.store/docs *(bản đầy đủ: `/docs/full`)*
* **OpenAPI JSON:** `/openapi.json` · `/openapi-full.json`
* **Mô tả:** Nền tảng bán phụ kiện thời trang nam trực tuyến gồm 6 danh mục (*Thắt Lưng Da, Ví Da & Cardholder, Mũ & Nón Streetwear, Kính Mát Thời Trang, Trang Sức Titan & Bạc, Túi Đeo Chéo & Balo*), hỗ trợ đầy đủ từ trải nghiệm mua sắm, so sánh sản phẩm, hạng hội viên, thanh toán tự động đến quản trị phân quyền và chăm sóc khách hàng bằng AI.

### Phân công công việc (Nhóm 10+1)

| Thành viên | MSSV | Tỷ lệ | Nhiệm vụ chính |
| :--- | :---: | :---: | :--- |
| **Nguyễn Tấn Tường Huy** | `501240232` | **65%** | Kiến trúc backend (MVC/Express), xác thực JWT & phân quyền, API đơn hàng & cổng quản trị `/admin`, tích hợp thanh toán/AI/Google OAuth, triển khai Cloud và tổng hợp báo cáo, slide. |
| **Đoàn Công Hiếu** | `501240079` | **35%** | Phát triển các chức năng phía khách hàng (giỏ hàng lưu theo tài khoản, danh sách yêu thích, tra cứu đơn, bản tin VIP, blog/liên hệ — cả Backend lẫn giao diện Pug/CSS) và kiểm thử hệ thống. |

---

## 2. Công nghệ sử dụng & Quy mô hệ thống

| Thành phần | Công nghệ / Quy mô thực tế |
| :--- | :--- |
| **Runtime & Framework** | Node.js (`>= 20.0.0`), Express `5.3.0` (mô hình MVC) |
| **Giao diện (SSR)** | Pug `3.0.4` (`43` file template), Vanilla CSS & JavaScript |
| **Cơ sở dữ liệu** | MongoDB Atlas (`mongoose 9.11.4`), cơ chế Dual-mode Store |
| **Quy mô mã nguồn** | **21** Models · **23** Controllers (`21` API + `2` Web) · **18** Services · **3** Middlewares · **212** REST API routes · **39** Web SSR routes |
| **Xác thực & Bảo mật** | JWT (HttpOnly Cookie & Bearer Token), `bcryptjs`, **Google OAuth 2.0**, OTP quên mật khẩu qua Gmail SMTP (`nodemailer`), phân quyền **RBAC 4 vai trò** |
| **Thanh toán** | **COD**, **VietQR + SePay Webhook** đối soát tự động 24/7, **VNPAY (Sandbox)** |
| **AI & Tiện ích** | **AI Chatbot tư vấn** (`@google/genai` — Google Gemini API + fallback), `multer`, `swagger-ui-express`, `morgan` |
| **Triển khai Cloud** | **Vercel** (`vercel.json`, region `sin1`, entrypoint `api/index.js`) + tên miền riêng `https://www.ntthuy.store` |

---

## 3. Tính năng chính

### A. Mua sắm theo biến thể & So sánh sản phẩm
* Quản lý sản phẩm tách biệt giá, ảnh và tồn kho theo từng **màu sắc / kích thước**; tìm kiếm, lọc theo danh mục, khoảng giá, sale, sắp xếp và phân trang.
* **So sánh 2–3 sản phẩm cùng danh mục** (`/compare`): đối chiếu trực tiếp giá bán, chất liệu, kích thước, màu còn hàng và lọc nhanh điểm khác biệt.
* Giỏ hàng và danh sách yêu thích lưu riêng theo từng tài khoản; hỗ trợ đăng nhập bằng Email hoặc **Google OAuth 2.0**.

### B. Chính sách 4 Hạng Hội Viên (Tự động nâng hạng)
Hệ thống tự động cộng dồn các đơn đã giao thành công để nâng hạng và kiểm tra điều kiện khi khách áp dụng mã giảm giá:

| Hạng | Điều kiện | Giảm tự động | Quyền lợi thêm |
| :--- | :--- | :--- | :--- |
| **Mới** | Dưới 2 đơn hoặc dưới 1 triệu | `0%` | Dùng mã giảm giá công khai |
| **Bạc** | Từ 2 đơn & tổng ≥ 1 triệu | **3%** *(tối đa 100K)* | Freeship từ 199K; mã riêng hạng Bạc |
| **Vàng** | Từ 4 đơn & tổng ≥ 3 triệu | **5%** *(tối đa 200K)* | Freeship từ 199K; mã riêng hạng Vàng |
| **VIP** | Từ 6 đơn & tổng ≥ 6 triệu | **8%** *(tối đa 350K)* | Freeship mọi đơn; toàn bộ mã VIP |

### C. Đặt hàng, Thanh toán & Chống giữ hàng ảo
* Đặt hàng nhanh không cần đăng nhập hoặc bằng tài khoản; tra cứu tiến độ đơn tại `/track-order` bằng mã đơn + SĐT.
* Máy chủ tính lại toàn bộ giá bán, phí vận chuyển, ưu đãi hạng hội viên và voucher.
* Tự động lưu lại SĐT/địa chỉ nhận hàng cho tài khoản đăng nhập bằng Google sau lần đặt đầu tiên.
* 3 phương thức thanh toán: **COD**, **VietQR** (tự động nhận thông báo tiền vào qua SePay 24/7) và **VNPAY (Sandbox)**; kèm kiểm soát giữ hàng 15 phút và chống giữ hàng ảo (`CheckoutRestriction`).

### D. Trung tâm Thông báo & Báo có hàng đúng màu/size
* Biểu tượng Chuông trên header hiển thị thông báo và số chưa đọc riêng cho từng tài khoản; chỉ gửi thông báo đặt hàng khi đơn COD đặt xong hoặc đơn Online đã thanh toán (tránh rác từ đơn nháp).
* Bấm vào thông báo sẽ mở thẳng đúng đơn hàng liên quan.
* Khách đăng ký email khi một **màu hoặc size** cụ thể hết hàng; khi Admin nhập lại tồn kho, hệ thống tự đối chiếu và gửi 1 thông báo qua Email + Chuông dẫn thẳng về trang sản phẩm đã chọn sẵn đúng phiên bản đó.

### E. Đánh giá xác minh, Đổi trả & Hỗ trợ khách hàng (Live Chat + AI Chatbot)
* **Đánh giá xác minh mua hàng (`isVerified`):** chỉ gắn nhãn xác minh cho tài khoản thực sự đã mua và nhận hàng thành công.
* **Đổi trả & Bảo hành trực tuyến (`ReturnRequest`):** khách gửi yêu cầu kèm ảnh chụp ngay trong lịch sử đơn hàng; shop duyệt và cập nhật tiến độ trực tuyến.
* **Live Chat 2 chiều** với nhân viên CSKH và đăng ký bản tin chào mừng (`Subscriber`).
* **AI Chatbot tư vấn:** gợi ý sản phẩm theo tồn kho thật, giải đáp chính sách; khi đã đăng nhập có thể tra cứu riêng về đơn hàng, hạng hội viên và thông báo của chính tài khoản đó.

### F. Cổng quản trị (`/admin`) & Phân quyền 4 vai trò (RBAC)
* **4 vai trò thực tế:** `admin` (Quản trị viên), `manager` (Quản lý cửa hàng), `support` (Chăm sóc khách hàng), `user` (Khách hàng).
* Dashboard thống kê doanh thu & đơn hàng; quản lý danh mục, sản phẩm, tồn kho biến thể (`InventoryLog`), đơn hàng, đổi trả, voucher, đánh giá, bài viết, liên hệ, live chat, phân quyền nhân sự và cấu hình AI Chatbot.
* **Lịch sử thay đổi giá (`PriceChangeLog`):** ghi vết chính xác giá cũ → giá mới, người sửa, thời điểm chỉnh sửa; hỗ trợ lọc và **xuất file CSV**.

---

## 4. Tài khoản mẫu kiểm thử (theo `src/services/seedData.js`)

| Vai trò | Email | Mật khẩu | Phạm vi quyền hạn |
| :--- | :--- | :--- | :--- |
| **Quản trị viên (`admin`)** | `admin@atelier.vn` | `Admin@123` | Toàn quyền hệ thống, doanh thu, sản phẩm, đơn hàng, phân quyền nhân sự & tài khoản. |
| **Quản lý cửa hàng (`manager`)** | `manager@atelier.vn` | `Manager@123` | Quản lý danh mục, sản phẩm, tồn kho, duyệt đơn, mã giảm giá, bài viết & xem thống kê. |
| **Chăm sóc khách hàng (`support`)** | `support@atelier.vn` | `Support@123` | Xử lý đơn hàng, trả lời Live Chat, phản hồi liên hệ & kiểm duyệt đánh giá. |
| **Khách hàng (`user`)** | `user@atelier.vn` | `User@123` | Mua sắm, so sánh sản phẩm, đặt hàng, tích lũy lên hạng & theo dõi đơn của mình. |

---

## 5. Hướng dẫn cài đặt & chạy cục bộ

### Yêu cầu môi trường
* **Node.js `>= 20.0.0`** và **npm**.
* Tài khoản/URI **MongoDB Atlas** (hoặc MongoDB cục bộ).

### Các bước thực hiện
```bash
# 1. Cài đặt dependencies
npm install

# 2. Tạo file .env từ mẫu và điền thông tin của bạn
copy .env.example .env

# 3. (Tùy chọn) Khởi tạo dữ liệu mẫu lên MongoDB
npm run seed

# 4. Khởi chạy server
npm start
# hoặc
npm run dev
```

### Nhóm biến môi trường chính (xem đầy đủ trong `.env.example`)
* **Ứng dụng & Database:** `PORT`, `NODE_ENV`, `APP_URL`, `JWT_SECRET`, `MONGODB_URI`.
* **Gmail SMTP (OTP & Thông báo):** `EMAIL_USER`, `EMAIL_PASS`.
* **Google OAuth 2.0:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`.
* **VietQR / SePay / VNPAY:** `VIETQR_BANK_ID`, `VIETQR_BANK_BIN`, `VIETQR_BANK_NAME`, `VIETQR_ACCOUNT_NO`, `VIETQR_ACCOUNT_NAME`, `SEPAY_API_KEY`, `PAYOS_CHECKSUM_KEY`, `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`, `VNPAY_URL`, `VNPAY_RETURN_URL`.
* **AI Chatbot:** `GEMINI_API_KEY`, `GEMINI_MODEL`.

> **Lưu ý bảo mật:** Không commit file `.env` hoặc bất kỳ khóa API/mật khẩu thật nào lên GitHub.

---

## 6. Cơ sở dữ liệu — 21 Mongoose Models (`src/models/`)

| Nhóm nghiệp vụ | Các Model |
| :--- | :--- |
| **Tài khoản & Phân quyền** | `User` |
| **Sản phẩm & Tương tác** | `Category`, `Product`, `Cart`, `Wishlist`, `Review` |
| **Đơn hàng & Khuyến mãi** | `Order`, `OrderItem`, `Voucher`, `CheckoutRestriction` |
| **Kho vận & Kiểm soát giá** | `InventoryLog`, `PriceChangeLog`, `StockAlert` |
| **Hậu mãi & Thông báo** | `ReturnRequest`, `Notification` |
| **Hỗ trợ & AI Chatbot** | `SupportConversation`, `ChatLog`, `ChatSetting` |
| **Nội dung & Liên hệ** | `Blog`, `Contact`, `Subscriber` |

---

## 7. Tổng quan 212 RESTful API Endpoints (`/api`)

Chi tiết tham số, payload mẫu và công cụ gọi thử trực tiếp được cung cấp đầy đủ qua Swagger UI tại **`/docs`** và **`/docs/full`**. Các nhóm route chính (`src/routes/api/index.js`):

| Nhóm | Tiền tố | Mô tả chính |
| :--- | :--- | :--- |
| **Xác thực & Tài khoản** | `/api/auth`, `/api/users`, `/api/roles` | Đăng ký, đăng nhập, Google OAuth, OTP quên mật khẩu, hồ sơ, quản lý user & phân quyền RBAC. |
| **Danh mục & Sản phẩm** | `/api/categories`, `/api/products`, `/api/reviews` | CRUD sản phẩm/danh mục, lọc/tìm kiếm/phân trang, biến thể màu/size, so sánh và đánh giá xác minh. |
| **Giỏ hàng & Yêu thích** | `/api/cart`, `/api/wishlist`, `/api/vouchers` | Giỏ hàng theo tài khoản, wishlist, kiểm tra & quản lý mã giảm giá theo hạng hội viên. |
| **Đơn hàng & Thanh toán** | `/api/orders`, `/api/payment` | Tạo đơn, tra cứu, duyệt/hủy/cập nhật trạng thái, thanh toán VietQR/SePay Webhook & VNPAY. |
| **Kho & Lịch sử giá** | `/api/inventory`, `/api/price-history` | Điều chỉnh tồn kho theo biến thể, nhật ký xuất nhập kho & lịch sử đổi giá xuất CSV. |
| **Thông báo & Hậu mãi** | `/api/notifications`, `/api/stock-alerts`, `/api/returns` | Thông báo chuông cá nhân, đăng ký báo có hàng lại & yêu cầu đổi trả kèm ảnh. |
| **CSKH, AI & Nội dung** | `/api/chat`, `/api/support-chat`, `/api/blogs`, `/api/contacts`, `/api/newsletter`, `/api/system` | AI Chatbot tư vấn, Live Chat 2 chiều, bài viết blog, liên hệ, bản tin & trạng thái hệ thống. |

---

## 8. Cấu trúc mã nguồn

```text
LTWPMC/DoAn/
├── api/
│   └── index.js                 # Serverless entrypoint cho Vercel
├── index.js                     # Điểm khởi chạy server cục bộ (http://localhost:3000)
├── package.json                 # Dependencies & scripts (start, dev, seed)
├── vercel.json                  # Cấu hình deploy Vercel (region sin1)
├── .env.example                 # Mẫu biến môi trường
│
├── src/
│   ├── app.js                   # Cấu hình Express 5, Pug SSR, Swagger, Flush & Error Handler
│   ├── config/                  # db.js, swagger.js, swaggerFull.js
│   ├── models/                  # 21 Mongoose Schemas
│   ├── controllers/
│   │   ├── api/                 # 21 RESTful API Controllers
│   │   └── web/                 # 2 Web SSR Controllers (webController.js, adminController.js)
│   ├── services/                # 18 Services (dbStore, chatService, payment, mail, seed...)
│   ├── middleware/              # auth.js (JWT + RBAC), upload.js (Multer), validation.js
│   ├── routes/
│   │   ├── api/index.js         # 212 RESTful API endpoints
│   │   └── web/index.js         # 39 Web SSR routes (Storefront & /admin)
│   ├── utils/                   # runtimeEnv, mongoWriteTracker, vnTime
│   └── data/                    # Dữ liệu JSON fallback cục bộ
│
├── views/                       # 43 Pug templates
│   ├── layouts/                 # Master layouts
│   ├── partials/                # Header, footer, product card, modal, pagination...
│   └── pages/
│       ├── home, shop, product-detail, compare, cart, checkout, payment,
│       │   order-success, track-order, vnpay-gateway, profile, blog, about,
│       │   lookbook, contact, 404
│       ├── auth/                # login, register, forgot-password
│       └── admin/               # dashboard, products, product-form, categories, orders,
│                                # inventory, price-history, returns, reviews, vouchers,
│                                # blogs, contacts, live-chat, users, roles
│
└── public/                      # Static assets (css, js, images, uploads)
```

---

## 9. Gợi ý nhanh khi vấn đáp

1. **Sự khác nhau giữa SSR Route và REST API trong dự án?**
   * SSR Route (`src/routes/web/index.js`) render HTML sẵn bằng **Pug** trên máy chủ (tốt cho tốc độ tải đầu và SEO). REST API (`src/routes/api/index.js`) trao đổi dữ liệu JSON chuẩn cho AJAX, tích hợp bên thứ ba và kiểm thử qua Swagger `/docs`.
2. **Cơ chế xác thực và phân quyền 4 vai trò hoạt động như thế nào?**
   * Mật khẩu băm bằng `bcryptjs`. Khi đăng nhập, server cấp **JWT** lưu trong HttpOnly Cookie (hoặc Bearer Header). Middleware trong `src/middleware/auth.js` kiểm tra token và đối chiếu vai trò (`admin`, `manager`, `support`, `user`) ngay tại backend — chặn cả truy cập trực tiếp qua Postman/API.
3. **Kiến trúc `dbStore` + MongoDB Atlas và hướng nâng cấp?**
   * Hiện tại hệ thống dùng mô hình đồng bộ hai chế độ (cache-sync + MongoDB Atlas có flush cuối request trên Vercel serverless) giúp đồ án ổn định và phản hồi nhanh. Khi mở rộng lên quy mô thương mại lớn, hướng nâng cấp tiếp theo là truy vấn trực tiếp MongoDB kết hợp transaction, lưu ảnh trên Cloud Storage và bổ sung bộ kiểm thử tự động (CI/CD).
