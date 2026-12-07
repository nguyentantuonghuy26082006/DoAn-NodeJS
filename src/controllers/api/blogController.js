const fs = require('fs');
const path = require('path');
const dbStore = require('../../services/dbStore');
const { isServerless } = require('../../utils/runtimeEnv');
const { resolveUploadedFileUrl } = require('../../middleware/upload');

// @desc    Get all blog posts (Supports search, category filter, visibility, sort)
// @route   GET /api/blogs
const getBlogs = (req, res) => {
  try {
    const { search, category, visibility, sort, page, limit } = req.query;
    const isAdmin = req.user && ['admin', 'manager'].includes(req.user.role);
    const includeHidden = isAdmin;

    const blogs = dbStore.getBlogPosts({
      search,
      category,
      visibility,
      sort,
      page,
      limit,
      includeHidden
    });

    const stats = dbStore.getBlogStats();

    return res.status(200).json({
      success: true,
      count: blogs.length,
      stats,
      data: blogs
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi tải danh sách bài viết',
      error: error.message
    });
  }
};

// @desc    Get single blog post by ID or Slug
// @route   GET /api/blogs/:id
const getBlogById = (req, res) => {
  try {
    const { id } = req.params;
    const isAdmin = req.user && ['admin', 'manager'].includes(req.user.role);
    const blog = dbStore.getBlogPostById(id) || dbStore.getBlogPostBySlug(id);

    if (!blog || (!isAdmin && blog.isHidden)) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài viết hoặc bài viết đã bị gỡ.'
      });
    }

    return res.status(200).json({
      success: true,
      data: blog
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi lấy thông tin bài viết',
      error: error.message
    });
  }
};

// Helper: Tự động lưu các ảnh base64 (data:image/...) được dán vào nội dung thành tệp tĩnh trong /public/uploads/blogs
const saveBase64ImagesToDisk = (html) => {
  if (!html || typeof html !== 'string') return '';
  if (isServerless) return html;
  const blogUploadDir = path.join(__dirname, '../../../public/uploads/blogs');
  if (!fs.existsSync(blogUploadDir)) {
    fs.mkdirSync(blogUploadDir, { recursive: true });
  }

  return html.replace(/<img[^>]+src=["'](data:image\/(png|jpeg|jpg|webp|gif);base64,([^"']+))["'][^>]*>/gi, (match, fullDataUri, ext, base64Data) => {
    try {
      const buffer = Buffer.from(base64Data, 'base64');
      const fileExt = ext === 'jpeg' ? 'jpg' : ext;
      const filename = `blog-inline-${Date.now()}-${Math.round(Math.random() * 1e4)}.${fileExt}`;
      const filePath = path.join(blogUploadDir, filename);
      fs.writeFileSync(filePath, buffer);
      return match.replace(fullDataUri, `/uploads/blogs/${filename}`);
    } catch (err) {
      console.error('[Error saving inline blog image]:', err);
      return match;
    }
  });
};

// Helper: Tự động chuyển đổi văn bản thường thành các đoạn HTML <p> chuẩn nếu chưa có thẻ HTML
const formatBlogContent = (raw) => {
  if (!raw || typeof raw !== 'string') return '';
  let trimmed = raw.trim();
  // Tự động chuyển đổi các ảnh base64 thành file tĩnh
  trimmed = saveBase64ImagesToDisk(trimmed);

  if (/<(p|h[1-6]|div|blockquote|ul|ol|table|section|article|strong|em|b|i)[^>]*>/i.test(trimmed)) {
    return trimmed;
  }
  return trimmed
    .split(/\n\s*\n/)
    .map(para => para.trim())
    .filter(Boolean)
    .map(para => `<p>${para.replace(/\n/g, '<br/>')}</p>`)
    .join('\n');
};

// @desc    Upload blog image (Cover or in-content)
// @route   POST /api/blogs/upload-image
const uploadBlogImage = (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng chọn tệp hình ảnh để tải lên!'
      });
    }
    const imageUrl = resolveUploadedFileUrl(req.file, 'blogs');
    return res.status(200).json({
      success: true,
      message: 'Tải ảnh lên thành công!',
      url: imageUrl
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi tải ảnh lên',
      error: error.message
    });
  }
};

// @desc    Create new blog post
// @route   POST /api/blogs
const createBlog = (req, res) => {
  try {
    const {
      title,
      slug,
      summary,
      content,
      category,
      author,
      authorAvatar,
      coverImage,
      readTime,
      tags,
      isFeatured,
      isHidden
    } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập tiêu đề bài viết.'
      });
    }

    const defaultAuthor = (req.user && req.user.name) ? req.user.name : 'Atelier Editorial Team';
    const defaultAvatar = (req.user && req.user.avatar) ? req.user.avatar : 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80';

    const newBlog = dbStore.createBlogPost({
      title: title.trim(),
      slug,
      summary: summary ? summary.trim() : '',
      content: formatBlogContent(content),
      category: category ? category.trim() : 'Phong Cách & Phối Đồ',
      author: author && author.trim() ? author.trim() : defaultAuthor,
      authorAvatar: authorAvatar && authorAvatar.trim() ? authorAvatar.trim() : defaultAvatar,
      coverImage: coverImage && coverImage.trim() ? coverImage.trim() : 'https://images.unsplash.com/photo-1548036328-c9fa89d128fa?auto=format&fit=crop&w=1200&q=80',
      readTime: readTime ? readTime.trim() : '4 phút đọc',
      tags: tags || [],
      isFeatured: !!isFeatured,
      isHidden: !!isHidden
    });

    return res.status(201).json({
      success: true,
      message: 'Tạo bài viết mới thành công!',
      data: newBlog
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi tạo bài viết mới',
      error: error.message
    });
  }
};

// @desc    Update existing blog post
// @route   PUT /api/blogs/:id
const updateBlog = (req, res) => {
  try {
    const { id } = req.params;
    const existing = dbStore.getBlogPostById(id);

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài viết để cập nhật.'
      });
    }

    if (req.body && req.body.content !== undefined) {
      req.body.content = formatBlogContent(req.body.content);
    }

    const updatedBlog = dbStore.updateBlogPost(id, req.body);

    return res.status(200).json({
      success: true,
      message: 'Cập nhật bài viết thành công!',
      data: updatedBlog
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi cập nhật bài viết',
      error: error.message
    });
  }
};

// @desc    Toggle blog post visibility (Ẩn / Hiện bài viết)
// @route   PATCH /api/blogs/:id/visibility
const toggleBlogVisibility = (req, res) => {
  try {
    const { id } = req.params;
    const blog = dbStore.toggleBlogVisibility(id);

    if (!blog) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài viết.'
      });
    }

    return res.status(200).json({
      success: true,
      message: blog.isHidden ? 'Đã tạm ẩn bài viết khỏi Tạp chí!' : 'Đã công khai hiển thị bài viết trên Tạp chí!',
      data: blog
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi đổi trạng thái hiển thị bài viết',
      error: error.message
    });
  }
};

// @desc    Delete a blog post - Supports soft delete to trash & permanent delete
// @route   DELETE /api/blogs/:id
const deleteBlog = (req, res) => {
  try {
    const { id } = req.params;
    const existing = dbStore.getBlogPostById(id);

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài viết để xóa.'
      });
    }

    const isPermanent = req.query?.permanent === 'true' || req.body?.permanent === true;
    if (isPermanent) {
      const success = dbStore.deleteBlogPost(id);
      return res.status(200).json({
        success: true,
        message: `Đã xóa vĩnh viễn bài viết "${existing.title}" khỏi hệ thống!`
      });
    }

    const result = dbStore.moveToTrashBlog(id);
    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.message
      });
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      blog: result.blog
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi xóa bài viết',
      error: error.message
    });
  }
};

// @desc    Restore blog from trash
// @route   PATCH /api/blogs/:id/restore
const restoreBlog = (req, res) => {
  try {
    const { id } = req.params;
    const result = dbStore.restoreBlog(id);
    if (!result.success) {
      return res.status(404).json({ success: false, message: result.message });
    }
    return res.status(200).json({
      success: true,
      message: result.message,
      blog: result.blog
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi khôi phục bài viết', error: error.message });
  }
};

// @desc    Get trashed blogs
// @route   GET /api/blogs/trash
const getTrashBlogs = (req, res) => {
  try {
    const trash = dbStore.getTrashBlogs();
    return res.status(200).json({
      success: true,
      count: trash.length,
      data: trash
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi tải thùng rác bài viết', error: error.message });
  }
};

// @desc    Empty blog trash
// @route   DELETE /api/blogs/trash/empty
const emptyTrashBlogs = (req, res) => {
  try {
    const deleted = dbStore.emptyTrashBlogs();
    return res.status(200).json({
      success: true,
      message: `Đã dọn sạch vĩnh viễn ${deleted.length} bài viết khỏi Thùng Rác.`,
      count: deleted.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khi dọn thùng rác', error: error.message });
  }
};

// @desc    Bulk delete blogs
// @route   POST /api/blogs/bulk-delete
const bulkDeleteBlogs = (req, res) => {
  try {
    const { ids, permanent } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một bài viết.' });
    }
    const isPermanent = permanent === true || req.query?.permanent === 'true';
    const results = [];
    for (const id of ids) {
      if (isPermanent) {
        const ok = dbStore.deleteBlogPost(id);
        if (ok) results.push(id);
      } else {
        const r = dbStore.moveToTrashBlog(id);
        if (r.success) results.push(id);
      }
    }
    return res.status(200).json({
      success: true,
      message: isPermanent ? `Đã xóa vĩnh viễn ${results.length} bài viết.` : `Đã chuyển ${results.length} bài viết vào Thùng Rác.`,
      count: results.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi xử lý hàng loạt', error: error.message });
  }
};

// @desc    Bulk restore blogs
// @route   POST /api/blogs/bulk-restore
const bulkRestoreBlogs = (req, res) => {
  try {
    const { ids } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một bài viết.' });
    }
    const restored = [];
    for (const id of ids) {
      const r = dbStore.restoreBlog(id);
      if (r.success) restored.push(id);
    }
    return res.status(200).json({
      success: true,
      message: `Đã khôi phục ${restored.length} bài viết thành công!`,
      count: restored.length
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi khôi phục hàng loạt', error: error.message });
  }
};

module.exports = {
  getBlogs,
  getBlogById,
  getTrashBlogs,
  createBlog,
  updateBlog,
  toggleBlogVisibility,
  deleteBlog,
  restoreBlog,
  emptyTrashBlogs,
  bulkDeleteBlogs,
  bulkRestoreBlogs,
  uploadBlogImage
};

