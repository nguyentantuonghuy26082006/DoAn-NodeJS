const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const User = require('../../models/User');
const dbStore = require('../../services/dbStore');
const emailService = require('../../services/emailService');
const otpStore = require('../../services/otpStore');
const { JWT_SECRET } = require('../../middleware/auth');
const { getAuthCookieOptions, getClearAuthCookieOptions } = require('../../utils/runtimeEnv');

const signToken = (id) => {
  return jwt.sign({ id }, JWT_SECRET, { expiresIn: '7d' });
};

// @desc    Register a new user
// @route   POST /api/auth/register
const register = async (req, res) => {
  try {
    const { name, email, password, phone, address } = req.body;

    const existingUser = dbStore.findUserByEmail(email);
    if (existingUser) {
      if (existingUser.authProvider === 'google' || existingUser.googleId) {
        return res.status(409).json({
          success: false,
          isGoogleAccount: true,
          message: 'Email này đã được liên kết với tài khoản Google. Vui lòng bấm vào nút "Đăng Nhập Bằng Google" bên dưới để tiếp tục mua sắm.'
        });
      }
      return res.status(409).json({
        success: false,
        message: 'Địa chỉ email này đã được sử dụng. Vui lòng đăng nhập hoặc sử dụng chức năng quên mật khẩu.'
      });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const newUser = dbStore.createUser({
      name,
      email,
      password: hashedPassword,
      phone: phone || '',
      address: address || '',
      role: 'user',
      status: 'active',
      authProvider: 'local'
    });

    await dbStore.persistUserToMongo(newUser).catch(() => {});
    await dbStore.reconcileUserOrders(newUser).catch(e => {
      console.warn('Auto-link orders warning:', e.message);
    });

    const token = signToken(newUser.id);

    // Set cookie
    res.cookie('token', token, getAuthCookieOptions(req));

    const { password: _, ...userWithoutPass } = newUser;
    return res.status(201).json({
      success: true,
      message: 'Đăng ký tài khoản thành công!',
      data: {
        user: userWithoutPass,
        token
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi đăng ký', error: error.message });
  }
};

// @desc    Login user
// @route   POST /api/auth/login
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    const user = dbStore.findUserByEmail(email);
    if (!user || user.isDeleted) {
      return res.status(401).json({
        success: false,
        message: 'Email hoặc mật khẩu không chính xác.'
      });
    }

    // CHECK: If user registered via Google and has no local password
    if ((user.authProvider === 'google' || user.googleId) && (!user.password || user.password === '')) {
      return res.status(400).json({
        success: false,
        isGoogleAccount: true,
        message: 'Tài khoản này được đăng ký thông qua Google và chưa tạo mật khẩu riêng. Vui lòng bấm vào nút "Đăng Nhập Bằng Google" bên dưới để đăng nhập nhanh.'
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      // If user has Google linked, provide helpful guidance
      if (user.authProvider === 'google' || user.googleId) {
        return res.status(401).json({
          success: false,
          isGoogleAccount: true,
          message: 'Mật khẩu không chính xác. Tài khoản này có liên kết Google, bạn có thể bấm "Đăng Nhập Bằng Google" để truy cập ngay mà không cần mật khẩu.'
        });
      }
      return res.status(401).json({
        success: false,
        message: 'Email hoặc mật khẩu không chính xác.'
      });
    }

    if (user.status === 'locked') {
      return res.status(403).json({
        success: false,
        message: 'Tài khoản của bạn đã bị tạm khóa bởi Quản trị viên. Vui lòng liên hệ bộ phận hỗ trợ.'
      });
    }

    // Update lastLogin timestamp
    dbStore.updateUser(user.id, { lastLogin: new Date() });

    const token = signToken(user.id);

    res.cookie('token', token, getAuthCookieOptions(req));

    const { password: _, ...userWithoutPass } = user;
    const defaultWorkspace = dbStore.getDefaultWorkspaceForRole(user.role);
    return res.status(200).json({
      success: true,
      message: 'Đăng nhập thành công!',
      data: {
        user: userWithoutPass,
        token,
        defaultWorkspace
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi đăng nhập', error: error.message });
  }
};

function resolveGoogleCallbackUrl(req) {
  const protocol = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000').split(',')[0].trim();
  const defaultCallback = `${protocol}://${host}/api/auth/google/callback`;
  const envCallback = (process.env.GOOGLE_CALLBACK_URL || '').trim();
  const isReqLocal = host.toLowerCase().startsWith('localhost') || host.toLowerCase().startsWith('127.0.0.1');
  const isEnvLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(envCallback);
  return (envCallback && !(isEnvLocal && !isReqLocal)) ? envCallback : defaultCallback;
}

// @desc    Initiate Real Google OAuth 2.0 Web Flow (Redirects to Google)
// @route   GET /api/auth/google
const googleAuthRedirect = (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret || clientId.includes('YOUR_GOOGLE') || clientSecret.includes('YOUR_GOOGLE')) {
    return res.redirect('/login?error=' + encodeURIComponent('Chưa cấu hình GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET trong file .env. Vui lòng thiết lập thông tin từ Google Cloud Console.'));
  }

  const redirectUri = resolveGoogleCallbackUrl(req);

  const rootUrl = 'https://accounts.google.com/o/oauth2/v2/auth';
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'offline',
    prompt: 'select_account' // Forces Google to show account selection (current account or another account)
  });

  return res.redirect(`${rootUrl}?${params.toString()}`);
};

// @desc    Handle Real Google OAuth 2.0 Callback
// @route   GET /api/auth/google/callback
const googleAuthCallback = async (req, res) => {
  try {
    const { code, error } = req.query;

    if (error) {
      return res.redirect('/login?error=' + encodeURIComponent('Bạn đã hủy hoặc từ chối đăng nhập bằng Google.'));
    }

    if (!code) {
      return res.redirect('/login?error=' + encodeURIComponent('Không nhận được mã xác thực (code) từ máy chủ Google.'));
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const redirectUri = resolveGoogleCallbackUrl(req);

    // 1. Exchange authorization code for access token
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      })
    });

    const tokenData = await tokenRes.json();
    if (tokenData.error || !tokenData.access_token) {
      console.error('[Google OAuth Token Error]:', tokenData);
      return res.redirect('/login?error=' + encodeURIComponent('Xác thực thất bại với Google: ' + (tokenData.error_description || tokenData.error)));
    }

    // 2. Fetch user profile from Google UserInfo endpoint
    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    const profile = await profileRes.json();

    if (!profile || !profile.email) {
      return res.redirect('/login?error=' + encodeURIComponent('Không thể đọc thông tin email từ tài khoản Google của bạn.'));
    }

    if (profile.email_verified === false) {
      return res.redirect('/login?error=' + encodeURIComponent('Email Google của bạn chưa được Google xác minh. Vui lòng xác minh email trước khi đăng nhập.'));
    }

    const email = profile.email.toLowerCase().trim();
    const { locked, user } = await dbStore.upsertGoogleUser({
      googleId: profile.sub || '',
      email,
      name: profile.name || email.split('@')[0],
      avatar: profile.picture || '',
      emailVerified: profile.email_verified !== false
    });

    if (locked) {
      return res.redirect('/login?locked=1');
    }

    // 3. Issue JWT Token and set cookie
    const token = signToken(user.id);
    res.cookie('token', token, getAuthCookieOptions(req));

    // Role-based smart redirect: Staff goes directly to their workspace, customer goes to /profile
    const targetUrl = dbStore.getDefaultWorkspaceForRole(user.role);
    return res.redirect(targetUrl);
  } catch (err) {
    console.error('[Google Callback Exception]:', err);
    return res.redirect('/login?error=' + encodeURIComponent('Lỗi hệ thống máy chủ khi xử lý phản hồi từ Google.'));
  }
};

// @desc    Google OAuth Sign-in & Sign-up (verified Google ID Token)
// @route   POST /api/auth/google
const googleAuth = async (req, res) => {
  try {
    const { credential } = req.body || {};
    if (!credential || typeof credential !== 'string') {
      return res.status(401).json({
        success: false,
        message: 'Thiếu token xác thực từ Google. Vui lòng đăng nhập qua nút Google chính thức.'
      });
    }

    // Verify Google ID Token signature & audience via Google tokeninfo endpoint
    const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
    const payload = await verifyRes.json();

    if (!verifyRes.ok || !payload || payload.error || !payload.email) {
      return res.status(401).json({
        success: false,
        message: 'Token Google không hợp lệ hoặc đã hết hạn.'
      });
    }

    if (String(payload.email_verified) !== 'true') {
      return res.status(401).json({
        success: false,
        message: 'Email Google chưa được xác minh.'
      });
    }

    const configuredClientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
    if (configuredClientId && !configuredClientId.includes('YOUR_GOOGLE') && payload.aud !== configuredClientId) {
      return res.status(401).json({
        success: false,
        message: 'Token Google không khớp với ứng dụng ATELIER.'
      });
    }

    const cleanEmail = String(payload.email).toLowerCase().trim();
    const { locked, user } = await dbStore.upsertGoogleUser({
      googleId: payload.sub || '',
      email: cleanEmail,
      name: payload.name || cleanEmail.split('@')[0],
      avatar: payload.picture || '',
      emailVerified: true
    });

    if (locked) {
      return res.status(403).json({
        success: false,
        message: 'Tài khoản của bạn đã bị khóa bởi Quản trị viên. Vui lòng liên hệ bộ phận hỗ trợ.'
      });
    }

    // Issue JWT and Set Cookie
    const token = signToken(user.id);
    res.cookie('token', token, getAuthCookieOptions(req));

    const { password: _, ...userWithoutPass } = user;
    const defaultWorkspace = dbStore.getDefaultWorkspaceForRole(user.role);
    return res.status(200).json({
      success: true,
      message: `Xin chào ${user.name}! Đăng nhập Google thành công.`,
      data: {
        user: userWithoutPass,
        token,
        defaultWorkspace
      }
    });
  } catch (error) {
    console.error('[Google Auth Error]:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi đăng nhập qua Google',
      error: error.message
    });
  }
};

// @desc    Logout user
// @route   POST /api/auth/logout
const logout = (req, res) => {
  res.clearCookie('token', getClearAuthCookieOptions(req));
  res.clearCookie('token', { path: '/' });
  return res.status(200).json({
    success: true,
    message: 'Đăng xuất thành công!'
  });
};

// @desc    Get current user profile
// @route   GET /api/auth/me
const getMe = (req, res) => {
  const { password: _, ...userWithoutPass } = req.user;
  return res.status(200).json({
    success: true,
    data: userWithoutPass
  });
};

const VN_MOBILE_REGEX = /^0[35789][0-9]{8}$/;

function normalizeVnMobileInput(raw) {
  let digits = String(raw ?? '').trim().replace(/[\s.\-()]/g, '');
  if (digits.startsWith('+84')) digits = '0' + digits.slice(3);
  else if (digits.startsWith('84') && digits.length >= 11) digits = '0' + digits.slice(2);
  return digits;
}

// @desc    Update current user profile (name, phone, address)
// @route   PUT /api/auth/me
const updateMe = async (req, res) => {
  try {
    const { name, phone, address } = req.body;
    const userId = req.user.id;
    const cleanName = String(name ?? '').trim();

    if (cleanName.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Họ và tên phải có tối thiểu 2 ký tự.'
      });
    }

    let nextPhone = req.user.phone || '';
    if (phone !== undefined) {
      const cleanPhone = normalizeVnMobileInput(phone);
      if (cleanPhone && !VN_MOBILE_REGEX.test(cleanPhone)) {
        return res.status(400).json({
          success: false,
          message: 'Số điện thoại không hợp lệ (cần đúng 10 số di động Việt Nam, bắt đầu bằng 03/05/07/08/09).'
        });
      }
      nextPhone = cleanPhone;
    }

    const updates = {
      name: cleanName,
      phone: nextPhone,
      address: address !== undefined ? String(address ?? '').trim() : (req.user.address || '')
    };

    const updatedUser = dbStore.updateUser(userId, updates);
    if (!updatedUser) {
      return res.status(404).json({ success: false, message: 'Người dùng không tồn tại' });
    }

    const { password: _, ...userWithoutPass } = updatedUser;
    return res.status(200).json({
      success: true,
      message: 'Cập nhật thông tin cá nhân thành công!',
      data: userWithoutPass
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi cập nhật thông tin', error: error.message });
  }
};

// @desc    Change password
// @route   PUT /api/auth/change-password
const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu mới phải có tối thiểu 6 ký tự.'
      });
    }

    const user = dbStore.findUserById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'Người dùng không tồn tại' });
    }

    // Nếu tài khoản đăng nhập chỉ qua Google SSO (chưa đặt mật khẩu riêng)
    if ((user.authProvider === 'google' || user.googleId) && (!user.password || user.password === '')) {
      return res.status(400).json({
        success: false,
        isGoogleAccount: true,
        message: 'Tài khoản của bạn đăng nhập và được bảo vệ thông qua Google (không dùng mật khẩu trên hệ thống Atelier). Bạn vui lòng quản lý và đổi mật khẩu trực tiếp trên Google.'
      });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu hiện tại không chính xác.'
      });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);
    dbStore.updateUser(user.id, { password: hashedPassword });

    return res.status(200).json({
      success: true,
      message: 'Đổi mật khẩu thành công!'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ', error: error.message });
  }
};

const PW_RESET_TTL_MS = 10 * 60 * 1000;
const PW_RESET_MAX_ATTEMPTS = 5;

function timingSafeOtpEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// @desc    Request Password Reset (Sends 6-digit OTP to Email)
// @route   POST /api/auth/forgot-password
const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (!email || !email.includes('@')) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp địa chỉ email hợp lệ.'
      });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = dbStore.findUserByEmail(normalizedEmail);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy tài khoản nào khớp với địa chỉ email này. Vui lòng kiểm tra lại chính tả hoặc đăng ký tài khoản mới.'
      });
    }

    // Kiểm tra tài khoản có bị khóa không
    if (user.status === 'locked') {
      return res.status(403).json({
        success: false,
        isLocked: true,
        message: 'Tài khoản của bạn hiện đang bị tạm khóa. Vui lòng liên hệ bộ phận hỗ trợ Atelier để được hỗ trợ mở khóa.'
      });
    }

    // Nếu tài khoản chỉ dùng Google SSO (chưa tạo mật khẩu cục bộ)
    if ((user.authProvider === 'google' || user.googleId) && (!user.password || user.password === '')) {
      return res.status(400).json({
        success: false,
        isGoogleAccount: true,
        message: 'Tài khoản của bạn được đăng nhập và bảo mật thông qua Google (không sử dụng mật khẩu trên hệ thống Atelier). Bạn chỉ cần bấm nút "Đăng Nhập Bằng Google" bên dưới để vào tài khoản. Nếu bạn quên mật khẩu Google, vui lòng khôi phục trực tiếp tại Google (accounts.google.com).'
      });
    }

    // Sinh mã ngẫu nhiên 6 chữ số an toàn (cryptographic)
    const otp = String(crypto.randomInt(100000, 1000000)).padStart(6, '0');
    const otpKey = `pwreset:${normalizedEmail}`;
    const expiresAtMs = Date.now() + PW_RESET_TTL_MS;

    // Lưu mã vào OTP store bền vững (MongoDB + RAM fallback) với thời hạn 10 phút
    await otpStore.setChallenge(
      otpKey,
      'password_reset',
      { otp, attempts: 0 },
      expiresAtMs
    );

    // Gửi email qua EmailService (chỉ gửi mã OTP thật qua Email, không trả lộ ra API)
    try {
      await emailService.sendPasswordResetOTP(user.email, user.name, otp);
    } catch (mailErr) {
      await otpStore.deleteChallenge(otpKey);
      const friendlyMsg = mailErr?.friendlyMessage || emailService.formatSmtpError(mailErr);
      return res.status(500).json({
        success: false,
        message: friendlyMsg,
        error: mailErr.message
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Mã xác nhận 6 số đã được gửi tới email của bạn. Vui lòng kiểm tra hộp thư (kể cả mục Spam).'
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi xử lý yêu cầu quên mật khẩu',
      error: error.message
    });
  }
};

// @desc    Verify 6-digit OTP and Issue JWT Reset Token
// @route   POST /api/auth/verify-reset-otp
const verifyResetOTP = async (req, res) => {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp email và mã xác nhận OTP.'
      });
    }

    const normalizedEmail = String(email || '').toLowerCase().trim();
    const cleanOtp = String(otp || '').trim();
    const otpKey = `pwreset:${normalizedEmail}`;

    const stored = await otpStore.getChallenge(otpKey);
    if (!stored || !stored.payload) {
      return res.status(400).json({
        success: false,
        message: 'Không tìm thấy yêu cầu đặt lại mật khẩu hoặc mã đã hết hạn. Vui lòng gửi lại yêu cầu.'
      });
    }

    // Kiểm tra hết hạn (10 phút)
    if (Date.now() > stored.expiresAt) {
      await otpStore.deleteChallenge(otpKey);
      return res.status(400).json({
        success: false,
        message: 'Mã xác nhận OTP đã hết hạn (quá 10 phút). Vui lòng yêu cầu mã mới.'
      });
    }

    const currentAttempts = Number(stored.payload.attempts) || 0;
    // Kiểm tra số lần nhập sai (giới hạn 5 lần)
    if (currentAttempts >= PW_RESET_MAX_ATTEMPTS) {
      await otpStore.deleteChallenge(otpKey);
      return res.status(400).json({
        success: false,
        message: 'Bạn đã nhập sai mã OTP quá 5 lần. Vui lòng yêu cầu mã mới để đảm bảo an toàn.'
      });
    }

    if (!timingSafeOtpEqual(stored.payload.otp, cleanOtp)) {
      const nextAttempts = currentAttempts + 1;
      const remaining = Math.max(0, PW_RESET_MAX_ATTEMPTS - nextAttempts);
      if (remaining === 0) {
        await otpStore.deleteChallenge(otpKey);
        return res.status(400).json({
          success: false,
          message: 'Bạn đã nhập sai mã OTP quá 5 lần. Vui lòng yêu cầu mã mới để đảm bảo an toàn.'
        });
      }
      await otpStore.setChallenge(
        otpKey,
        'password_reset',
        { otp: stored.payload.otp, attempts: nextAttempts },
        stored.expiresAt
      );
      return res.status(400).json({
        success: false,
        message: `Mã xác nhận OTP không chính xác. Bạn còn ${remaining} lần thử.`
      });
    }

    // OTP chính xác -> Xóa mã đã dùng khỏi store
    await otpStore.deleteChallenge(otpKey);

    const user = dbStore.findUserByEmail(normalizedEmail);

    // Ký JWT Reset Token chuyên dụng có hạn trong 15 phút
    const resetToken = jwt.sign(
      {
        id: user ? user.id : null,
        email: normalizedEmail,
        purpose: 'password_reset'
      },
      JWT_SECRET,
      { expiresIn: '15m' }
    );

    return res.status(200).json({
      success: true,
      message: 'Xác thực mã OTP thành công! Vui lòng tạo mật khẩu mới.',
      resetToken
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi xác thực mã OTP',
      error: error.message
    });
  }
};

// @desc    Reset Password with verified JWT Reset Token
// @route   POST /api/auth/reset-password
const resetPassword = async (req, res) => {
  try {
    const { resetToken, newPassword } = req.body;

    if (!resetToken || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp mã xác thực token và mật khẩu mới.'
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu mới phải có độ dài tối thiểu 6 ký tự.'
      });
    }

    // Verify JWT Reset Token
    let decoded;
    try {
      decoded = jwt.verify(resetToken, JWT_SECRET);
      if (decoded.purpose !== 'password_reset') {
        return res.status(400).json({
          success: false,
          message: 'Token không hợp lệ cho tác vụ đặt lại mật khẩu.'
        });
      }
    } catch (jwtError) {
      return res.status(400).json({
        success: false,
        message: 'Phiên đặt lại mật khẩu đã hết hạn hoặc không hợp lệ. Vui lòng thực hiện lại từ đầu.'
      });
    }

    const user = dbStore.findUserByEmail(decoded.email);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Tài khoản người dùng không còn tồn tại trên hệ thống.'
      });
    }

    // Mã hóa mật khẩu mới bằng bcrypt
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    // Cập nhật vào DB
    dbStore.updateUser(user.id, { password: hashedPassword });

    return res.status(200).json({
      success: true,
      message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập ngay bằng mật khẩu mới.'
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi cập nhật mật khẩu mới',
      error: error.message
    });
  }
};

module.exports = {
  register,
  login,
  googleAuthRedirect,
  googleAuthCallback,
  googleAuth,
  logout,
  getMe,
  updateMe,
  changePassword,
  forgotPassword,
  verifyResetOTP,
  resetPassword
};

