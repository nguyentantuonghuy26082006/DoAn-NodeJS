const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { isServerless } = require('../utils/runtimeEnv');

function ensureDirSafe(dirPath) {
  if (isServerless) return;
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function resolveUploadedFileUrl(file, localSubdir) {
  if (!file) return '';
  if (file.filename) {
    return `/uploads/${localSubdir}/${file.filename}`;
  }
  if (file.buffer) {
    const mime = file.mimetype || 'image/png';
    return `data:${mime};base64,${file.buffer.toString('base64')}`;
  }
  return '';
}

const uploadDir = path.join(__dirname, '../../public/uploads/avatars');
ensureDirSafe(uploadDir);

const diskAvatarStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    ensureDirSafe(uploadDir);
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const userId = req.user ? req.user.id : 'user';
    const timestamp = Date.now();
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `avatar-${userId}-${timestamp}${ext}`);
  }
});

const fileFilter = (req, file, cb) => {
  const allowedExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
  const ext = path.extname(file.originalname).toLowerCase();

  if (allowedExtensions.includes(ext) && file.mimetype.startsWith('image/')) {
    cb(null, true);
  } else {
    cb(new Error('Chỉ chấp nhận tệp định dạng hình ảnh (.jpg, .jpeg, .png, .webp, .gif)!'), false);
  }
};

const memStorage = multer.memoryStorage();

const uploadAvatar = multer({
  storage: isServerless ? memStorage : diskAvatarStorage,
  limits: {
    fileSize: isServerless ? 2 * 1024 * 1024 : 5 * 1024 * 1024
  },
  fileFilter
});

const productUploadDir = path.join(__dirname, '../../public/uploads/products');
ensureDirSafe(productUploadDir);

const diskProductStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    ensureDirSafe(productUploadDir);
    cb(null, productUploadDir);
  },
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    const rand = Math.round(Math.random() * 1e4);
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `prod-${timestamp}-${rand}${ext}`);
  }
});

const uploadProductImage = multer({
  storage: isServerless ? memStorage : diskProductStorage,
  limits: {
    fileSize: isServerless ? 3 * 1024 * 1024 : 10 * 1024 * 1024
  },
  fileFilter
});

const blogUploadDir = path.join(__dirname, '../../public/uploads/blogs');
ensureDirSafe(blogUploadDir);

const diskBlogStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    ensureDirSafe(blogUploadDir);
    cb(null, blogUploadDir);
  },
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    const rand = Math.round(Math.random() * 1e4);
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `blog-${timestamp}-${rand}${ext}`);
  }
});

const uploadBlogImage = multer({
  storage: isServerless ? memStorage : diskBlogStorage,
  limits: {
    fileSize: isServerless ? 3 * 1024 * 1024 : 20 * 1024 * 1024
  },
  fileFilter
});

const returnEvidenceDir = path.join(__dirname, '../../public/uploads/returns');
ensureDirSafe(returnEvidenceDir);

const diskReturnEvidenceStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    ensureDirSafe(returnEvidenceDir);
    cb(null, returnEvidenceDir);
  },
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    const rand = Math.round(Math.random() * 1e4);
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `rma-${timestamp}-${rand}${ext}`);
  }
});

const uploadReturnImages = multer({
  storage: isServerless ? memStorage : diskReturnEvidenceStorage,
  limits: {
    fileSize: isServerless ? 1 * 1024 * 1024 : 5 * 1024 * 1024,
    files: 4
  },
  fileFilter
});

module.exports = {
  uploadAvatar,
  uploadProductImage,
  uploadBlogImage,
  uploadReturnImages,
  resolveUploadedFileUrl
};
