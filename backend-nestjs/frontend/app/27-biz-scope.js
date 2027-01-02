/* ===== 拆分片段：27-biz-scope.js =====
   本段：商品管理：经营范围（门店经营模板）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 商品管理：经营范围（门店经营模板） ----------
    const bizScopes = ref([]);
    const bizScopeKeyword = ref('');
    const bizScopeModal = ref(false);
    const bizScopeEditing = ref(false);
    const bizScopeSaving = ref(false);
    const bizScopeOptionsLoaded = ref(false);
    const bizScopeOptions = reactive({ categories: [], brands: [], suppliers: [], stores: [] });
    const scopeEmptyRules = () => ({
      categories: [], brands: [], suppliers: [],
      excludeCategories: [], excludeBrands: [], excludeSuppliers: [], excludeProducts: [],
    });
    const bizScopeForm = reactive({ id: null, name: '', memo: '', status: 1, storeIds: [], rules: scopeEmptyRules() });
    const bizScopeSearch = reactive({
      categories: '', brands: '', suppliers: '',
      excludeCategories: '', excludeBrands: '', excludeSuppliers: '',
    });

    // 把 excludeCategories 这类键还原成基础键名，用于查选项
    function scopeBaseKey(key) {
      // excludeCategories → categories（首字母要一起小写，否则查不到选项、标签只剩 #2）
      const s = String(key || '');
      const rest = s.replace(/^exclude/, '');
      return rest ? rest.charAt(0).toLowerCase() + rest.slice(1) : s;
    }

    // 分页取经营范围模板
    async function loadBizScopes() {
      try {
        const q = new URLSearchParams();
        if (bizScopeKeyword.value) q.set('keyword', bizScopeKeyword.value);
        bizScopes.value = await request('/biz-scope/list?' + q) || [];
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 取经营范围模板的选项（类别、品牌、供应商等，只取一次）
    async function loadBizScopeOptions(force) {
      if (bizScopeOptionsLoaded.value && !force) return;
      try {
        const d = await request('/biz-scope/options') || {};
        bizScopeOptions.categories = d.categories || [];
        bizScopeOptions.brands = d.brands || [];
        bizScopeOptions.suppliers = d.suppliers || [];
        bizScopeOptions.stores = d.stores || [];
        bizScopeOptionsLoaded.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }

    const scopeIncludeDims = computed(() => [
      { key: 'categories', label: '允许的类别', picked: bizScopeForm.rules.categories },
      { key: 'brands', label: '允许的品牌', picked: bizScopeForm.rules.brands },
      { key: 'suppliers', label: '允许的供应商', picked: bizScopeForm.rules.suppliers },
    ]);
    const scopeExcludeDims = computed(() => [
      { key: 'excludeCategories', label: '禁卖的类别', picked: bizScopeForm.rules.excludeCategories },
      { key: 'excludeBrands', label: '禁卖的品牌', picked: bizScopeForm.rules.excludeBrands },
      { key: 'excludeSuppliers', label: '禁卖的供应商', picked: bizScopeForm.rules.excludeSuppliers },
    ]);

    // 按基础键名取对应维度的候选列表
    function scopeOptionList(key) {
      const base = scopeBaseKey(key);
      if (base === 'categories') return bizScopeOptions.categories;
      if (base === 'brands') return bizScopeOptions.brands;
      if (base === 'suppliers') return bizScopeOptions.suppliers;
      return [];
    }
    // 类别上千条时不一次性渲染，带关键字才全量过滤（最多 300 条）
    function scopeFiltered(key) {
      const list = scopeOptionList(key);
      const kw = String(bizScopeSearch[key] || '').trim().toLowerCase();
      if (!kw) return list.slice(0, 120);
      return list
        .filter((x) => String(x.path || x.name || '').toLowerCase().includes(kw))
        .slice(0, 300);
    }
    // 按 id 取经营范围项名称，过长截断
    function scopeNameOf(key, id) {
      const it = scopeOptionList(key).find((x) => x.id === id);
      const text = it ? String(it.path || it.name || '') : ('#' + id);
      return text.length > 20 ? '…' + text.slice(-18) : text;
    }
    // 勾选/取消某维度下的一项
    function toggleScopePick(dim, id) {
      const arr = bizScopeForm.rules[dim.key];
      const i = arr.indexOf(id);
      if (i >= 0) arr.splice(i, 1); else arr.push(id);
    }

    // 打开经营范围模板新增/编辑弹窗
    async function showBizScopeModal(row) {
      await loadBizScopeOptions(true);
      if (!row) {
        Object.assign(bizScopeForm, { id: null, name: '', memo: '', status: 1, storeIds: [], rules: scopeEmptyRules() });
        bizScopeEditing.value = false;
      } else {
        try {
          const d = await request('/biz-scope/detail/' + row.id);
          Object.assign(bizScopeForm, {
            id: d.id, name: d.name || '', memo: d.memo || '', status: d.status === 0 ? 0 : 1,
            storeIds: d.storeIds || [], rules: { ...scopeEmptyRules(), ...(d.rules || {}) },
          });
        } catch (e) { return showToast(e.message, 'error'); }
        bizScopeEditing.value = true;
      }
      Object.keys(bizScopeSearch).forEach((k) => { bizScopeSearch[k] = ''; });
      bizScopeModal.value = true;
    }

    // 提交经营范围模板：名称必填
    async function submitBizScope() {
      if (!String(bizScopeForm.name || '').trim()) return showToast('请填模板名称', 'error');
      bizScopeSaving.value = true;
      try {
        const r = await request('/biz-scope/save', {
          method: 'POST',
          body: JSON.stringify({
            id: bizScopeForm.id || undefined, name: bizScopeForm.name, memo: bizScopeForm.memo,
            status: bizScopeForm.status, storeIds: bizScopeForm.storeIds, rules: bizScopeForm.rules,
          }),
        });
        bizScopeModal.value = false;
        showToast('已保存，当前生效商品 ' + Number(r?.productCount || 0) + ' 个');
        loadBizScopes();
        bizScopeOptionsLoaded.value = false;
        loadBizScopeOptions(true);
        loadSideData();
      } catch (e) { showToast(e.message, 'error'); }
      bizScopeSaving.value = false;
    }

    // 按当前商品档案重算单个模板的生效商品
    async function rebuildBizScope(row) {
      try {
        const r = await request('/biz-scope/rebuild/' + row.id, { method: 'POST', body: '{}' });
        showToast('「' + row.name + '」重算完成，生效商品 ' + Number(r?.count || 0) + ' 个');
        loadBizScopes();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 全部模板重算一遍（批量导入商品后要跑）
    async function rebuildAllBizScopes() {
      if (!await uiConfirm('按当前商品档案和规则，把全部经营范围模板重算一遍？批量导入商品后要跑一次。')) return;
      try {
        const r = await request('/biz-scope/rebuild-all', { method: 'POST', body: '{}' });
        showToast('已重算 ' + Number(r?.scopes || 0) + ' 个模板，合计生效商品 ' + Number(r?.total || 0) + ' 条');
        loadBizScopes();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除经营范围模板（挂在上面的门店恢复为不限制）
    async function removeBizScope(row) {
      if (!await uiConfirm('删除经营范围模板「' + row.name + '」？挂在上面的门店会恢复成不限制范围。')) return;
      try {
        await request('/biz-scope/remove/' + row.id, { method: 'POST', body: '{}' });
        showToast('模板已删除'); loadBizScopes();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 商品档案「所属经营模板」标签
    const productScopes = ref([]);
    async function loadProductScopes(productId) {
      if (!productId) { productScopes.value = []; return; }
      try { productScopes.value = await request('/biz-scope/product/' + productId) || []; }
      catch (e) { productScopes.value = []; }
    }
    // 给当前编辑的商品单独指定经营范围（须先保存档案）
    async function setProductScope(scope, action) {
      if (!productForm.id) return showToast('先保存商品档案再设置', 'warning');
      try {
        await request('/biz-scope/product-set', {
          method: 'POST',
          body: JSON.stringify({ productId: productForm.id, scopeId: scope.id, action }),
        });
        await loadProductScopes(productForm.id);
        showToast(action === 'auto' ? '已恢复按规则' : (action === 'include' ? '已强制加入' : '已强制排除'));
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 打印排查入口：控制台执行 window.__posTicket 可复现当前模板的出票内容（含二维码）
    if (typeof window !== 'undefined') {
      window.__posTicket = {
        render: rtRenderTpl, build: buildPosTicketHtml, qr: posQrDataUrl,
        tpl: posTicketTpl, qrMode: rtQrMode, load: loadPosTicketTpls,
        ticketHtml: renderPosTicketHtml, sample: rtSample,
      };
    }

