const priceHistoryStore = require('../../services/priceHistoryStore');
const { toVnDateKey } = require('../../utils/vnTime');

function setNoStore(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
}

// @desc    List price change audit logs with filters + stats (Admin / Products)
// @route   GET /api/price-history/logs
const listPriceHistoryLogs = async (req, res) => {
  setNoStore(res);
  try {
    const {
      productId = '',
      variantKey = '',
      changeType = '',
      search = '',
      dateFrom = '',
      dateTo = '',
      page = 1,
      limit = 30
    } = req.query || {};

    const result = await priceHistoryStore.listLogs({
      productId,
      variantKey,
      changeType,
      search,
      dateFrom,
      dateTo,
      page: Number(page) || 1,
      limit: Number(limit) || 30
    });

    return res.status(200).json({
      success: true,
      data: result.logs,
      stats: result.stats,
      pagination: result.pagination
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Không thể tải lịch sử thay đổi giá.',
      error: err.message
    });
  }
};

// @desc    Export filtered price change history to UTF-8 BOM CSV
// @route   GET /api/price-history/export
const exportPriceHistoryCsv = async (req, res) => {
  setNoStore(res);
  try {
    const {
      productId = '',
      variantKey = '',
      changeType = '',
      search = '',
      dateFrom = '',
      dateTo = ''
    } = req.query || {};

    const result = await priceHistoryStore.listLogs({
      productId,
      variantKey,
      changeType,
      search,
      dateFrom,
      dateTo,
      page: 1,
      limit: 2000
    });

    const csv = priceHistoryStore.buildCsv(result.logs || []);
    const dateStamp = toVnDateKey(new Date()) || 'export';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="atelier-price-history-${dateStamp}.csv"`
    );
    return res.status(200).send(csv);
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi xuất file CSV lịch sử thay đổi giá.',
      error: err.message
    });
  }
};

module.exports = {
  listPriceHistoryLogs,
  exportPriceHistoryCsv
};

