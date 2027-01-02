/* ===== 拆分片段：08-price-change.js =====
   本段：零售管理：调价单（多改价标识、候选商品、按门店取价）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 零售管理：调价单（多改价标识） ----------
    // 与后端 PRICE_KINDS 对应：key -> product 列；一个单据可同时改多个价格
    const PC_KINDS = [
      { key: 'retail', name: '零售价', short: '零售', field: 'salePrice' },
      { key: 'member', name: '会员价', short: '会员', field: 'memberPrice' },
      { key: 'cost', name: '进价', short: '进价', field: 'costPrice' },
      { key: 'min', name: '最低售价', short: '最低', field: 'minSalePrice' },
    ];
    const pcKinds = ref(PC_KINDS);
    const pcRows = ref([]); const pcTotal = ref(0); const pcPage = ref(1); const pcSize = ref(20);
    const pcStatus = ref(''); const pcFlagFilter = ref(''); const pcKeyword = ref('');
    // 查询面板条件（1.52.3 补齐）：门店下拉、单号、商品、类别、经办人、单据日期区间
    const pcStoreId = ref(''); const pcBillNo = ref(''); const pcProductKeyword = ref('');
    const pcCategoryId = ref(''); const pcOperator = ref('');
    const pcFilterStores = ref([]); const pcCatOptions = ref([]);
    const pcStartDate = ref(''); const pcEndDate = ref('');
    /** 查询面板的门店/类别下拉数据（门店数量不多，直接一次拉全） */
    async function loadPcFilterOptions() {
      if (!pcFilterStores.value.length) {
        try {
          const d = await request('/stores?' + new URLSearchParams({ page: 1, size: 200 }));
          // 门店下拉列出全部门店（含总部店）：调价单可能就开在总部店上，过滤掉会筛不出自己店的单
          pcFilterStores.value = d.records || [];
        } catch (e) { pcFilterStores.value = []; }
      }
      if (!pcCatOptions.value.length) {
        try { pcCatOptions.value = await request('/product-categories/options'); } catch (e) { pcCatOptions.value = []; }
      }
    }
    // 切到调价单页时把门店/类别下拉喂上（页面片段不再挂 mounted 钩子，统一在这里懒加载）
    watch(page, (v) => { if (v === 'priceChange') loadPcFilterOptions(); });
    // 清空调价单查询条件（不动状态默认值）
    function resetPcFilters() {
      pcStatus.value = ''; pcFlagFilter.value = ''; pcKeyword.value = '';
      pcStoreId.value = ''; pcBillNo.value = ''; pcProductKeyword.value = '';
      pcCategoryId.value = ''; pcOperator.value = '';
      pcStartDate.value = ''; pcEndDate.value = '';
      loadPriceChanges(1);
    }
    // 分页取调价单列表：模板绑定传事件对象时不当页码用
    async function loadPriceChanges(page) {
      try {
        const p = Number(page);
        if (Number.isInteger(p) && p > 0) pcPage.value = p;
        const q = new URLSearchParams({ page: pcPage.value, size: pcSize.value });
        if (pcStatus.value !== '') q.set('status', pcStatus.value);
        if (pcFlagFilter.value) q.set('priceFlag', pcFlagFilter.value);
        if (pcKeyword.value) q.set('keyword', pcKeyword.value);
        if (pcStoreId.value) q.set('storeId', pcStoreId.value);
        if (pcBillNo.value) q.set('billNo', pcBillNo.value);
        if (pcProductKeyword.value) q.set('productKeyword', pcProductKeyword.value);
        if (pcCategoryId.value) q.set('categoryId', pcCategoryId.value);
        if (pcOperator.value) q.set('operator', pcOperator.value);
        if (pcStartDate.value) q.set('startDate', pcStartDate.value);
        if (pcEndDate.value) q.set('endDate', pcEndDate.value);
        const d = await request('/price-changes?' + q);
        pcRows.value = d.records; pcTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 调价类型 key → 类型定义
    function pcKindMeta(key) { return PC_KINDS.find((k) => k.key === key) || null; }
    // 调价类型 key → 中文名
    function pcKindName(key) { const k = pcKindMeta(key); return k ? k.name : key; }
    // 今天的 YYYY-MM-DD（调价单默认日期）
    function pcToday() {
      const d = new Date(); const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }
    const pcModal = ref(false); const pcMode = ref('edit'); const pcSearch = ref(''); const pcCandidates = ref([]);
    // 调价单按门店区分、且支持多选。门店数量不多（连锁一般几十家），所以做成「可输入检索的下拉多选」，
    // 不再用整行平铺 + 二级弹窗——那个在宽屏上占满一行，看着散。
    const pcStores = ref([]); const pcStoreOpen = ref(false); const pcStoreKw = ref('');
    const pcForm = reactive({ id: 0, storeId: 0, storeIds: [], stores: [], storeName: '', billNo: '', billDate: '', priceFlags: [], status: 0, statusName: '', operatorName: '', auditUserName: '', auditTime: '', remark: '', items: [] });
    const pcCols = computed(() => PC_KINDS.filter((k) => (pcForm.priceFlags || []).includes(k.key)));
    // 列数：商品 1 + 每个改价标识「原价/新价」两列 + 差额 1 + 备注 1 + 操作（编辑态才有）
    const pcSpan = computed(() => 1 + pcCols.value.length * 2 + 1 + 1 + (pcMode.value === 'view' ? 0 : 1));
    // 批量设置：统一设一个价、或按比例/金额上下调（参照常见零售后台的「批量调价」，一行搞定几十个商品）
    const pcBatchKind = ref(''); const pcBatchMode = ref('set'); const pcBatchValue = ref('');
    const pcBatchModes = [
      { key: 'set', name: '统一设为' },
      { key: 'rate', name: '按比例调整' },
      { key: 'amount', name: '按金额调整' },
    ];
    const pcStoreLocked = computed(() => !(userInfo.isHeadquarters || userInfo.isSuper || userInfo.userType === 3));
    // 可选门店：总部（含超管）能勾全部门店，总部店（type=1）同样要列出来——
    // 总部店自己也开单销售，调价单不给它开就永远改不了总部的价。
    // 只滤掉停用的门店；机构数据权限由后端 targetStores / assertWritable 兜底。
    const pcStoreMatches = computed(() => {
      const kw = String(pcStoreKw.value || '').trim().toLowerCase();
      const list = (pcStores.value || []).filter((s) => Number(s.status) !== 0);
      if (!kw) return list;
      return list.filter((s) => `${s.name} ${s.code}`.toLowerCase().includes(kw));
    });
    // 取调价单可选门店（已取过就复用，force 才重取）
    async function loadPcStores(force) {
      if (pcStores.value.length && !force) return pcStores.value;
      try {
        const d = await request('/stores?' + new URLSearchParams({ page: 1, size: 200 }));
        pcStores.value = d.records || [];
      } catch (e) { pcStores.value = []; }
      return pcStores.value;
    }
    /** 展开/收起门店下拉（门店账号锁本店、查看态都不给展开） */
    function togglePcStoreDrop() {
      if (pcMode.value === 'view' || pcStoreLocked.value) return;
      pcStoreOpen.value = !pcStoreOpen.value;
      if (pcStoreOpen.value) loadPcStores();
    }
    // 收起门店下拉
    function closePcStoreDrop() { pcStoreOpen.value = false; }
    /** 下拉里点一家门店：选中/取消，立即落到单据上（不用再点确定） */
    async function togglePcStore(s) {
      const id = Number(s && s.id);
      if (!(id > 0)) return;
      const ids = (pcForm.storeIds || []).map(Number);
      const next = ids.includes(id) ? ids.filter((n) => n !== id) : [...ids, id];
      if (!next.length) { showToast('至少要留一家门店', 'error'); return; }
      const all = await loadPcStores();
      const map = new Map(all.map((x) => [Number(x.id), x]));
      pcForm.storeIds = next;
      // 主门店（原价取样门店）永远是选中的第一家
      pcForm.stores = next.map((sid) => ({
        id: sid,
        code: map.get(sid)?.code || '',
        name: map.get(sid)?.name || `门店${sid}`,
      }));
      pcForm.storeId = next[0];
      pcForm.storeName = pcForm.stores.map((x) => x.name).join('、');
      await pcRefreshPrices();
    }
    /** 下拉里点「全选」：把当前检索出来的门店一次选上 */
    async function pcStorePickAll() {
      const ids = pcStoreMatches.value.map((s) => Number(s.id));
      if (!ids.length) return;
      const all = await loadPcStores();
      const map = new Map(all.map((x) => [Number(x.id), x]));
      const next = Array.from(new Set([...(pcForm.storeIds || []).map(Number), ...ids]));
      pcForm.storeIds = next;
      pcForm.stores = next.map((sid) => ({ id: sid, code: map.get(sid)?.code || '', name: map.get(sid)?.name || `门店${sid}` }));
      pcForm.storeId = next[0];
      pcForm.storeName = pcForm.stores.map((x) => x.name).join('、');
      await pcRefreshPrices();
    }
    /** 清空门店选择（至少留一家的规则在 togglePcStore 里，这里给「重选」用） */
    async function pcStoreClearAll() {
      if (!(pcForm.storeIds || []).length) return;
      showToast('已清空，请重新选门店（原价要按门店重取）');
      pcForm.storeIds = []; pcForm.stores = []; pcForm.storeId = 0; pcForm.storeName = '';
    }
    /** 换门店 / 换改价标识后，按主门店当前生效价重取原价（门店价优先） */
    async function pcRefreshPrices() {
      if (!pcForm.storeIds.length || !pcForm.items.length || !pcForm.priceFlags.length) return;
      try {
        const d = await request('/price-changes/price-preview', {
          method: 'POST',
          body: JSON.stringify({
            storeIds: pcForm.storeIds, flags: pcForm.priceFlags,
            productIds: pcForm.items.map((it) => it.productId),
          }),
        });
        const map = new Map((d.items || []).map((x) => [Number(x.productId), x]));
        for (const it of pcForm.items) {
          const src = map.get(Number(it.productId));
          if (!src) continue;
          for (const k of pcCols.value) {
            const pv = src.prices[k.key];
            if (!pv) continue;
            const cur = it.prices[k.key] || { old: 0, new: 0 };
            const edited = Number(cur.new) !== Number(cur.old);
            it.prices[k.key] = { old: Number(pv.old) || 0, new: edited ? Number(cur.new) : Number(pv.old) };
          }
          it.diffAmount = pcDiff(it);
        }
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 新建调价单的空单据：默认带当前门店
    function pcBlank() {
      const sid = Number(currentStoreId.value) || 0;
      const st = (currentStoreOptions.value || []).find((s) => Number(s.id) === sid);
      const stores = sid > 0 ? [{ id: sid, code: st ? (st.code || '') : '', name: st ? st.name : `门店${sid}` }] : [];
      return { id: 0, storeId: sid, storeIds: sid > 0 ? [sid] : [], stores, storeName: stores.map((s) => s.name).join('、'), billNo: '', billDate: pcToday(), priceFlags: [], status: 0, statusName: '', operatorName: '', auditUserName: '', auditTime: '', remark: '', items: [] };
    }
    // 打开调价单弹窗：编辑回填，新建给空单据
    async function showPriceChangeModal(row) {
      pcCandidates.value = []; pcSearch.value = ''; pcStoreOpen.value = false;
      pcBatchKind.value = ''; pcBatchMode.value = 'set'; pcBatchValue.value = '';
      if (row && row.id) {
        try {
          const d = await request('/price-changes/' + row.id);
          pcMode.value = Number(d.status) === 0 ? 'edit' : 'view';
          const stores = (d.stores && d.stores.length)
            ? d.stores.map((s) => ({ id: Number(s.id), code: s.code || '', name: s.name || `门店${s.id}` }))
            : [{ id: Number(d.storeId) || 0, code: d.storeCode || '', name: d.storeName || '' }];
          Object.assign(pcForm, {
            id: d.id, storeId: Number(d.storeId) || 0,
            storeIds: stores.map((s) => s.id).filter((n) => n > 0),
            stores,
            storeName: d.storeName || stores.map((s) => s.name).join('、'), billNo: d.billNo, billDate: d.billDate,
            priceFlags: (d.priceFlags || d.flags || []).slice(),
            status: d.status, statusName: d.statusName, remark: d.remark || '',
            operatorName: d.operatorName || '', auditUserName: d.auditUserName || '', auditTime: d.auditTime || '',
            items: (d.items || []).map((it) => {
              const prices = {};
              for (const k of PC_KINDS) {
                const pv = (it.prices || {})[k.key];
                prices[k.key] = { old: Number(pv ? pv.old : 0) || 0, new: Number(pv ? pv.new : 0) || 0 };
              }
              return { ...it, prices, diffAmount: it.diffAmount };
            }),
          });
        } catch (e) { showToast(e.message, 'error'); return; }
      } else {
        pcMode.value = 'edit';
        Object.assign(pcForm, pcBlank());
      }
      // 每次打开都把门店检索词与展开态复位，否则上次输的关键词会残留在只读框里
      pcStoreKw.value = ''; pcStoreOpen.value = false;
      pcModal.value = true;
    }
    // 关闭调价单弹窗
    function closePriceChangeModal() { pcModal.value = false; }
    // 按关键词搜可调价的商品
    async function searchPcProducts() {
      const kw = String(pcSearch.value || '').trim();
      if (!kw) { pcCandidates.value = []; return; }
      try {
        const d = await request('/products?' + new URLSearchParams({ keyword: kw, page: 1, size: 10 }));
        pcCandidates.value = d.records || [];
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 候选商品上直接列出已勾选标识的现价，方便确认改哪个价
    function pcKindBrief(p) {
      const cols = pcCols.value;
      if (!cols.length) return '请先选改价标识';
      return cols.map((k) => `${k.short} ¥${money(p ? p[k.field] : 0)}`).join(' · ');
    }
    // 把商品加进调价明细：必须先勾调价类型，重复的不再加
    function addPcItem(p) {
      if (!pcForm.priceFlags.length) { showToast('请先勾选调价类型', 'error'); return; }
      if (pcForm.items.some((x) => Number(x.productId) === Number(p.id))) {
        showToast('该商品已在调价明细里', 'error'); return;
      }
      const prices = {};
      for (const k of PC_KINDS) {
        const old = Number(p[k.field] == null ? 0 : p[k.field]) || 0;
        prices[k.key] = { old: Number(old.toFixed(2)), new: Number(old.toFixed(2)) };
      }
      const item = {
        productId: p.id, productName: p.name, barcode: p.barcode || '', spec: p.spec || '',
        unitName: p.unitName || p.packingUnit || '', prices, diffAmount: '0.00', remark: '',
      };
      pcForm.items.push(item);
      pcSearch.value = ''; pcCandidates.value = [];
      schedulePcRefresh();
    }
    // 选择器带回的是「当前登录门店」的价，目标门店不同就异步按目标门店重取原价（合并成一次请求）
    let pcRefreshTimer = 0;
    function schedulePcRefresh() {
      if (pcRefreshTimer) clearTimeout(pcRefreshTimer);
      pcRefreshTimer = setTimeout(() => { pcRefreshTimer = 0; pcRefreshPrices(); }, 200);
    }
    // 删掉调价明细里的一行
    function removePcItem(i) { pcForm.items.splice(i, 1); }
    /** 调价单选商品：统一商品选择器，多选后逐个加入，重复的自动跳过 */
    function openPcProdPicker() {
      if (!pcForm.priceFlags.length) { showToast('请先勾选调价类型', 'error'); return Promise.resolve(); }
      return openProdPicker('price', pcSearch.value, {
        title: '加入调价单',
        onPick: (list) => { (list || []).forEach((p) => addPcItem(p)); },
      });
    }
    // 算该行各价格标识的差额合计
    function pcDiff(it) {
      let d = 0;
      for (const k of pcCols.value) {
        const pv = it.prices[k.key];
        if (!pv) continue;
        d += (Number(pv.new == null || pv.new === '' ? pv.old : pv.new) || 0) - (Number(pv.old) || 0);
      }
      return d.toFixed(2);
    }
    // 整单调价差额合计
    function pcTotalDiff() {
      return pcForm.items.reduce((s, it) => s + Number(it.diffAmount || 0), 0).toFixed(2);
    }
    // 调价行里涨/跌的样式区分
    function pcLineClass(it, key) {
      const pv = it.prices[key];
      if (!pv) return '';
      const n = Number(pv.new) || 0; const o = Number(pv.old) || 0;
      return n > o ? 'pc-up' : (n < o ? 'pc-down' : '');
    }
    // 切换标识后重算差额（原价在加商品时就已按门店价快照，切换后向后台重取一次更准）
    function pcOnFlagsChange() {
      if (!pcForm.priceFlags.length) { pcCandidates.value = []; return; }
      for (const it of pcForm.items) it.diffAmount = pcDiff(it);
      if (pcForm.items.length) pcRefreshPrices();
    }
    /**
     * 批量设置：把「某个改价标识」一次性算到全部明细行上。
     * 三种口径（agriculture 后台常见的批量调价写法，竞品也这么给）：
     *   set    —— 统一设为 X；rate —— 在原价基础上 ±X%；amount —— 在原价基础上 ±X 元。
     * 一律以「原价」为基数算，重复点不会叠加出错。
     */
    function applyPcBatch() {
      const key = pcBatchKind.value || (pcCols.value[0] && pcCols.value[0].key) || '';
      if (!key) { showToast('请先勾选调价类型', 'error'); return; }
      if (!pcForm.items.length) { showToast('还没有调价商品，先选商品再批量设置', 'error'); return; }
      const meta = pcKindMeta(key);
      const raw = String(pcBatchValue.value == null ? '' : pcBatchValue.value).trim();
      if (raw === '') { showToast('请输入批量设置的数值', 'error'); return; }
      const v = Number(raw);
      if (!Number.isFinite(v)) { showToast('批量设置的数值不正确', 'error'); return; }
      if (pcBatchMode.value === 'set' && v < 0) { showToast('价格不能是负数', 'error'); return; }
      let n = 0;
      for (const it of pcForm.items) {
        const pv = it.prices[key] || { old: 0, new: 0 };
        const old = Number(pv.old) || 0;
        let next = old;
        if (pcBatchMode.value === 'set') next = v;
        else if (pcBatchMode.value === 'rate') next = old * (1 + v / 100);
        else next = old + v;
        if (!(next >= 0)) next = 0;
        it.prices[key] = { old, new: Number(next.toFixed(2)) };
        it.diffAmount = pcDiff(it);
        n++;
      }
      showToast(`已按「${meta ? meta.name : key}」批量设置 ${n} 行`);
    }
    // 保存调价单：类型、适用门店、明细三项都不能空；andAudit=true 时保存后立刻审核生效
    async function submitPriceChange(andAudit) {
      if (!pcForm.priceFlags.length) { showToast('请先勾选调价类型', 'error'); return; }
      if (!pcForm.storeIds.length) { showToast('请先选择调价单适用的门店', 'error'); return; }
      if (!pcForm.items.length) { showToast('请先添加调价商品', 'error'); return; }
      for (const it of pcForm.items) {
        for (const k of pcCols.value) {
          const pv = it.prices[k.key] || {};
          const nv = Number(pv.new);
          if (!(nv >= 0)) { showToast(`「${it.productName}」的${k.name}新价格不正确`, 'error'); return; }
        }
      }
      const body = {
        storeIds: pcForm.storeIds, storeId: pcForm.storeIds[0],
        billDate: pcForm.billDate, priceFlags: pcForm.priceFlags, remark: pcForm.remark,
        items: pcForm.items.map((it) => {
          const prices = {};
          for (const k of pcForm.priceFlags) {
            const pv = it.prices[k] || {};
            prices[k] = Number(pv.new) || 0;
          }
          return { productId: it.productId, prices, remark: it.remark };
        }),
      };
      if (andAudit && !await uiConfirm('保存后立即审核，新价格马上生效，确认继续？',
        { title: '保存并审核', confirmText: '保存并审核', cancelText: '再改改' })) return;
      try {
        let id = Number(pcForm.id) || 0;
        if (id) {
          await request('/price-changes/' + id, { method: 'PUT', body: JSON.stringify(body) });
        } else {
          const d = await request('/price-changes', { method: 'POST', body: JSON.stringify(body) });
          id = Number(d.id) || 0;
        }
        if (andAudit && id) {
          await request('/price-changes/' + id + '/audit', { method: 'POST', body: '{}' });
          showToast('已保存并审核，新价格已生效');
        } else {
          showToast('调价单已保存，待审核；确认无误就点「审核生效」');
        }
        // 不关弹窗：保存完就停在这张单上，页内直接审核，不用回列表再点一次
        await reloadPcForm(id);
        loadPriceChanges();
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 保存/审核后把弹窗内的单据重新读一遍（状态、单号、审核人都刷新成库里真实的） */
    async function reloadPcForm(id) {
      const cid = Number(id) || Number(pcForm.id) || 0;
      if (!cid) return;
      try {
        const d = await request('/price-changes/' + cid);
        pcMode.value = Number(d.status) === 0 ? 'edit' : 'view';
        const stores = (d.stores && d.stores.length)
          ? d.stores.map((s) => ({ id: Number(s.id), code: s.code || '', name: s.name || `门店${s.id}` }))
          : [{ id: Number(d.storeId) || 0, code: d.storeCode || '', name: d.storeName || '' }];
        Object.assign(pcForm, {
          id: d.id, storeId: Number(d.storeId) || 0,
          storeIds: stores.map((s) => s.id).filter((n) => n > 0),
          stores,
          storeName: d.storeName || stores.map((s) => s.name).join('、'), billNo: d.billNo, billDate: d.billDate,
          priceFlags: (d.priceFlags || d.flags || []).slice(),
          status: d.status, statusName: d.statusName, remark: d.remark || '',
          operatorName: d.operatorName || '', auditUserName: d.auditUserName || '', auditTime: d.auditTime || '',
          items: (d.items || []).map((it) => {
            const prices = {};
            for (const k of PC_KINDS) {
              const pv = (it.prices || {})[k.key];
              prices[k.key] = { old: Number(pv ? pv.old : 0) || 0, new: Number(pv ? pv.new : 0) || 0 };
            }
            return { ...it, prices, diffAmount: it.diffAmount };
          }),
        });
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 弹窗内审核（保存和审核同一个页面）：审完原地刷新成只读，不跳回列表 */
    async function auditPcInModal() {
      const id = Number(pcForm.id) || 0;
      if (!id) { showToast('这张单还没保存，先点「保存」', 'error'); return; }
      if (!await uiConfirm('审核后立即按新价格生效，确认审核调价单「' + (pcForm.billNo || '') + '」？',
        { title: '审核调价单', confirmText: '审核并生效', cancelText: '取消' })) return;
      try {
        await request('/price-changes/' + id + '/audit', { method: 'POST', body: '{}' });
        showToast('已审核，新价格已生效');
        await reloadPcForm(id);
        loadPriceChanges();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 弹窗内作废（只对已保存的待审核单开放）
    async function voidPcInModal() {
      const id = Number(pcForm.id) || 0;
      if (!id) return;
      if (!await uiConfirm('确认作废调价单「' + pcForm.billNo + '」？单据保留，价格不会生效。',
        { title: '作废调价单', confirmText: '作废', cancelText: '取消' })) return;
      try {
        await request('/price-changes/' + id + '/void', { method: 'POST', body: '{}' });
        showToast('已作废');
        await reloadPcForm(id);
        loadPriceChanges();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 审核调价单，审核后立即按新价格生效
    /* 坑：这三处原来用浏览器原生 confirm()。在嵌入式 / 自助 / 收银一体机这类浏览器里，
       原生弹窗经常被宿主吞掉（点「审核」看着像没反应），自动化环境也会直接判否。
       统一换成站内 uiConfirm，样式和我们自己的确认框一致，键盘也能答。 */
    async function auditPriceChange(row) {
      if (!row || !row.id) return;
      if (!await uiConfirm('审核后立即按新价格生效，确认审核调价单「' + (row.billNo || '') + '」？',
        { title: '审核调价单', confirmText: '审核并生效', cancelText: '取消' })) return;
      try {
        await request('/price-changes/' + row.id + '/audit', { method: 'POST', body: '{}' });
        showToast('已审核，新价格已生效'); pcModal.value = false; loadPriceChanges();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 作废调价单（已审核的靠作废回退，不能直接删）
    async function voidPriceChange(row) {
      if (!await uiConfirm('确认作废调价单「' + row.billNo + '」？作废后价格回到审核前，单据保留。',
        { title: '作废调价单', confirmText: '作废', cancelText: '取消' })) return;
      try {
        await request('/price-changes/' + row.id + '/void', { method: 'POST', body: '{}' });
        showToast('已作废'); loadPriceChanges();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除调价单（仅未审核的可删）
    async function removePriceChange(row) {
      if (!await uiConfirm('确认删除调价单「' + row.billNo + '」？只有未审核的单据能删。',
        { title: '删除调价单', confirmText: '删除', cancelText: '取消' })) return;
      try {
        await request('/price-changes/' + row.id, { method: 'DELETE' });
        showToast('已删除'); loadPriceChanges();
      } catch (e) { showToast(e.message, 'error'); }
    }

    /**
     * 调起本机「米粒传秤价签打印」工具：mililabel://doc/<调价单号>?mode=scale|label&server=<后台地址>
     * 工具启动后按单号回后台取商品，自动灌进传秤列表 / 价签打印列表。
     * 没装机时浏览器只会静默失败，所以同时给一句提示，引导去个人中心下载。
     */
    // 把调价单/商品传给价签工具（mililabel 协议唤起），带当前登录态省得再登一次
    function openLabelTool(row, mode) {
      const no = String(row && row.billNo || '').trim();
      if (!no) { showToast('这张单还没有单号，没法传给工具', 'error'); return; }
      // 把当前登录态一起带过去，工具不用再让人输一遍后台账号
      const tk = token.value || '';
      const sid = localStorage.getItem('retail_store_id') || '';
      const uri = 'mililabel://doc/' + encodeURIComponent(no)
        + '?mode=' + (mode === 'label' ? 'label' : 'scale')
        + '&server=' + encodeURIComponent(location.origin)
        + (tk ? '&token=' + encodeURIComponent(tk) : '')
        + (sid ? '&store=' + encodeURIComponent(sid) : '');
      try {
        const a = document.createElement('a');
        a.href = uri; a.style.display = 'none';
        document.body.appendChild(a); a.click(); a.remove();
      } catch (e) { /* 唤起失败不影响后台 */ }
      showToast((mode === 'label' ? '正在调起价签打印工具' : '正在调起传秤工具') + '（没装请到个人中心下载）');
    }

