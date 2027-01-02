/* ===== 拆分片段：07f-product-cols.js =====
   本段：商品档案列表「列设置」——显示哪几列、列标题叫什么、每列多宽、列的先后顺序（个人口径 + 公共口径）
   表：sys_col_setting（公共列设置，管理员定一套全店共用；服务端见 modules/system/col-setting.service.ts）
   说明：本文件与同目录其它片段共享 setup() 同一个闭包，不是 ES 模块，末尾不能加 import/export，
        拼接顺序按文件名前缀，由 tools/build-app.js 汇总成 public/vendor/app.js，不要改生成物。
   口径（1.48.0 第二轮，加公共列设置）：
     · 操作列固定钉在最后，不参与设置；自定义字段列归「自定义字段」模块管，也不并进来（字段停用就自动消失）。
     · 两个口径：个人 = 只存本机浏览器 localStorage；公共 = 存库，全店所有人共用。
     · 生效优先级：个人设置 > 公共设置 > 出厂默认。个人设置存在时它就是"我自己的看法"，
       公共改了不会盖掉我；想让公共设置对自己也生效，用弹窗里的「清除个人设置」。
     · 公共列设置要「用户与权限」这一档才改得了（后端 POST 用 system:user 拦，前端按钮同样判权限）。
     · 弹窗里改的是草稿 pcDraft，点「保存」才写回对应口径，点「退出」直接丢弃。 */

    // 列定义：key 对应列表行里的字段名，title/w 是出厂默认值
    // 默认列宽合计 1240px，1440 屏一屏能看十列左右；嫌挤就到「列设置」关掉不常看的列，别按内容硬压
    const PC_DEFS = [
      { key: 'sku', title: '商品编码', w: 100 },
      { key: 'barcode', title: '国际条码', w: 110 },
      { key: 'name', title: '商品名称', w: 150 },
      { key: 'stock', title: '库存', w: 110 },
      { key: 'createdAt', title: '建档日期', w: 90 },
      { key: 'status', title: '商品状态', w: 80 },
      { key: 'purchaseFactor', title: '采购因子', w: 70 },
      { key: 'deliveryFactor', title: '配送因子', w: 70 },
      { key: 'wholesaleFactor', title: '批发因子', w: 70 },
      { key: 'categoryCode', title: '类别编码', w: 80 },
      { key: 'categoryName', title: '商品类别', w: 100 },
      { key: 'brandCode', title: '品牌编码', w: 80 },
      { key: 'supplierName', title: '供应商', w: 130 },
    ];
    // 浏览器里的存档键：换键名等于让老存档自然作废，改结构时抬版本号
    const PC_LS_KEY = 'product_cols_v1';
    const pcOpen = ref(false);
    // 出厂配置（深拷贝，避免弹窗里改草稿把出厂值带脏）
    function pcDefaultList() {
      return PC_DEFS.map((d) => ({ key: d.key, show: true, title: d.title, w: d.w }));
    }
    // 把任意来源的配置洗成合法结构：未知列丢掉、重复去重、缺的新列补到末尾、标题空了回填默认、列宽夹在 50~600
    // 库里的公共配置也走这里洗，历史版本删过列时不会把脏 key 塞进表格
    function pcNormalize(list) {
      const out = [];
      const seen = {};
      const arr = Array.isArray(list) ? list : [];
      arr.forEach((it) => {
        const def = PC_DEFS.find((d) => d.key === (it && it.key));
        if (!def || seen[def.key]) return;
        seen[def.key] = 1;
        const w = Math.min(Math.max(Number(it.w) || def.w, 50), 600);
        out.push({ key: def.key, show: it.show !== false, title: String(it.title || def.title).trim() || def.title, w });
      });
      // 版本升级后新增的列：老存档里没有，补在末尾并默认显示，免得用户以为「新功能没做」
      PC_DEFS.forEach((d) => {
        if (!seen[d.key]) out.push({ key: d.key, show: true, title: d.title, w: d.w });
      });
      return out;
    }
    // 个人设定：有就存数组，没有就是 null（null 表示"我没意见，跟随公共/默认"）
    const pcPersonal = ref((function initProductCols() {
      try {
        const s = JSON.parse(localStorage.getItem(PC_LS_KEY) || 'null');
        if (Array.isArray(s) && s.length) return pcNormalize(s);
      } catch (e) { /* 存档解析失败：当作没有个人设置 */ }
      return null;
    })());
    // 公共设定：服务端读回来的那一份（可能没有），meta 用来在弹窗里显示"谁什么时候改的"
    const pcPublic = ref(null);
    const pcPublicMeta = ref({ updatedByName: '', updatedAt: null });
    // 公共设置改了要有「用户与权限」权限，前端按同一口径把按钮挡掉，别让人点了才报 403
    const pcCanPublic = computed(() => can('system:user'));
    // 弹窗里保存到哪个口径：默认个人（个人口径更常用，也不影响别人）
    const pcScope = ref('personal');
    // 弹窗里的草稿
    const pcDraft = ref([]);
    // 当前生效的配置：个人 > 公共 > 出厂
    const pcEffective = computed(() => pcPersonal.value || pcPublic.value || pcDefaultList());
    // 列表实际渲染的列：按生效配置的顺序、只留勾了显示的
    const pcolCols = computed(() => pcEffective.value.filter((c) => c.show));

    // 读公共列设置：进商品档案页时拉一次；失败就当没有公共设置，页面照常按个人/默认渲染
    async function loadColSetting() {
      try {
        const res = await request('/system/col-setting?page=products');
        if (res && Array.isArray(res.config) && res.config.length) {
          pcPublic.value = pcNormalize(res.config);
          pcPublicMeta.value = { updatedByName: res.updatedByName || '', updatedAt: res.updatedAt || null };
        } else {
          pcPublic.value = null;
          pcPublicMeta.value = { updatedByName: '', updatedAt: null };
        }
      } catch (e) { /* 接口不通（老库还没建表/网络问题）：保持"无公共设置" */ }
    }
    // 弹窗里那行说明：告诉用户现在到底在按哪一套走，别让人猜
    const pcSourceText = computed(() => {
      if (pcPersonal.value) return '当前按「个人设置」显示' + (pcPublic.value ? '（公共设置已存在，但你本机有个人设置，优先用个人的）' : '');
      if (pcPublic.value) {
        const who = pcPublicMeta.value.updatedByName;
        const when = pcPublicMeta.value.updatedAt ? String(pcPublicMeta.value.updatedAt).slice(0, 16).replace('T', ' ') : '';
        return '当前按「公共设置」显示' + (who ? `（${who}${when ? ' ' + when : ''} 最后修改）` : '');
      }
      return '当前按「出厂默认」显示（还没人设过个人或公共列）';
    });

    // 打开列设置：把当前生效配置复制一份当草稿；保存口径默认跟随"你现在看到的是哪一套"
    // 为什么不是固定个人：管理员看到的是公共这套、改完点保存却只改了自己，最容易被骂"改了没用"；
    // 反过来本机有个人设置时默认还是个人（那才是你眼前这套），没有个人设置又没有公共才落回个人。
    function openProductCols() {
      pcDraft.value = pcEffective.value.map((c) => ({ key: c.key, show: c.show, title: c.title, w: c.w }));
      pcScope.value = (!pcPersonal.value && pcPublic.value && pcCanPublic.value) ? 'public' : 'personal';
      pcOpen.value = true;
    }
    // 某列的出厂标题（弹窗第二列「项目」显示，防止用户改了标题后认不出这是哪一列）
    function pcDefTitle(key) {
      const d = PC_DEFS.find((x) => x.key === key);
      return d ? d.title : key;
    }
    // 单元格的样式类：库存列要按门店铺开多行（stock-cell），编码类要等宽字体（mono）
    function pcCellClass(key) {
      if (key === 'stock') return 'stock-cell';
      if (key === 'sku' || key === 'categoryCode' || key === 'brandCode') return 'mono';
      return '';
    }
    // 草稿里某行上移/下移/置顶/置底：step=-2 置顶、-1 上移、1 下移、2 置底
    function pcMoveDraft(i, step) {
      const list = pcDraft.value.slice();
      if (i < 0 || i >= list.length) return;
      const [row] = list.splice(i, 1);
      let to = i + step;
      if (step === -2) to = 0;
      if (step === 2) to = list.length;
      to = Math.min(Math.max(to, 0), list.length);
      list.splice(to, 0, row);
      pcDraft.value = list;
    }
    // 草稿恢复出厂（只改弹窗里的草稿，仍要点保存才生效）
    function resetProductCols() {
      pcDraft.value = pcDefaultList();
    }
    // 清除个人设置：回到"跟随公共/出厂"。清完立即生效，不用再点保存（本地存档已经删掉了）
    function pcClearPersonal() {
      try { localStorage.removeItem(PC_LS_KEY); } catch (e) { /* 无痕模式删不掉也无所谓，内存里已经不认它了 */ }
      pcPersonal.value = null;
      pcDraft.value = pcEffective.value.map((c) => ({ key: c.key, show: c.show, title: c.title, w: c.w }));
      // 清完生效口径就变成公共了，弹窗里的保存目标要跟着走，否则接着点保存又会写出一份个人设置
      if (pcPublic.value && pcCanPublic.value) pcScope.value = 'public';
      showToast(pcPublic.value ? '已清除个人设置，改为跟随公共列设置' : '已清除个人设置，回到出厂默认', 'success');
    }
    // 保存：按弹窗里选的口径写。两条路都要至少留一列显示，否则表格会变成只有操作列的空壳
    async function saveProductCols() {
      const list = pcNormalize(pcDraft.value);
      if (!list.some((c) => c.show)) { showToast('至少要留一列显示，不然列表只剩操作列', 'error'); return; }
      if (pcScope.value === 'public') {
        if (!pcCanPublic.value) { showToast('公共列设置要「用户与权限」权限才能改，请联系管理员', 'error'); return; }
        try {
          const res = await request('/system/col-setting', {
            method: 'POST',
            body: JSON.stringify({ page: 'products', config: list }),
          });
          // 以服务端洗过的结果为准（列宽会被夹到 50~600）
          pcPublic.value = pcNormalize(res && res.config ? res.config : list);
          pcPublicMeta.value = { updatedByName: (res && res.updatedByName) || userInfo.realName || '', updatedAt: (res && res.updatedAt) || null };
          pcOpen.value = false;
          showToast(pcPersonal.value ? '公共列设置已保存（你本机有个人设置，仍按个人显示）' : '公共列设置已保存，全店按这套显示', 'success');
        } catch (e) {
          // request() 只抛错不弹提示，这里把后端给的原因（无权限/校验不过）直接显示出来，弹窗留着重试
          showToast((e && e.message) || '保存公共列设置失败', 'error');
        }
        return;
      }
      pcPersonal.value = list;
      try { localStorage.setItem(PC_LS_KEY, JSON.stringify(list)); } catch (e) { /* 无痕模式存不上：本次生效，刷新回默认 */ }
      pcOpen.value = false;
      showToast('个人列设置已保存（只影响本机）', 'success');
    }
