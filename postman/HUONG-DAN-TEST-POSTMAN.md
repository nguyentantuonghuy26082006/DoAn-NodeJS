# Hướng Dẫn Test API Bằng Postman — Atelier Accessories

Bộ kiểm thử **100% tiếng Việt** gồm **9 thư mục / 75 request** đã gắn sẵn Bearer Token, `pm.test(...)` và bước **dọn dẹp tự động ở thư mục 09** (tự tạo tài khoản/dữ liệu tạm khi chạy và xóa sạch khi kết thúc — **không làm bẩn database thật**).

---

## 1. Các file cần Import vào Postman
1. **Collection:** `postman/Atelier-Accessories.postman_collection.json`
2. **Environment (Localhost):** `postman/Atelier-Localhost.postman_environment.json` *(dùng `http://localhost:3000`)*
3. **Environment (Production — tùy chọn):** `postman/Atelier-Production.postman_environment.json` *(dùng `https://www.ntthuy.store`)*

> **Nếu bạn đã import bản tiếng Anh cũ:** hãy xóa Collection và Environment cũ trong Postman (chuột phải → **Delete**) rồi Import lại 2 file mới để hiển thị bản tiếng Việt mới nhất.

---

## 2. Cách Import & Chạy Toàn Bộ Trong 1 Cú Click (Khuyên dùng)

1. Đảm bảo server cục bộ đang chạy: `npm start` *(mở thử `http://localhost:3000/api/system/status`)*.
2. Mở **Postman Desktop App** → bấm **Import** → kéo thả cả 2 file:
   - `Atelier-Accessories.postman_collection.json`
   - `Atelier-Localhost.postman_environment.json`
3. Nhìn góc trên **bên phải** Postman → chọn Environment **`Atelier Localhost (3000)`**.
4. Bấm chuột phải vào **`Atelier Accessories - Bộ Test API Đầy Đủ`** → chọn **Run collection**.
5. Giữ nguyên thứ tự từ **01 → 09** → bấm **Run Atelier Accessories - Bộ Test API Đầy Đủ**.
6. Kết quả mong đợi: **75/75 request xanh PASS**, và sau khi kết thúc dữ liệu tạm đã được xóa sạch ở thư mục `09. Dọn dẹp dữ liệu test (Giữ DB sạch)`.

> **Lưu ý khi bấm Send lẻ:** Nếu bạn bấm **Send** trực tiếp vào một request trong thư mục `05 → 08` (như *Thêm sản phẩm vào giỏ hàng*) mà chưa chạy `02` và `04`, các biến như `{{testProductId}}` hay `{{tempUserToken}}` sẽ rỗng nên server trả `400 Bad Request` hoặc `401`. Hãy chạy bằng **Run collection** để Postman tự điền biến từ đầu đến cuối.

---

## 3. 6 Request Nên Mở Sẵn Để Demo Khi Thầy Hỏi Vấn Đáp

| # | Request | Điều chứng minh cho Giảng viên |
| :---: | :--- | :--- |
| 1 | `01. Kiểm tra trạng thái hệ thống & MongoDB` | Server đang kết nối **MongoDB Atlas** thật và đếm số lượng dữ liệu theo collection. |
| 2 | `02. Đăng nhập Quản trị viên (Lưu adminToken)` | Đăng nhập kiểm tra mật khẩu băm `bcryptjs`, trả về **JWT** và tự lưu vào biến môi trường. |
| 3 | `03. Khách hàng gọi /api/users (Kiểm tra chặn 403)` | **Phân quyền RBAC chặt chẽ:** dù gửi request thẳng từ Postman kèm token hợp lệ của khách hàng vẫn bị chặn **`403 Forbidden`**. |
| 4 | `04. Tạo sản phẩm sai dữ liệu (Kiểm tra Validation 400)` | **Validation ở Backend:** giá âm / tên quá ngắn bị chặn **`400 Bad Request`**. |
| 5 | `06. Tạo đơn hàng COD có áp Voucher` → `Tra cứu đơn công khai (Mã đơn + SĐT)` | Tạo đơn có **Voucher**, tự trừ kho, trả mã đơn `ORD-...`, tra cứu bằng mã đơn + SĐT. |
| 6 | `08. Hỏi AI Chatbot (Có đăng nhập JWT)` | Gọi **AI Chatbot** (`POST /api/chat`) đọc đúng dữ liệu tài khoản đang đăng nhập mà không nhận `userId` giả từ client (chống IDOR). |

---

## 4. Kiểm tra tài liệu Swagger bổ sung
Ngoài Postman, bạn có thể mở trực tiếp giao diện Swagger UI để xem toàn bộ **212 APIs** và gọi thử ngay trên trình duyệt:
- Localhost: `http://localhost:3000/docs` *(bản đầy đủ: `http://localhost:3000/docs/full`)*
- Production: `https://www.ntthuy.store/docs`
