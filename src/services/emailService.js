const nodemailer = require('nodemailer');

function escapeEmailHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMultilineHtml(str) {
  return escapeEmailHtml(str).replace(/\r?\n/g, '<br>');
}

/**
 * Service gửi email thực tế qua Gmail SMTP sử dụng Google App Password
 */
class EmailService {
  /**
   * Lấy URL gốc của hệ thống (hỗ trợ linh hoạt cả Localhost lẫn Domain thực tế khi Deploy lên Hosting)
   */
  getBaseUrl() {
    let url = process.env.APP_URL || process.env.BASE_URL;
    if (!url) {
      const port = process.env.PORT || 3000;
      url = `http://localhost:${port}`;
    }
    return url.replace(/\/+$/, '');
  }

  getSenderEmail() {
    return String(process.env.EMAIL_USER || '').trim();
  }

  getTransporter() {
    const user = this.getSenderEmail();
    const rawPass = String(process.env.EMAIL_PASS || '').trim();
    const pass = rawPass.replace(/^["']|["']$/g, '').replace(/\s+/g, '');

    if (!user || !pass) {
      throw new Error('Chưa cấu hình EMAIL_USER và EMAIL_PASS trong biến môi trường.');
    }

    const host = String(process.env.SMTP_HOST || 'smtp.gmail.com').trim();
    const port = Number(process.env.SMTP_PORT) || 465;
    const secure =
      process.env.SMTP_SECURE !== undefined
        ? String(process.env.SMTP_SECURE).toLowerCase() === 'true'
        : port === 465;

    return nodemailer.createTransport({
      host,
      port,
      secure,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
      auth: {
        user,
        pass
      }
    });
  }

  formatSmtpError(err) {
    const code = String((err && err.code) || '').toUpperCase();
    const respCode = Number(err && err.responseCode) || 0;
    const msg = String((err && err.message) || err || '');

    if (
      code === 'EAUTH' ||
      respCode === 535 ||
      /535[- ]5\.7\.8|BadCredentials|Username and Password not accepted/i.test(msg)
    ) {
      return 'Xác thực Gmail SMTP thất bại (535 BadCredentials). Vui lòng tạo lại Google App Password 16 ký tự cho tài khoản EMAIL_USER và cập nhật biến EMAIL_PASS trên Vercel & .env.';
    }
    if (
      code === 'ETIMEDOUT' ||
      code === 'ESOCKET' ||
      code === 'ECONNECTION' ||
      /timeout|timed out|ECONNREFUSED|ENOTFOUND/i.test(msg)
    ) {
      return 'Kết nối máy chủ gửi email bị gián đoạn (timeout). Vui lòng thử lại sau ít giây.';
    }
    if (/EMAIL_USER|EMAIL_PASS|Chưa cấu hình/i.test(msg)) {
      return 'Hệ thống chưa được cấu hình đầy đủ EMAIL_USER / EMAIL_PASS để gửi email.';
    }
    return msg || 'Không thể gửi email qua SMTP.';
  }

  async verifyConnection() {
    try {
      const transporter = this.getTransporter();
      await transporter.verify();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: this.formatSmtpError(err) };
    }
  }

  /**
   * Gửi mã OTP 6 số qua email thực tế
   * @param {string} toEmail Email người nhận
   * @param {string} userName Tên người dùng
   * @param {string} otp Mã OTP 6 chữ số
   */
  async sendPasswordResetOTP(toEmail, userName, otp) {
    const transporter = this.getTransporter();
    const sender = this.getSenderEmail();
    const safeName = escapeEmailHtml(userName || 'Quý khách');
    const safeEmail = escapeEmailHtml(toEmail);
    const safeOtp = escapeEmailHtml(otp);

    // Template HTML thương hiệu thời trang cao cấp Atelier
    const htmlContent = `
      <div style="font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 580px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.05);">
        <!-- Header -->
        <div style="background-color: #0F172A; padding: 28px 24px; text-align: center; border-bottom: 2px solid #D97706;">
          <h1 style="margin: 0; color: #FFFFFF; font-size: 24px; letter-spacing: 3px; font-weight: 800;">ATELIER</h1>
          <p style="margin: 4px 0 0; color: #D97706; font-size: 11px; letter-spacing: 2px; text-transform: uppercase;">Contemporary Accessories</p>
        </div>

        <!-- Body -->
        <div style="padding: 32px 28px; color: #1E293B; line-height: 1.6;">
          <h2 style="margin-top: 0; font-size: 20px; color: #0F172A;">Yêu Cầu Khôi Phục Mật Khẩu</h2>
          <p>Xin chào <strong>${safeName}</strong>,</p>
          <p>Hệ thống nhận được yêu cầu đặt lại mật khẩu cho tài khoản liên kết với địa chỉ email <strong>${safeEmail}</strong> tại Atelier Accessories.</p>
          <p>Vui lòng sử dụng mã xác nhận (OTP) gồm 6 chữ số dưới đây để tiếp tục:</p>

          <!-- OTP Box -->
          <div style="margin: 28px 0; text-align: center;">
            <div style="display: inline-block; background-color: #F8FAFC; border: 2px dashed #D97706; border-radius: 8px; padding: 14px 32px;">
              <span style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #0F172A; font-family: monospace;">${safeOtp}</span>
            </div>
            <p style="margin-top: 10px; font-size: 12px; color: #64748B;">Mã xác thực có hiệu lực trong vòng <strong>10 phút</strong>.</p>
          </div>

          <div style="background-color: #FEF3C7; border-left: 4px solid #D97706; padding: 12px 16px; border-radius: 4px; font-size: 13px; color: #92400E; margin-bottom: 24px;">
            <strong>Lưu ý bảo mật:</strong> Tuyệt đối không chia sẻ mã này cho bất kỳ ai. Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email và tài khoản của bạn vẫn an toàn.
          </div>

          <p style="margin-bottom: 0; font-size: 14px; color: #475569;">Trân trọng,<br><strong>Đội ngũ Atelier Accessories Support</strong></p>
        </div>

        <!-- Footer -->
        <div style="background-color: #F8FAFC; padding: 18px 24px; text-align: center; border-top: 1px solid #E2E8F0; font-size: 12px; color: #94A3B8;">
          <p style="margin: 0;">Hotline CSKH: 1900 8888 | Email: support@atelier.vn</p>
          <p style="margin: 4px 0 0;">&copy; 2026 Atelier Accessories. All rights reserved.</p>
        </div>
      </div>
    `;

    try {
      const info = await transporter.sendMail({
        from: `"Atelier Accessories" <${sender}>`,
        to: toEmail,
        subject: `[Atelier Accessories] Mã xác thực khôi phục mật khẩu: ${otp}`,
        html: htmlContent
      });

      console.log(`[EmailService] Đã gửi mã OTP thực tế tới email ${toEmail}! MessageId: ${info.messageId}`);
      return { success: true, messageId: info.messageId };
    } catch (err) {
      const friendly = this.formatSmtpError(err);
      const wrapped = new Error(friendly);
      wrapped.friendlyMessage = friendly;
      wrapped.originalError = err;
      throw wrapped;
    }
  }

  /**
   * Gửi email xác nhận tiếp nhận liên hệ cho khách hàng
   */
  async sendContactCustomerConfirmation(contact) {
    try {
      const transporter = this.getTransporter();
      const sender = this.getSenderEmail();
      const topicText = contact.topicLabel || contact.topic || 'Yêu cầu tư vấn';
      const safeName = escapeEmailHtml(contact.name || 'Quý khách');
      const safeTopic = escapeEmailHtml(topicText);
      const safePhone = escapeEmailHtml(contact.phone || 'Chưa cung cấp');
      const safeMsgHtml = formatMultilineHtml(contact.message || '');

      const htmlContent = `
        <div style="font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.05);">
          <!-- Header -->
          <div style="background-color: #0F172A; padding: 26px 24px; text-align: center; border-bottom: 2px solid #D97706;">
            <h1 style="margin: 0; color: #FFFFFF; font-size: 24px; letter-spacing: 3px; font-weight: 800;">ATELIER</h1>
            <p style="margin: 4px 0 0; color: #D97706; font-size: 11px; letter-spacing: 2px; text-transform: uppercase;">Contemporary Accessories</p>
          </div>

          <!-- Body -->
          <div style="padding: 32px 28px; color: #1E293B; line-height: 1.6;">
            <h2 style="margin-top: 0; font-size: 19px; color: #0F172A;">Xác Nhận Đã Tiếp Nhận Yêu Cầu Liên Hệ</h2>
            <p>Xin chào <strong>${safeName}</strong>,</p>
            <p>Cảm ơn bạn đã liên hệ với <strong>Atelier Accessories</strong>. Chúng tôi xác nhận đã nhận được thông tin liên hệ của bạn với thông tin chi tiết như sau:</p>

            <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 18px; margin: 20px 0;">
              <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
                <tr>
                  <td style="padding: 6px 0; color: #64748B; width: 140px;">Chủ đề cần hỗ trợ:</td>
                  <td style="padding: 6px 0; font-weight: 700; color: #0F172A;">${safeTopic}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748B;">Số điện thoại:</td>
                  <td style="padding: 6px 0; font-weight: 600; color: #0F172A;">${safePhone}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748B;">Thời gian gửi:</td>
                  <td style="padding: 6px 0; color: #475569;">${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false })}</td>
                </tr>
                <tr>
                  <td style="padding: 10px 0 4px; color: #64748B; vertical-align: top;" colspan="2">
                    <div style="margin-bottom: 4px;">Nội dung tin nhắn:</div>
                    <div style="background-color: #FFFFFF; border: 1px solid #CBD5E1; border-left: 3px solid #D97706; border-radius: 4px; padding: 10px 14px; font-style: italic; color: #334155;">
                      “${safeMsgHtml}”
                    </div>
                  </td>
                </tr>
              </table>
            </div>

            <p style="font-size: 14px; color: #475569;">Đội ngũ chuyên viên chăm sóc khách hàng của Atelier sẽ nhanh chóng xử lý và phản hồi lại bạn qua số điện thoại hoặc email trong vòng <strong>tối đa 2 giờ làm việc</strong>.</p>
            
            <p style="margin-bottom: 0; font-size: 14px; color: #475569; margin-top: 24px;">Trân trọng,<br><strong>Đội ngũ Chăm Sóc Khách Hàng Atelier Accessories</strong></p>
          </div>

          <!-- Footer -->
          <div style="background-color: #F8FAFC; padding: 18px 24px; text-align: center; border-top: 1px solid #E2E8F0; font-size: 12px; color: #94A3B8;">
            <p style="margin: 0;">Hotline Hỗ Trợ: 1900 8888 | Email: cskh@atelier.vn</p>
            <p style="margin: 4px 0 0;">&copy; 2026 Atelier Accessories. All rights reserved.</p>
          </div>
        </div>
      `;

      const info = await transporter.sendMail({
        from: `"Atelier Accessories" <${sender}>`,
        to: contact.email,
        subject: `[Atelier Accessories] Đã tiếp nhận yêu cầu: ${topicText}`,
        html: htmlContent
      });

      console.log(`[EmailService] Đã gửi email xác nhận liên hệ tới ${contact.email} (MessageId: ${info.messageId})`);
      return { success: true, messageId: info.messageId };
    } catch (err) {
      const friendly = this.formatSmtpError(err);
      console.warn('[EmailService] Không thể gửi email xác nhận cho khách:', friendly);
      return { success: false, error: friendly };
    }
  }

  /**
   * Gửi thông báo có yêu cầu liên hệ mới đến Quản Trị Viên (Admin)
   */
  async sendAdminContactNotification(contact) {
    try {
      const transporter = this.getTransporter();
      const adminEmail = this.getSenderEmail();
      const topicText = contact.topicLabel || contact.topic || 'Yêu cầu tư vấn';
      const safeName = escapeEmailHtml(contact.name || 'Khách hàng');
      const safeEmail = escapeEmailHtml(contact.email || '');
      const safeEmailHref = encodeURIComponent(String(contact.email || ''));
      const safePhone = escapeEmailHtml(contact.phone || '');
      const safePhoneHref = escapeEmailHtml(String(contact.phone || '').replace(/[^\d+]/g, ''));
      const safeTopic = escapeEmailHtml(topicText);
      const safeMsgHtml = formatMultilineHtml(contact.message || '');

      const htmlContent = `
        <div style="font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.05);">
          <!-- Header -->
          <div style="background-color: #0F172A; padding: 22px 24px; text-align: center; border-bottom: 2px solid #2563EB;">
            <h2 style="margin: 0; color: #FFFFFF; font-size: 20px; font-weight: 800;">🔔 CÓ YÊU CẦU LIÊN HỆ MỚI</h2>
            <p style="margin: 4px 0 0; color: #93C5FD; font-size: 12px; letter-spacing: 1px;">HỆ THỐNG QUẢN TRỊ ATELIER ADMIN</p>
          </div>

          <!-- Body -->
          <div style="padding: 28px 24px; color: #1E293B; line-height: 1.6;">
            <p>Xin chào <strong>Quản Trị Viên</strong>,</p>
            <p>Hệ thống vừa ghi nhận một khách hàng gửi yêu cầu tư vấn / khiếu nại qua website Atelier:</p>

            <div style="background-color: #F8FAFC; border: 1px solid #CBD5E1; border-radius: 8px; padding: 18px; margin: 18px 0;">
              <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
                <tr>
                  <td style="padding: 6px 0; color: #64748B; width: 130px;">Khách hàng:</td>
                  <td style="padding: 6px 0; font-weight: 700; color: #0F172A;">${safeName}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748B;">Địa chỉ Email:</td>
                  <td style="padding: 6px 0; font-weight: 600; color: #2563EB;"><a href="mailto:${safeEmailHref}" style="color: #2563EB; text-decoration: none;">${safeEmail}</a></td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748B;">Số điện thoại:</td>
                  <td style="padding: 6px 0; font-weight: 600; color: #0F172A;"><a href="tel:${safePhoneHref}" style="color: #0F172A; text-decoration: none;">${safePhone}</a></td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748B;">Chủ đề:</td>
                  <td style="padding: 6px 0; font-weight: 700; color: #D97706;">${safeTopic}</td>
                </tr>
                <tr>
                  <td style="padding: 10px 0 4px; color: #64748B; vertical-align: top;" colspan="2">
                    <div style="margin-bottom: 4px; font-weight: 600;">Nội dung tin nhắn:</div>
                    <div style="background-color: #FFFFFF; border: 1px solid #E2E8F0; border-left: 3px solid #2563EB; border-radius: 4px; padding: 12px 14px; color: #1E293B; line-height: 1.5;">
                      ${safeMsgHtml}
                    </div>
                  </td>
                </tr>
              </table>
            </div>

            <div style="text-align: center; margin: 26px 0 10px;">
              <a href="${this.getBaseUrl()}/admin/contacts" target="_blank" style="display: inline-block; background-color: #0F172A; color: #FFFFFF; font-weight: 700; font-size: 14px; padding: 12px 28px; border-radius: 8px; text-decoration: none; box-shadow: 0 4px 6px rgba(15,23,42,0.2);">
                👉 Vào Trang Quản Trị Để Phản Hồi Ngay
              </a>
            </div>
          </div>

          <!-- Footer -->
          <div style="background-color: #F8FAFC; padding: 14px 24px; text-align: center; border-top: 1px solid #E2E8F0; font-size: 11px; color: #94A3B8;">
            <p style="margin: 0;">Thông báo tự động từ Atelier Accessories Notification Bot</p>
          </div>
        </div>
      `;

      const info = await transporter.sendMail({
        from: `"Atelier Notification Bot" <${adminEmail}>`,
        to: adminEmail,
        subject: `🔔 [Atelier Admin] Yêu cầu liên hệ mới từ ${contact.name} - ${topicText}`,
        html: htmlContent
      });

      console.log(`[EmailService] Đã gửi thông báo liên hệ mới tới Admin ${adminEmail} (MessageId: ${info.messageId})`);
      return { success: true, messageId: info.messageId };
    } catch (err) {
      const friendly = this.formatSmtpError(err);
      console.warn('[EmailService] Không thể gửi thông báo email cho Admin:', friendly);
      return { success: false, error: friendly };
    }
  }

  /**
   * Admin phản hồi trực tiếp tới email của khách hàng
   */
  async sendContactReply(toEmail, customerName, originalMessage, replyContent, adminName, topicLabel) {
    try {
      const transporter = this.getTransporter();
      const sender = this.getSenderEmail();
      const topicText = topicLabel || 'Tư vấn & Hỗ trợ khách hàng';
      const safeName = escapeEmailHtml(customerName || 'Quý khách');
      const safeTopic = escapeEmailHtml(topicText);
      const safeReplyHtml = formatMultilineHtml(replyContent || '');
      const safeAdminName = escapeEmailHtml(adminName || 'Ban Quản Trị Atelier Accessories');
      const safeOriginalHtml = originalMessage ? formatMultilineHtml(originalMessage) : '';

      const htmlContent = `
        <div style="font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.05);">
          <!-- Header -->
          <div style="background-color: #0F172A; padding: 26px 24px; text-align: center; border-bottom: 2px solid #D97706;">
            <h1 style="margin: 0; color: #FFFFFF; font-size: 24px; letter-spacing: 3px; font-weight: 800;">ATELIER</h1>
            <p style="margin: 4px 0 0; color: #D97706; font-size: 11px; letter-spacing: 2px; text-transform: uppercase;">Contemporary Accessories</p>
          </div>

          <!-- Body -->
          <div style="padding: 32px 28px; color: #1E293B; line-height: 1.6;">
            <h2 style="margin-top: 0; font-size: 19px; color: #0F172A;">Phản Hồi Yêu Cầu Từ Atelier Accessories</h2>
            <p>Kính gửi quý khách <strong>${safeName}</strong>,</p>
            <p>Đội ngũ Atelier Accessories xin gửi phản hồi chính thức cho vấn đề liên hệ <strong>"${safeTopic}"</strong> của quý khách như sau:</p>

            <!-- Admin Reply Box -->
            <div style="background-color: #F0FDF4; border: 1.5px solid #86EFAC; border-left: 4px solid #16A34A; border-radius: 8px; padding: 18px 20px; margin: 22px 0;">
              <div style="font-size: 13px; font-weight: 800; color: #15803D; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.5px;">
                💬 Thư Trả Lời Của Quản Trị Viên:
              </div>
              <div style="font-size: 15px; color: #0F172A; line-height: 1.6;">
                ${safeReplyHtml}
              </div>
              <div style="margin-top: 14px; font-size: 12px; color: #166534; font-weight: 600;">
                — ${safeAdminName} (${new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })})
              </div>
            </div>

            <!-- Original Quote Box -->
            ${safeOriginalHtml ? `
              <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px; padding: 12px 16px; margin: 18px 0; font-size: 13px; color: #64748B;">
                <div style="font-weight: 700; margin-bottom: 4px; color: #475569;">Yêu cầu ban đầu của bạn:</div>
                <div style="font-style: italic;">“${safeOriginalHtml}”</div>
              </div>
            ` : ''}

            <p style="font-size: 14px; color: #475569;">Nếu quý khách có thêm bất kỳ câu hỏi hoặc cần hỗ trợ thêm, vui lòng trả lời trực tiếp email này hoặc gọi hotline CSKH <strong>1900 8888</strong>.</p>
            
            <p style="margin-bottom: 0; font-size: 14px; color: #475569; margin-top: 24px;">Trân trọng cảm ơn,<br><strong>Đội ngũ Atelier Accessories Customer Service</strong></p>
          </div>

          <!-- Footer -->
          <div style="background-color: #F8FAFC; padding: 18px 24px; text-align: center; border-top: 1px solid #E2E8F0; font-size: 12px; color: #94A3B8;">
            <p style="margin: 0;">Hotline Hỗ Trợ: 1900 8888 | Email: cskh@atelier.vn</p>
            <p style="margin: 4px 0 0;">&copy; 2026 Atelier Accessories. All rights reserved.</p>
          </div>
        </div>
      `;

      const info = await transporter.sendMail({
        from: `"Atelier Accessories" <${sender}>`,
        to: toEmail,
        subject: `[Atelier Accessories] Phản hồi yêu cầu: ${topicText}`,
        html: htmlContent
      });

      console.log(`[EmailService] Đã gửi phản hồi email tới ${toEmail} thành công! MessageId: ${info.messageId}`);
      return { success: true, messageId: info.messageId };
    } catch (err) {
      const friendly = this.formatSmtpError(err);
      console.error('[EmailService] Lỗi khi gửi phản hồi email:', friendly);
      return { success: false, error: friendly };
    }
  }

  /**
   * Gửi email chào mừng hội viên & tặng mã Voucher 100K cho khách đăng ký bản tin
   * Thiết kế Luxury Minimalist đương đại (tối giản, sang trọng, thanh lịch, chuẩn tạp chí thời trang cao cấp)
   */
  async sendNewsletterWelcomeEmail(toEmail, voucherCode = 'ATELIER100', voucherValue = 100000) {
    try {
      const transporter = this.getTransporter();
      const sender = this.getSenderEmail();
      const formattedValue = Number(voucherValue).toLocaleString('vi-VN');
      const safeVoucherCode = escapeEmailHtml(voucherCode);
      const safeEmail = escapeEmailHtml(toEmail);

      const htmlContent = `
        <!DOCTYPE html>
        <html lang="vi">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Chào mừng bạn đến với Atelier</title>
        </head>
        <body style="margin: 0; padding: 36px 16px; background-color: #F8F9FA; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; -webkit-font-smoothing: antialiased;">
          <div style="max-width: 560px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 4px; overflow: hidden;">
            
            <!-- Header Wordmark -->
            <div style="padding: 38px 30px 24px; text-align: center; border-bottom: 1px solid #F3F4F6;">
              <h1 style="margin: 0; font-size: 22px; font-weight: 700; letter-spacing: 5px; color: #111827; text-transform: uppercase;">ATELIER</h1>
              <p style="margin: 6px 0 0; font-size: 10px; font-weight: 600; letter-spacing: 2.5px; color: #9CA3AF; text-transform: uppercase;">CONTEMPORARY ACCESSORIES &bull; JOURNAL</p>
            </div>

            <!-- Content Area -->
            <div style="padding: 36px 36px 32px; color: #374151;">
              <div style="text-align: center; margin-bottom: 24px;">
                <div style="font-size: 11px; font-weight: 600; letter-spacing: 2px; text-transform: uppercase; color: #6B7280; margin-bottom: 10px;">ĐẶC QUYỀN ĐÓN TIẾP</div>
                <h2 style="margin: 0 0 14px; font-size: 22px; font-weight: 600; color: #111827; line-height: 1.35; letter-spacing: -0.3px;">Chào mừng bạn đến với Atelier.</h2>
              </div>
              
              <p style="font-size: 14px; line-height: 1.7; color: #4B5563; margin: 0 0 14px;">
                Cảm ơn bạn đã đăng ký nhận ấn phẩm từ <strong>Atelier Style Journal</strong>.
              </p>
              <p style="font-size: 14px; line-height: 1.7; color: #4B5563; margin: 0 0 28px;">
                Mỗi tuần, bạn sẽ nhận được các bài viết chọn lọc về tư duy phối đồ, xu hướng phụ kiện da & trang sức titan cao cấp, cùng thông báo độc quyền về các đợt phát hành phiên bản giới hạn.
              </p>

              <!-- Minimalist Clean Voucher Card -->
              <div style="background-color: #FAFAFA; border: 1px solid #111827; border-radius: 2px; padding: 26px 20px; margin: 28px 0; text-align: center;">
                <div style="font-size: 11px; font-weight: 600; letter-spacing: 2px; color: #6B7280; text-transform: uppercase; margin-bottom: 10px;">
                  MÃ ƯU ĐÃI ĐỘC QUYỀN
                </div>
                <div style="font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, Courier, monospace; font-size: 28px; font-weight: 700; letter-spacing: 5px; color: #111827; padding: 6px 0; margin-bottom: 8px;">
                  ${safeVoucherCode}
                </div>
                <div style="font-size: 14px; font-weight: 600; color: #111827; margin-bottom: 4px;">
                  Ưu đãi ${formattedValue}₫
                </div>
                <div style="font-size: 12px; color: #6B7280; line-height: 1.5;">
                  Áp dụng cho mọi đơn hàng phụ kiện từ 399.000₫ khi thanh toán trên website
                </div>
              </div>

              <!-- Minimalist Obsidian Button -->
              <div style="margin: 32px 0 26px; text-align: center;">
                <a href="${this.getBaseUrl()}/shop" target="_blank" style="display: inline-block; background-color: #111827; color: #FFFFFF; font-size: 12px; font-weight: 600; letter-spacing: 2px; text-transform: uppercase; padding: 15px 36px; border-radius: 2px; text-decoration: none;">
                  Khám Phá Bộ Sưu Tập
                </a>
              </div>

              <!-- Note -->
              <p style="font-size: 12px; line-height: 1.6; color: #9CA3AF; margin: 24px 0 0; padding-top: 18px; border-top: 1px solid #F3F4F6;">
                * Mã ưu đãi được lưu tự động cho tài khoản gắn với địa chỉ email <strong>${safeEmail}</strong>. Bạn chỉ cần nhập mã tại bước Giỏ Hàng hoặc Thanh Toán để áp dụng.
              </p>
            </div>

            <!-- Footer -->
            <div style="background-color: #FAFAFA; padding: 24px 30px; text-align: center; border-top: 1px solid #F3F4F6; font-size: 11px; color: #9CA3AF; line-height: 1.8;">
              <p style="margin: 0; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase; color: #4B5563;">ATELIER CONTEMPORARY ACCESSORIES</p>
              <p style="margin: 4px 0 0; color: #6B7280;">Hotline Hỗ Trợ: 1900 8888 &bull; Email: cskh@atelier.vn</p>
              <p style="margin: 6px 0 0; color: #9CA3AF; font-size: 10px;">&copy; 2026 Atelier Accessories. Mọi quyền được bảo lưu.</p>
            </div>

          </div>
        </body>
        </html>
      `;

      const info = await transporter.sendMail({
        from: `"Atelier Journal" <${sender}>`,
        to: toEmail,
        subject: `Atelier — Mã ưu đãi chào mừng bạn [${voucherCode}]`,
        html: htmlContent
      });

      console.log(`[EmailService] Đã gửi email chào mừng Minimalist tới ${toEmail} thành công! MessageId: ${info.messageId}`);
      return { success: true, messageId: info.messageId };
    } catch (err) {
      const friendly = this.formatSmtpError(err);
      console.error('[EmailService] Lỗi khi gửi email chào mừng:', friendly);
      return { success: false, error: friendly };
    }
  }

  /**
   * Gửi email chiến dịch hoặc thông điệp tùy chỉnh cho Subscriber (Minimalist Contemporary)
   */
  async sendCustomNewsletterEmail(toEmail, subject, contentText) {
    try {
      const transporter = this.getTransporter();
      const sender = this.getSenderEmail();
      const safeSubject = escapeEmailHtml(subject || 'Thông điệp từ Atelier');
      const safeContentHtml = formatMultilineHtml(contentText || '');

      const htmlContent = `
        <!DOCTYPE html>
        <html lang="vi">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>${safeSubject}</title>
        </head>
        <body style="margin: 0; padding: 36px 16px; background-color: #F8F9FA; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; -webkit-font-smoothing: antialiased;">
          <div style="max-width: 560px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 4px; overflow: hidden;">
            <div style="padding: 38px 30px 24px; text-align: center; border-bottom: 1px solid #F3F4F6;">
              <h1 style="margin: 0; font-size: 22px; font-weight: 700; letter-spacing: 5px; color: #111827; text-transform: uppercase;">ATELIER</h1>
              <p style="margin: 6px 0 0; font-size: 10px; font-weight: 600; letter-spacing: 2.5px; color: #9CA3AF; text-transform: uppercase;">CONTEMPORARY ACCESSORIES &bull; JOURNAL</p>
            </div>
            <div style="padding: 36px 36px 30px; color: #374151; line-height: 1.7; font-size: 14px;">
              <div style="color: #1F2937; margin-bottom: 24px;">
                ${safeContentHtml}
              </div>
              <div style="text-align: center; margin: 32px 0 10px;">
                <a href="${this.getBaseUrl()}" target="_blank" style="display: inline-block; background-color: #111827; color: #FFFFFF; font-size: 12px; font-weight: 600; letter-spacing: 2px; text-transform: uppercase; padding: 14px 34px; border-radius: 2px; text-decoration: none;">
                  Khám Phá Atelier
                </a>
              </div>
            </div>
            <div style="background-color: #FAFAFA; padding: 22px 30px; text-align: center; border-top: 1px solid #F3F4F6; font-size: 11px; color: #9CA3AF; line-height: 1.8;">
              <p style="margin: 0; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase; color: #4B5563;">ATELIER CONTEMPORARY ACCESSORIES</p>
              <p style="margin: 4px 0 0; color: #6B7280;">Hotline Hỗ Trợ: 1900 8888 &bull; Email: cskh@atelier.vn</p>
              <p style="margin: 6px 0 0; color: #9CA3AF; font-size: 10px;">&copy; 2026 Atelier Accessories. Mọi quyền được bảo lưu.</p>
            </div>
          </div>
        </body>
        </html>
      `;

      const info = await transporter.sendMail({
        from: `"Atelier Journal" <${sender}>`,
        to: toEmail,
        subject: subject || 'Atelier — Thông điệp dành cho bạn',
        html: htmlContent
      });

      console.log(`[EmailService] Đã gửi email tùy chỉnh tới ${toEmail}! MessageId: ${info.messageId}`);
      return { success: true, messageId: info.messageId };
    } catch (err) {
      const friendly = this.formatSmtpError(err);
      console.error('[EmailService] Lỗi khi gửi email tùy chỉnh:', friendly);
      return { success: false, error: friendly };
    }
  }

  /**
   * Gửi mã OTP 6 số thật qua Gmail SMTP để xác thực chính chủ thanh toán thẻ ATM / VNPAY
   */
  async sendPaymentVerificationOTP({ toEmail, customerName, orderCode, amount, bankName, maskedCard, otp, otpRef }) {
    const transporter = this.getTransporter();
    const sender = this.getSenderEmail();
    const formattedAmount = new Intl.NumberFormat('vi-VN').format(Math.round(Number(amount) || 0)) + ' VND';
    const safeName = escapeEmailHtml(customerName || 'Quý khách');
    const safeOrderCode = escapeEmailHtml(orderCode);
    const safeBank = escapeEmailHtml(bankName);
    const safeMaskedCard = escapeEmailHtml(maskedCard);
    const safeOtpRef = escapeEmailHtml(otpRef);
    const safeOtp = escapeEmailHtml(otp);

    const htmlContent = `
      <div style="font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 580px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.06);">
        <div style="background-color: #0F172A; padding: 24px; text-align: center; border-bottom: 3px solid #1D4ED8;">
          <h1 style="margin: 0; color: #FFFFFF; font-size: 22px; letter-spacing: 3px; font-weight: 800;">ATELIER &bull; VNPAY</h1>
          <p style="margin: 4px 0 0; color: #93C5FD; font-size: 11px; letter-spacing: 1.5px; text-transform: uppercase;">Xác Thực Giao Dịch Thanh Toán Thẻ (3D-Secure OTP)</p>
        </div>

        <div style="padding: 30px 28px; color: #1E293B; line-height: 1.6;">
          <p style="margin-top: 0;">Xin chào <strong>${safeName}</strong>,</p>
          <p>Hệ thống vừa tiếp nhận yêu cầu thanh toán trực tuyến bằng thẻ ATM nội địa cho đơn hàng tại <strong>Atelier Accessories</strong>:</p>

          <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 14px 18px; margin: 16px 0; font-size: 14px;">
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 5px 0; color: #64748B;">Mã đơn hàng:</td>
                <td style="padding: 5px 0; text-align: right; font-weight: 700; font-family: monospace; color: #0F172A;">${safeOrderCode}</td>
              </tr>
              <tr>
                <td style="padding: 5px 0; color: #64748B;">Ngân hàng &amp; Thẻ:</td>
                <td style="padding: 5px 0; text-align: right; font-weight: 600; color: #0F172A;">${safeBank} (${safeMaskedCard})</td>
              </tr>
              <tr>
                <td style="padding: 5px 0; color: #64748B;">Số tiền thanh toán:</td>
                <td style="padding: 5px 0; text-align: right; font-weight: 800; color: #DC2626; font-size: 16px;">${formattedAmount}</td>
              </tr>
              <tr>
                <td style="padding: 5px 0; color: #64748B;">Mã tham chiếu OTP:</td>
                <td style="padding: 5px 0; text-align: right; font-family: monospace; color: #475569;">${safeOtpRef}</td>
              </tr>
            </table>
          </div>

          <div style="margin: 24px 0; text-align: center;">
            <div style="font-size: 12px; color: #64748B; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 8px;">Mã Xác Thực OTP Của Bạn</div>
            <div style="display: inline-block; background-color: #EFF6FF; border: 2px dashed #2563EB; border-radius: 10px; padding: 14px 34px;">
              <span style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #1E3A8A; font-family: monospace;">${safeOtp}</span>
            </div>
            <p style="margin-top: 10px; font-size: 12px; color: #64748B;">Mã có hiệu lực trong vòng <strong>90 giây</strong> và chỉ dùng 1 lần. Nhập sai quá 3 lần phiên giao dịch sẽ tự động khóa.</p>
          </div>

          <div style="background-color: #FEF2F2; border-left: 4px solid #DC2626; padding: 11px 14px; border-radius: 4px; font-size: 13px; color: #991B1B;">
            <strong>Cảnh báo bảo mật:</strong> Tuyệt đối không cung cấp mã OTP này cho bất kỳ ai. Nếu bạn không thực hiện giao dịch này, hãy bỏ qua email để giao dịch tự động bị từ chối.
          </div>
        </div>

        <div style="background-color: #F8FAFC; padding: 16px 24px; text-align: center; border-top: 1px solid #E2E8F0; font-size: 12px; color: #94A3B8;">
          <p style="margin: 0;">Atelier Accessories &bull; Hệ thống thanh toán bảo mật chuẩn HMAC-SHA512</p>
        </div>
      </div>
    `;

    try {
      const info = await transporter.sendMail({
        from: `"Atelier Accessories Payment" <${sender}>`,
        to: toEmail,
        subject: `[Atelier] Mã OTP xác thực thanh toán đơn ${orderCode}: ${otp}`,
        html: htmlContent
      });

      console.log(`[EmailService] Đã gửi OTP thanh toán đơn ${orderCode} tới ${toEmail} (MessageId: ${info.messageId})`);
      return { success: true, messageId: info.messageId };
    } catch (err) {
      const friendly = this.formatSmtpError(err);
      const wrapped = new Error(friendly);
      wrapped.friendlyMessage = friendly;
      wrapped.originalError = err;
      throw wrapped;
    }
  }

  /**
   * Gửi email thông báo 1 lần duy nhất khi đúng phiên bản (Màu / Size) có hàng trở lại
   */
  async sendBackInStockEmail({
    toEmail,
    customerName,
    productName,
    productSlug,
    productImage,
    variantLabel,
    colorName,
    sizeName,
    price,
    originalPrice,
    stock
  }) {
    if (!toEmail || !String(toEmail).trim()) {
      return { sent: false, error: 'Thiếu địa chỉ email người nhận.' };
    }

    let transporter;
    try {
      transporter = this.getTransporter();
    } catch (cfgErr) {
      return { sent: false, error: this.formatSmtpError(cfgErr) };
    }

    const sender = this.getSenderEmail();
    const baseUrl = this.getBaseUrl();
    const cleanSlug = String(productSlug || '').trim();
    const qs = new URLSearchParams();
    if (colorName && colorName !== 'Tiêu chuẩn') qs.set('color', String(colorName).trim());
    if (sizeName) qs.set('size', String(sizeName).trim());
    const queryStr = qs.toString();
    const productUrl = `${baseUrl}/product/${encodeURIComponent(cleanSlug)}${queryStr ? `?${queryStr}` : ''}`;

    let absImage = String(productImage || '').trim();
    if (absImage.startsWith('/')) {
      absImage = `${baseUrl}${absImage}`;
    } else if (absImage && !/^https?:\/\//i.test(absImage)) {
      absImage = '';
    }

    const safeName = escapeEmailHtml(customerName || 'Quý khách');
    const safeProduct = escapeEmailHtml(productName || 'Sản phẩm ATELIER');
    const safeVariant = escapeEmailHtml(variantLabel || 'Phiên bản tiêu chuẩn');
    const safeUrl = escapeEmailHtml(productUrl);
    const safeImg = absImage ? escapeEmailHtml(absImage) : '';

    const numPrice = Math.max(0, Number(price) || 0);
    const numOrig = Math.max(0, Number(originalPrice) || 0);
    const numStock = Math.max(1, Math.round(Number(stock) || 1));
    const fmtVnd = (n) => new Intl.NumberFormat('vi-VN').format(Math.round(n)) + 'đ';
    const priceHtml =
      numPrice > 0
        ? `<span style="font-size: 18px; font-weight: 800; color: #DC2626;">${fmtVnd(numPrice)}</span>` +
          (numOrig > numPrice
            ? ` <span style="font-size: 13px; color: #94A3B8; text-decoration: line-through; margin-left: 6px;">${fmtVnd(numOrig)}</span>`
            : '')
        : '';

    const imageBlock = safeImg
      ? `<td style="width: 96px; vertical-align: top; padding-right: 16px;">
           <img src="${safeImg}" alt="${safeProduct}" style="width: 96px; height: 96px; object-fit: cover; border-radius: 10px; border: 1px solid #E2E8F0; display: block;">
         </td>`
      : '';

    const htmlContent = `
      <div style="font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 18px rgba(15, 23, 42, 0.06);">
        <div style="background-color: #0F172A; padding: 26px 24px; text-align: center; border-bottom: 3px solid #D97706;">
          <h1 style="margin: 0; color: #FFFFFF; font-size: 22px; letter-spacing: 3px; font-weight: 800;">ATELIER</h1>
          <p style="margin: 6px 0 0; color: #FCD34D; font-size: 11px; letter-spacing: 1.5px; text-transform: uppercase;">Phiên Bản Bạn Chờ Đã Có Hàng Trở Lại</p>
        </div>

        <div style="padding: 28px; color: #1E293B; line-height: 1.65;">
          <p style="margin-top: 0;">Xin chào <strong>${safeName}</strong>,</p>
          <p>Tin vui dành cho bạn! Phiên bản sản phẩm bạn đăng ký theo dõi tại <strong>Atelier Accessories</strong> vừa được nhập kho trở lại:</p>

          <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 12px; padding: 16px; margin: 20px 0;">
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                ${imageBlock}
                <td style="vertical-align: top;">
                  <div style="font-size: 16px; font-weight: 800; color: #0F172A; margin-bottom: 6px;">${safeProduct}</div>
                  <div style="display: inline-block; background-color: #FEF3C7; color: #92400E; border: 1px solid #FDE68A; font-size: 12px; font-weight: 700; padding: 3px 10px; border-radius: 999px; margin-bottom: 8px;">
                    Phiên bản: ${safeVariant}
                  </div>
                  ${priceHtml ? `<div style="margin-top: 4px;">${priceHtml}</div>` : ''}
                  <div style="margin-top: 6px; font-size: 12px; font-weight: 700; color: #047857;">
                    &#9679; Đang có sẵn ${numStock} sản phẩm tại kho
                  </div>
                </td>
              </tr>
            </table>
          </div>

          <div style="text-align: center; margin: 26px 0 22px;">
            <a href="${safeUrl}" style="display: inline-block; background-color: #0F172A; color: #FFFFFF; text-decoration: none; font-weight: 700; font-size: 14px; padding: 13px 28px; border-radius: 8px; letter-spacing: 0.3px;">
              Xem &amp; Đặt Mua Ngay &rarr;
            </a>
          </div>

          <div style="background-color: #FFFBEB; border-left: 4px solid #D97706; padding: 11px 14px; border-radius: 4px; font-size: 12.5px; color: #78350F;">
            <strong>Lưu ý:</strong> Số lượng mỗi phiên bản có giới hạn. Đây là thông báo gửi tự động <strong>1 lần duy nhất</strong> cho đăng ký của bạn tại Atelier Accessories.
          </div>
        </div>

        <div style="background-color: #F8FAFC; padding: 16px 24px; text-align: center; border-top: 1px solid #E2E8F0; font-size: 12px; color: #94A3B8;">
          <p style="margin: 0;">Atelier Accessories &bull; Hệ thống thông báo tồn kho tự động theo phiên bản</p>
        </div>
      </div>
    `;

    try {
      const info = await transporter.sendMail({
        from: `"Atelier Accessories" <${sender}>`,
        to: String(toEmail).trim(),
        subject: `[Atelier] "${productName}" (${variantLabel || 'Mặc định'}) đã có hàng trở lại!`,
        html: htmlContent
      });
      console.log(`[EmailService] Đã gửi thông báo có hàng lại (${variantLabel}) tới ${toEmail} (MessageId: ${info.messageId})`);
      return { sent: true, messageId: info.messageId };
    } catch (err) {
      const friendly = this.formatSmtpError(err);
      console.error('[EmailService] Lỗi gửi email thông báo có hàng:', friendly);
      return { sent: false, error: friendly };
    }
  }
}

module.exports = new EmailService();
