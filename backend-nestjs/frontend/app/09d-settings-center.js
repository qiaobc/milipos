/* ===== 拆分片段：09d-settings-center.js =====
   本段：设置中心：左侧分类 + 页签 + 开关，一个入口装全部全局设置
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 2.28 设置中心：左侧分类 + 页签 + 开关，一个入口装全部全局设置 ----------
    const scCats = ref([]);
    const scCatKey = ref('');
    const scTabKey = ref('');
    const scQuery = ref('');
    const scLoading = ref(false);
    const scSaving = ref(false);
    /** 上次保存下来的值，用来判断哪些项被改了 */
    const scSnap = ref({});
    function scAllItems() {
      const out = [];
      scCats.value.forEach((c) => c.tabs.forEach((t) => t.sections.forEach((s) => s.items.forEach((i) => out.push({ cat: c, tab: t, item: i })))));
      return out;
    }
    // 把设置中心所有项拍平成 key → value，便于比对改动
    function scValueMap() {
      const m = {};
      scAllItems().forEach((x) => { m[x.item.key] = x.item.value; });
      return m;
    }
    const scCurCat = computed(() => scCats.value.find((c) => c.key === scCatKey.value) || null);
    const scTabs = computed(() => (scCurCat.value ? scCurCat.value.tabs : []));
    const scCurTab = computed(() => scTabs.value.find((t) => t.key === scTabKey.value) || scTabs.value[0] || null);
    const scLinks = computed(() => ((scCurCat.value && scCurCat.value.links) || []).filter((l) => can(l.perm)));
    const scDirtyCount = computed(() => {
      const now = scValueMap();
      let n = 0;
      Object.keys(now).forEach((k) => { if (String(now[k]) !== String(scSnap.value[k])) n++; });
      return n;
    });
    const scResults = computed(() => {
      const q = scQuery.value.trim().toLowerCase();
      if (!q) return [];
      const out = [];
      scAllItems().forEach((x) => {
        const hay = `${x.cat.name} ${x.tab.name} ${x.item.label} ${x.item.remark || ''} ${x.item.key}`.toLowerCase();
        if (hay.indexOf(q) >= 0) {
          out.push({ key: x.item.key, label: x.item.label, remark: x.item.remark || '', catName: x.cat.name, catKey: x.cat.key, tabName: x.tab.name, tabKey: x.tab.key });
        }
      });
      return out;
    });
    // 切设置中心的分类与页签
    function scPickCat(c) {
      scCatKey.value = c.key;
      scTabKey.value = c.tabs[0] ? c.tabs[0].key : '';
      scQuery.value = '';
    }
    // 从搜索结果跳到对应分类/页签
    function scJump(r) {
      scCatKey.value = r.catKey;
      scTabKey.value = r.tabKey;
      scQuery.value = '';
    }
    // 设置中心分页跳转的别名
    function scGo(p) { go(p); }
    // 把设置项恢复到上次保存的值
    function scReset() {
      const snap = scSnap.value;
      scAllItems().forEach((x) => { if (x.item.key in snap) x.item.value = snap[x.item.key]; });
      showToast('已恢复到上次保存的设置');
    }
    // 加载设置中心全部配置项与当前值
    async function loadConfigCenter() {
      scLoading.value = true;
      try {
        const d = await request('/config-center');
        scCats.value = d.categories || [];
        if (!scCats.value.some((c) => c.key === scCatKey.value)) {
          const c0 = scCats.value[0];
          if (c0) { scCatKey.value = c0.key; scTabKey.value = c0.tabs[0] ? c0.tabs[0].key : ''; }
        }
        scSnap.value = scValueMap();
      } catch (e) { showToast(e.message, 'error'); }
      finally { scLoading.value = false; }
    }
    // 保存设置中心：只提交与快照不同的项，减少无谓写入
    async function saveConfigCenter() {
      const items = {};
      scAllItems().forEach((x) => {
        if (String(x.item.value) !== String(scSnap.value[x.item.key])) items[x.item.key] = x.item.value;
      });
      const n = Object.keys(items).length;
      if (!n) { showToast('没有改动'); return; }
      scSaving.value = true;
      try {
        const d = await request('/config-center', { method: 'PUT', body: JSON.stringify({ items }) });
        scCats.value = d.categories || scCats.value;
        scSnap.value = scValueMap();
        showToast(`已保存 ${n} 项设置，立即生效`);
        loadRoundingRule();
        // 商户名改了要马上换到界面标题，不用刷新页面
        if ('merchant_name' in items) applyMerchantName(items.merchant_name);
      } catch (e) { showToast(e.message, 'error'); }
      finally { scSaving.value = false; }
    }

