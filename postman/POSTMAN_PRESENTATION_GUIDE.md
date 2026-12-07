# 🏆 HƯỚNG DẪN KIỂM THỬ VÀ THUYẾT TRÌNH API VỚI POSTMAN
> **Dự Án:** Nền Tảng Thương Mại Điện Tử Phụ Kiện Thời Trang Cao Cấp Atelier (Atelier Accessories)  
> **Kiến Trúc:** Node.js, Express, MongoDB Atlas (Cloud), RESTful API, JWT & Role-Based Access Control (RBAC).

---

## 📌 1. File Đã Chuẩn Bị Sẵn Cho Bạn Trong Thư Mục `postman/`

1. **`Atelier_API.postman_collection.json`**: Chứa toàn bộ **44 Requests API**, chia làm 8 thư mục nghiệp vụ, có sẵn các đoạn mã Script tự động lưu Token JWT, kiểm tra mã phản hồi HTTP `200`, `201` và xác thực dữ liệu trả về.
2. **`Atelier_Environment.postman_environment.json`**: Môi trường cấu hình sẵn biến `base_url` (`http://localhost:3000`), tài khoản Admin, Khách hàng, các mã đơn hàng, OTP và Token.

---

## 🚀 2. Cách Import Vào Postman (Chỉ Mất 30 Giây)

1. Mở ứng dụng **Postman** trên máy tính.
2. Ở góc trên bên trái, bấm vào nút **`Import`**.
3. Chọn kéo-thả (hoặc duyệt chọn) cả 2 file:
   - `postman/Atelier_API.postman_collection.json`
   - `postman/Atelier_Environment.postman_environment.json`
4. Ở góc trên bên phải của Postman (ô chọn Environment), chọn môi trường **`Atelier Local Environment`**.
5. Bấm vào thư mục Collection `Atelier Accessories - RESTful API Presentation Collection` là bạn đã sẵn sàng!

---

## 🎬 3. Kịch Bản Thuyết Trình Mẫu (Trình Tự Demo Đỉnh Cao Cho Giảng Viên / Hội Đồng)

### BƯỚC 1: Kiểm Tra Trạng Thái Hệ Thống & Kết Nối MongoDB Atlas Live
- **Request:** `00. Hệ Thống & Kiểm Tra Kết Nối` $\rightarrow$ `0.1 Kiểm tra trạng thái hệ thống`
- **Thao tác:** Bấm **`Send`**.
- **Lời thoại thuyết trình:**  
  > *"Em xin bắt đầu bằng việc kiểm tra tình trạng máy chủ. API `/api/system/status` xác nhận hệ thống đang kết nối trực tiếp với cụm cơ sở dữ liệu đám mây **MongoDB Atlas**. Toàn bộ số lượng Categories, Products, Users, Orders, Reviews, Blogs đều được tải thời gian thực."*
- **Điểm nhấn:** Mã phản hồi `200 OK`, `database.connected: true`.

---

### BƯỚC 2: Cơ Chế Xác Thực JWT & Phân Quyền (RBAC)
- **Request:** `01. Xác Thực` $\rightarrow$ `1.1 Đăng nhập Quản Trị Viên (Admin Login)`
- **Thao tác:** Bấm **`Send`**.
- **Lời thoại thuyết trình:**  
  > *"Hệ thống sử dụng cơ chế bảo mật Token JWT (JSON Web Token). Khi đăng nhập tài khoản Quản trị viên (`admin@atelier.vn`), server sẽ ký và trả về một JWT Token. Trong Postman, em đã viết sẵn Post-response Script tự động trích xuất token này và nạp vào biến môi trường `{{token}}` cho tất cả các Request bảo mật phía sau."*
- **Request kế tiếp:** `1.3 Lấy thông tin tài khoản hiện tại (Get Me)` $\rightarrow$ Bấm **`Send`** để chứng minh Header `Authorization: Bearer {{token}}` hoạt động hoàn hảo.

---

### BƯỚC 2.1: Quy Trình Quên & Khôi Phục Mật Khẩu (Bảo Mật OTP 3 Bước)
- **Điểm sáng công nghệ:** Quy trình khôi phục mật khẩu đạt chuẩn bảo mật ngân hàng gồm 3 bước:
  1. `1.6 Quên mật khẩu - Gửi mã OTP`: Gửi email kèm mã OTP 6 số (có lưu thời hạn 10 phút, tự hủy sau 5 lần gõ sai). Response trả về mã `devOtp` ngay lập tức để tiện test.
  2. `1.7 Xác thực mã OTP`: Xác thực mã 6 số, hệ thống cấp JWT `resetToken` chuyên dụng (hạn 15 phút).
  3. `1.8 Đặt lại mật khẩu mới`: Sử dụng `resetToken` cập nhật mật khẩu mới mã hóa bcrypt.
- **Có thể biểu diễn trực tiếp trên Web UI:** Mở trình duyệt vào `http://localhost:3000/forgot-password` với giao diện 3 bước cực kỳ trực quan và đẹp mắt!

---

### BƯỚC 3: Nghiệp Vụ Khách Hàng - Tra Cứu Vận Đơn & Mua Hàng
- **Request:** `05. Đơn Hàng` $\rightarrow$ `5.1 Tra cứu vận đơn theo Mã đơn hàng`
- **Thao tác:** Bấm **`Send`** với mã đơn `ORD-89421`.
- **Lời thoại thuyết trình:**  
  > *"Đây là tính năng tra cứu vận đơn không cần đăng nhập dành cho khách hàng. API trả về chi tiết lộ trình đơn hàng, người nhận, số điện thoại và tiến độ đóng gói/giao hàng."*
- **Request kế tiếp:** `5.3 Tạo đơn hàng mới (Checkout COD)` $\rightarrow$ Bấm **`Send`** để tạo đơn hàng mới, server tự động tính toán tổng tiền, sinh mã vận đơn `ORD-xxxxx` và lưu ngay vào MongoDB Atlas.

---

### BƯỚC 4: Nghiệp Vụ Khách Hàng - Đánh Giá Tự Do Kiểu Google Maps
- **Request:** `04. Đánh Giá & Phản Hồi` $\rightarrow$ `4.2 Khách tự do gửi đánh giá chân thực`
- **Thao tác:** Bấm **`Send`** với số sao (1 - 5 sao), nhận xét và các tag trải nghiệm thực tế.
- **Lời thoại thuyết trình:**  
  > *"Phần đánh giá sản phẩm được thiết kế mở giống Google Maps: Người dùng và khách mua hàng có thể đánh giá số sao tùy thích, đính kèm nhận xét chân thật. Sau đó, Quản trị viên có thể kiểm duyệt và gửi phản hồi chăm sóc khách hàng qua API `4.4 Phản hồi đánh giá (Shop Reply)`."*
- **Request:** `4.4 Phản hồi đánh giá (Shop Reply)` $\rightarrow$ Bấm **`Send`** phản hồi của shop xuất hiện ngay lập tức.

---

### BƯỚC 5: Nghiệp Vụ Quản Trị - Sản Phẩm, Danh Mục & Tạp Chí
- **Request:** `03. Sản Phẩm` $\rightarrow$ `3.4 [Admin] Thêm sản phẩm mới kèm biến thể`
- **Thao tác:** Bấm **`Send`**.
- **Lời thoại thuyết trình:**  
  > *"Hệ thống quản lý sản phẩm hỗ trợ đa biến thể màu sắc, kích thước, ảnh đại diện riêng cho từng phân loại và thông số kỹ thuật (Specs) lưu trữ dạng cấu trúc linh hoạt trên MongoDB."*
- **Request:** `07. Quản Lý Tạp Chí` $\rightarrow$ `7.3 [Admin] Đăng bài viết tạp chí mới` & `7.5 Bật/Tắt ẩn hiện bài viết`
- **Thao tác:** Bấm **`Send`**.
- **Lời thoại thuyết trình:**  
  > *"Trang Quản lý Bài viết vừa hoàn thiện cho phép Admin đăng bài viết mới với slug tự sinh chuẩn SEO, hỗ trợ bật/tắt ẩn hiện công khai bằng 1 click thông qua API PATCH."*

---

### BƯỚC 6: Trình Diễn Toàn Diện Với Postman Collection Runner (Tùy Chọn - Cực Kỳ Ấn Tượng)
1. Trong Postman, click chuột phải vào thư mục gốc `Atelier Accessories - RESTful API Presentation Collection`.
2. Chọn **`Run collection`**.
3. Bấm nút màu xanh **`Run Atelier Accessories...`**.
4. Toàn bộ **44/44 tests sẽ chạy tự động và hiện bảng xanh 100% Passed**!

---

## 📋 4. Bảng Tra Cứu Tài Khoản Demo

| Vai trò | Email | Mật khẩu | Quyền hạn |
| :--- | :--- | :--- | :--- |
| **Quản Trị Viên (Admin)** | `admin@atelier.vn` | `Admin@123` | Toàn quyền CRUD Sản phẩm, Danh mục, Đơn hàng, Đánh giá, Người dùng, Bài viết |
| **Khách Hàng (Customer)** | `user@atelier.vn` | `User@123` | Mua hàng, theo dõi đơn, gửi đánh giá, đổi mật khẩu cá nhân |

