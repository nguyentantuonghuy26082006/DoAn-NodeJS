(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = data;
  }
  if (root) {
    root.ATELIER_VN_BANKS = data;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  return [
    // Phổ biến (10)
    {
      bin: '970436',
      code: 'VCB',
      shortName: 'Vietcombank',
      fullName: 'Ngân hàng TMCP Ngoại Thương Việt Nam',
      group: 'popular',
      popular: true,
      aliases: ['vietcombank', 'vcb', 'ngoai thuong']
    },
    {
      bin: '970407',
      code: 'TCB',
      shortName: 'Techcombank',
      fullName: 'Ngân hàng TMCP Kỹ Thương Việt Nam',
      group: 'popular',
      popular: true,
      aliases: ['techcombank', 'tcb', 'ky thuong']
    },
    {
      bin: '970422',
      code: 'MB',
      shortName: 'MB Bank',
      fullName: 'Ngân hàng TMCP Quân Đội',
      group: 'popular',
      popular: true,
      aliases: ['mb', 'mbbank', 'mb bank', 'quan doi']
    },
    {
      bin: '970418',
      code: 'BIDV',
      shortName: 'BIDV',
      fullName: 'Ngân hàng TMCP Đầu Tư và Phát Triển Việt Nam',
      group: 'popular',
      popular: true,
      aliases: ['bidv', 'dau tu va phat trien']
    },
    {
      bin: '970415',
      code: 'ICB',
      shortName: 'VietinBank',
      fullName: 'Ngân hàng TMCP Công Thương Việt Nam',
      group: 'popular',
      popular: true,
      aliases: ['vietinbank', 'vietin bank', 'icb', 'ctg', 'cong thuong']
    },
    {
      bin: '970405',
      code: 'VBA',
      shortName: 'Agribank',
      fullName: 'Ngân hàng Nông Nghiệp và Phát Triển Nông Thôn Việt Nam',
      group: 'popular',
      popular: true,
      aliases: ['agribank', 'vba', 'nong nghiep']
    },
    {
      bin: '970416',
      code: 'ACB',
      shortName: 'ACB',
      fullName: 'Ngân hàng TMCP Á Châu',
      group: 'popular',
      popular: true,
      aliases: ['acb', 'a chau']
    },
    {
      bin: '970432',
      code: 'VPB',
      shortName: 'VPBank',
      fullName: 'Ngân hàng TMCP Việt Nam Thịnh Vượng',
      group: 'popular',
      popular: true,
      aliases: ['vpbank', 'vp bank', 'vpb', 'thinh vuong']
    },
    {
      bin: '970423',
      code: 'TPB',
      shortName: 'TPBank',
      fullName: 'Ngân hàng TMCP Tiên Phong',
      group: 'popular',
      popular: true,
      aliases: ['tpbank', 'tp bank', 'tpb', 'tien phong']
    },
    {
      bin: '970403',
      code: 'STB',
      shortName: 'Sacombank',
      fullName: 'Ngân hàng TMCP Sài Gòn Thương Tín',
      group: 'popular',
      popular: true,
      aliases: ['sacombank', 'stb', 'sai gon thuong tin']
    },

    // Ngân hàng trong nước (27)
    {
      bin: '970437',
      code: 'HDB',
      shortName: 'HDBank',
      fullName: 'Ngân hàng TMCP Phát Triển Thành Phố Hồ Chí Minh',
      group: 'domestic',
      popular: false,
      aliases: ['hdbank', 'hd bank', 'hdb', 'phat trien tp hcm']
    },
    {
      bin: '970441',
      code: 'VIB',
      shortName: 'VIB',
      fullName: 'Ngân hàng TMCP Quốc Tế Việt Nam',
      group: 'domestic',
      popular: false,
      aliases: ['vib', 'quoc te viet nam']
    },
    {
      bin: '970443',
      code: 'SHB',
      shortName: 'SHB',
      fullName: 'Ngân hàng TMCP Sài Gòn - Hà Nội',
      group: 'domestic',
      popular: false,
      aliases: ['shb', 'sai gon ha noi']
    },
    {
      bin: '970448',
      code: 'OCB',
      shortName: 'OCB',
      fullName: 'Ngân hàng TMCP Phương Đông',
      group: 'domestic',
      popular: false,
      aliases: ['ocb', 'phuong dong']
    },
    {
      bin: '970426',
      code: 'MSB',
      shortName: 'MSB',
      fullName: 'Ngân hàng TMCP Hàng Hải Việt Nam',
      group: 'domestic',
      popular: false,
      aliases: ['msb', 'maritime', 'hang hai']
    },
    {
      bin: '970431',
      code: 'EIB',
      shortName: 'Eximbank',
      fullName: 'Ngân hàng TMCP Xuất Nhập Khẩu Việt Nam',
      group: 'domestic',
      popular: false,
      aliases: ['eximbank', 'exim', 'eib', 'xuat nhap khau']
    },
    {
      bin: '970440',
      code: 'SEAB',
      shortName: 'SeABank',
      fullName: 'Ngân hàng TMCP Đông Nam Á',
      group: 'domestic',
      popular: false,
      aliases: ['seabank', 'sea bank', 'seab', 'dong nam a']
    },
    {
      bin: '970449',
      code: 'LPB',
      shortName: 'LPBank',
      fullName: 'Ngân hàng TMCP Lộc Phát Việt Nam (LienVietPostBank)',
      group: 'domestic',
      popular: false,
      aliases: ['lpbank', 'lpb', 'lienvietpostbank', 'lien viet', 'loc phat']
    },
    {
      bin: '970428',
      code: 'NAB',
      shortName: 'Nam A Bank',
      fullName: 'Ngân hàng TMCP Nam Á',
      group: 'domestic',
      popular: false,
      aliases: ['nam a', 'namabank', 'nab']
    },
    {
      bin: '970419',
      code: 'NCB',
      shortName: 'NCB',
      fullName: 'Ngân hàng TMCP Quốc Dân',
      group: 'domestic',
      popular: false,
      aliases: ['ncb', 'quoc dan']
    },
    {
      bin: '970425',
      code: 'ABB',
      shortName: 'ABBank',
      fullName: 'Ngân hàng TMCP An Bình',
      group: 'domestic',
      popular: false,
      aliases: ['abbank', 'ab bank', 'abb', 'an binh']
    },
    {
      bin: '970454',
      code: 'VCCB',
      shortName: 'BVBank',
      fullName: 'Ngân hàng TMCP Bản Việt (VietCapital Bank)',
      group: 'domestic',
      popular: false,
      aliases: ['bvbank', 'bv bank', 'vccb', 'vietcapital', 'ban viet']
    },
    {
      bin: '970412',
      code: 'PVCB',
      shortName: 'PVcomBank',
      fullName: 'Ngân hàng TMCP Đại Chúng Việt Nam',
      group: 'domestic',
      popular: false,
      aliases: ['pvcombank', 'pvcom', 'pvcb', 'dai chung']
    },
    {
      bin: '970409',
      code: 'BAB',
      shortName: 'Bac A Bank',
      fullName: 'Ngân hàng TMCP Bắc Á',
      group: 'domestic',
      popular: false,
      aliases: ['bac a', 'bacabank', 'bab']
    },
    {
      bin: '970452',
      code: 'KLB',
      shortName: 'KienLongBank',
      fullName: 'Ngân hàng TMCP Kiên Long',
      group: 'domestic',
      popular: false,
      aliases: ['kienlongbank', 'kien long', 'klb']
    },
    {
      bin: '970438',
      code: 'BVB',
      shortName: 'BaoVietBank',
      fullName: 'Ngân hàng TMCP Bảo Việt',
      group: 'domestic',
      popular: false,
      aliases: ['baovietbank', 'bao viet', 'bvb']
    },
    {
      bin: '970427',
      code: 'VAB',
      shortName: 'VietABank',
      fullName: 'Ngân hàng TMCP Việt Á',
      group: 'domestic',
      popular: false,
      aliases: ['vietabank', 'viet a', 'vab']
    },
    {
      bin: '970400',
      code: 'SGICB',
      shortName: 'SaigonBank',
      fullName: 'Ngân hàng TMCP Sài Gòn Công Thương',
      group: 'domestic',
      popular: false,
      aliases: ['saigonbank', 'sgicb', 'sai gon cong thuong']
    },
    {
      bin: '970430',
      code: 'PGB',
      shortName: 'PGBank',
      fullName: 'Ngân hàng TMCP Thịnh Vượng và Phát Triển',
      group: 'domestic',
      popular: false,
      aliases: ['pgbank', 'pg bank', 'pgb']
    },
    {
      bin: '970433',
      code: 'VIETBANK',
      shortName: 'VietBank',
      fullName: 'Ngân hàng TMCP Việt Nam Thương Tín',
      group: 'domestic',
      popular: false,
      aliases: ['vietbank', 'vietnam thuong tin']
    },
    {
      bin: '970429',
      code: 'SCB',
      shortName: 'SCB',
      fullName: 'Ngân hàng TMCP Sài Gòn',
      group: 'domestic',
      popular: false,
      aliases: ['scb', 'ngan hang sai gon']
    },
    {
      bin: '970414',
      code: 'MBV',
      shortName: 'MBV',
      fullName: 'Ngân hàng TNHH MTV Việt Nam Hiện Đại (OceanBank)',
      group: 'domestic',
      popular: false,
      aliases: ['mbv', 'oceanbank', 'ocean bank', 'dai duong', 'viet nam hien dai']
    },
    {
      bin: '970408',
      code: 'GPB',
      shortName: 'GPBank',
      fullName: 'Ngân hàng Thương Mại TNHH MTV Dầu Khí Toàn Cầu',
      group: 'domestic',
      popular: false,
      aliases: ['gpbank', 'gp bank', 'gpb', 'dau khi toan cau']
    },
    {
      bin: '970444',
      code: 'CBB',
      shortName: 'VCBNeo',
      fullName: 'Ngân hàng Thương Mại TNHH MTV Ngoại Thương Công Nghệ Số (CBBank)',
      group: 'domestic',
      popular: false,
      aliases: ['vcbneo', 'vcb neo', 'cbbank', 'cbb', 'xay dung']
    },
    {
      bin: '970406',
      code: 'VIKKI',
      shortName: 'Vikki',
      fullName: 'Ngân hàng TNHH Một Thành Viên Số Vikki (Đông Á Bank)',
      group: 'domestic',
      popular: false,
      aliases: ['vikki', 'dong a bank', 'dongabank', 'dab']
    },
    {
      bin: '970446',
      code: 'COOPBANK',
      shortName: 'Co-opBank',
      fullName: 'Ngân hàng Hợp Tác Xã Việt Nam',
      group: 'domestic',
      popular: false,
      aliases: ['coopbank', 'co opbank', 'co op bank', 'hop tac xa']
    },
    {
      bin: '970421',
      code: 'VRB',
      shortName: 'VRB',
      fullName: 'Ngân hàng Liên Doanh Việt - Nga',
      group: 'domestic',
      popular: false,
      aliases: ['vrb', 'viet nga']
    },

    // Ngân hàng số (5)
    {
      bin: '963388',
      code: 'TIMO',
      shortName: 'Timo',
      fullName: 'Ngân hàng số Timo by BVBank',
      group: 'digital',
      popular: false,
      aliases: ['timo', 'timo by bvbank']
    },
    {
      bin: '546034',
      code: 'CAKE',
      shortName: 'Cake by VPBank',
      fullName: 'Ngân hàng số CAKE by VPBank',
      group: 'digital',
      popular: false,
      aliases: ['cake', 'cake by vpbank']
    },
    {
      bin: '546035',
      code: 'UBANK',
      shortName: 'Ubank by VPBank',
      fullName: 'Ngân hàng số Ubank by VPBank',
      group: 'digital',
      popular: false,
      aliases: ['ubank', 'ubank by vpbank']
    },
    {
      bin: '963326',
      code: 'TNEX',
      shortName: 'TNEX',
      fullName: 'Ngân hàng số TNEX by MSB',
      group: 'digital',
      popular: false,
      aliases: ['tnex', 'tnex by msb']
    },
    {
      bin: '668888',
      code: 'KBANK',
      shortName: 'KBank',
      fullName: 'Ngân hàng Đại Chúng TNHH Kasikornbank (KBank)',
      group: 'digital',
      popular: false,
      aliases: ['kbank', 'kasikornbank']
    },

    // Ngân hàng quốc tế tại Việt Nam (10)
    {
      bin: '970424',
      code: 'SHBVN',
      shortName: 'Shinhan Bank',
      fullName: 'Ngân hàng TNHH MTV Shinhan Việt Nam',
      group: 'international',
      popular: false,
      aliases: ['shinhan', 'shinhan bank', 'shbvn']
    },
    {
      bin: '970457',
      code: 'WVN',
      shortName: 'Woori Bank',
      fullName: 'Ngân hàng TNHH MTV Woori Việt Nam',
      group: 'international',
      popular: false,
      aliases: ['woori', 'woori bank', 'wvn']
    },
    {
      bin: '458761',
      code: 'HSBC',
      shortName: 'HSBC',
      fullName: 'Ngân hàng TNHH MTV HSBC (Việt Nam)',
      group: 'international',
      popular: false,
      aliases: ['hsbc']
    },
    {
      bin: '970458',
      code: 'UOB',
      shortName: 'UOB',
      fullName: 'Ngân hàng United Overseas Bank (Việt Nam)',
      group: 'international',
      popular: false,
      aliases: ['uob', 'united overseas']
    },
    {
      bin: '970410',
      code: 'SCVN',
      shortName: 'Standard Chartered',
      fullName: 'Ngân hàng TNHH MTV Standard Chartered Bank (Việt Nam)',
      group: 'international',
      popular: false,
      aliases: ['standard chartered', 'scvn']
    },
    {
      bin: '970439',
      code: 'PBVN',
      shortName: 'Public Bank',
      fullName: 'Ngân hàng TNHH MTV Public Bank Việt Nam',
      group: 'international',
      popular: false,
      aliases: ['public bank', 'pbvn']
    },
    {
      bin: '970434',
      code: 'IVB',
      shortName: 'Indovina Bank',
      fullName: 'Ngân hàng TNHH Indovina',
      group: 'international',
      popular: false,
      aliases: ['indovina', 'indovina bank', 'ivb']
    },
    {
      bin: '422589',
      code: 'CIMB',
      shortName: 'CIMB',
      fullName: 'Ngân hàng TNHH MTV CIMB Việt Nam',
      group: 'international',
      popular: false,
      aliases: ['cimb']
    },
    {
      bin: '970442',
      code: 'HLBVN',
      shortName: 'Hong Leong',
      fullName: 'Ngân hàng TNHH MTV Hong Leong Việt Nam',
      group: 'international',
      popular: false,
      aliases: ['hong leong', 'hongleong', 'hlbvn']
    },
    {
      bin: '533948',
      code: 'CITIBANK',
      shortName: 'Citibank',
      fullName: 'Ngân hàng Citibank N.A. Việt Nam',
      group: 'international',
      popular: false,
      aliases: ['citibank', 'citi']
    },

    // Ví điện tử hỗ trợ VietQR (4)
    {
      bin: '971025',
      code: 'MOMO',
      shortName: 'MoMo',
      fullName: 'Ví điện tử MoMo (Chuyển nhận qua VietQR)',
      group: 'ewallet',
      popular: false,
      aliases: ['momo', 'vi momo']
    },
    {
      bin: '971101',
      code: 'ZALOPAY',
      shortName: 'ZaloPay',
      fullName: 'Ví điện tử ZaloPay (Chuyển nhận qua VietQR)',
      group: 'ewallet',
      popular: false,
      aliases: ['zalopay', 'zalo pay']
    },
    {
      bin: '971005',
      code: 'VTLMONEY',
      shortName: 'Viettel Money',
      fullName: 'Hệ sinh thái tài chính số Viettel Money',
      group: 'ewallet',
      popular: false,
      aliases: ['viettel money', 'viettelpay', 'vtlmoney']
    },
    {
      bin: '971011',
      code: 'VNPTMONEY',
      shortName: 'VNPT Money',
      fullName: 'Ví điện tử VNPT Money',
      group: 'ewallet',
      popular: false,
      aliases: ['vnpt money', 'vnptmoney', 'vnpt pay']
    }
  ];
});

