/* ===== 拆分片段：25-doc-workspace.js =====
   本段：单据工作区多标签（打开/激活/关闭单据页签）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ==================== 单据工作区：多标签 ====================
    const docTabs = ref([]);            // [{ id, type, title, snap }]
    const docActiveId = ref(null);
    const docTabMenuOpen = ref(false);
    let docTabSeq = 0;
    let docTabBusy = false;             // 切换或批量关闭时不把「工作区全关」当成用户关单据
    const docJson = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));

    /** 每类单据：快照 / 回填 / 标签名 / 对应的工作区开关 */
    const DOC_TAB_META = {
      receipt: {
        name: '入库单',
        modal: () => receiptModal,
        title: () => receiptForm.receiptNo || '新增验收入库单',
        snap: () => ({ f: docJson(receiptForm), fee: docJson(receiptFeeItems.value || []), ed: !!receiptEditing.value, kw: receiptProductKeyword.value || '' }),
        apply: (s) => {
          Object.assign(receiptForm, docJson(s.f));
          receiptFeeItems.value = docJson(s.fee || []);
          receiptEditing.value = !!s.ed;
          receiptProductKeyword.value = s.kw || '';
        },
      },
      ret: {
        name: '退货单',
        modal: () => retModal,
        title: () => retForm.returnNo || '新增采购退货单',
        snap: () => ({ f: docJson(retForm), ed: !!retEditing.value, kw: retProductKeyword.value || '' }),
        apply: (s) => {
          Object.assign(retForm, docJson(s.f));
          retEditing.value = !!s.ed;
          retProductKeyword.value = s.kw || '';
        },
      },
      purchase: {
        name: '采购订单',
        modal: () => purchaseDraftModal,
        title: () => (purchaseDraft.id ? '采购订单 #' + purchaseDraft.id : '新建采购订单'),
        snap: () => ({ f: docJson(purchaseDraft) }),
        apply: (s) => { Object.assign(purchaseDraft, docJson(s.f)); },
      },
      wlOrder: {
        name: '批发单',
        modal: () => wlOrderModal,
        title: () => '新增批发单',
        snap: () => ({ f: docJson(wlOrderDraft), kw: wlPickKeyword.value || '', list: docJson(wlPickList.value || []) }),
        apply: (s) => {
          Object.assign(wlOrderDraft, docJson(s.f));
          wlPickKeyword.value = s.kw || '';
          wlPickList.value = docJson(s.list || []);
        },
      },
      wlReturn: {
        name: '批发退货',
        modal: () => wlReturnModal,
        title: () => (wlReturnDraft.orderNo ? '批发退货 ' + wlReturnDraft.orderNo : '新增批发退货'),
        snap: () => ({ f: docJson(wlReturnDraft), list: docJson(wlReturnableOrders.value || []) }),
        apply: (s) => {
          Object.assign(wlReturnDraft, docJson(s.f));
          wlReturnableOrders.value = docJson(s.list || []);
        },
      },
      check: {
        name: '盘点单',
        modal: () => checkModal,
        title: () => checkForm.checkNo || '库存盘点单',
        snap: () => ({ f: docJson(checkForm), scan: checkScanBarcode.value || '', kw: checkItemKeyword.value || '' }),
        apply: (s) => {
          Object.assign(checkForm, docJson(s.f));
          checkScanBarcode.value = s.scan || '';
          checkItemKeyword.value = s.kw || '';
        },
      },
      receiptView: {
        name: '入库单查看',
        modal: () => receiptViewModal,
        title: () => ((receiptView.value && receiptView.value.receiptNo) || '入库单'),
        snap: () => ({ d: docJson(receiptView.value) }),
        apply: (s) => { receiptView.value = docJson(s.d); },
      },
      retPick: {
        name: '选择原单',
        modal: () => retPickModal,
        title: () => '选择要退货的入库单',
        snap: () => ({ kw: retPickKeyword.value || '', rows: docJson(retPickRows.value || []) }),
        apply: (s) => {
          retPickKeyword.value = s.kw || '';
          retPickRows.value = docJson(s.rows || []);
        },
      },
    };

    // 把单据页签对应的弹窗全部关掉
    function docHideAll() {
      Object.keys(DOC_TAB_META).forEach((k) => {
        const r = DOC_TAB_META[k].modal();
        if (r && r.value) r.value = false;
      });
    }
    // 取当前激活的单据页签
    function docActiveTab() {
      return docTabs.value.find((t) => t.id === docActiveId.value) || null;
    }
    /** 把当前工作区里的数据存回它自己的标签 */
    function docCapture() {
      const tab = docActiveTab();
      if (!tab) return;
      const meta = DOC_TAB_META[tab.type];
      if (!meta) return;
      try {
        tab.snap = meta.snap();
        const t = meta.title();
        if (t) tab.title = t;
      } catch (e) { /* 单张单据快照失败不影响其它标签 */ }
    }
    /** 打开一张单据（此刻 refs 里已经是这张单的数据）—— 单据在工作区里单开，不再占用标签栏 */
    function openDocTab(type) {
      const meta = DOC_TAB_META[type];
      if (!meta) return;
      docHideAll();
      meta.modal().value = true;
    }
    /** 显示某个标签：关掉别的工作区，把它的数据放回 refs，再打开对应工作区 */
    function docSwitchTo(id) {
      const tab = docTabs.value.find((t) => t.id === id);
      if (!tab) return;
      const meta = DOC_TAB_META[tab.type];
      docTabBusy = true;
      docActiveId.value = id;
      docHideAll();
      meta.apply(tab.snap);
      meta.modal().value = true;
      docTabMenuOpen.value = false;
      nextTick(() => { docTabBusy = false; });
    }
    // 切到某个单据页签（点当前页签且有弹窗时只收起菜单）
    function activateDocTab(id) {
      const same = id === docActiveId.value;
      const anyOpen = Object.keys(DOC_TAB_META).some((k) => DOC_TAB_META[k].modal().value);
      if (same && anyOpen) { docTabMenuOpen.value = false; return; }
      if (!same) docCapture();
      docSwitchTo(id);
    }
    // 关闭某个单据页签：先过内容守卫（录了一半就点 × 会问一句），确认后才真正关
    function closeDocTab(id) {
      const tab = docTabs.value.find((t) => t.id === id);
      if (docTabConfirmClose(tab)) return;      // 已拦下，等用户在确认框里答复
      docCloseTabNow(id);
    }
    // 真正执行关闭，按位置决定接下来激活哪个
    function docCloseTabNow(id) {
      const idx = docTabs.value.findIndex((t) => t.id === id);
      if (idx < 0) return;
      const wasActive = docTabs.value[idx].id === docActiveId.value;
      docTabs.value.splice(idx, 1);
      docTabMenuOpen.value = false;
      if (!docTabs.value.length) {
        docTabBusy = true;
        docActiveId.value = null;
        docHideAll();
        nextTick(() => { docTabBusy = false; });
        return;
      }
      if (!wasActive) return;
      const next = docTabs.value[Math.min(idx, docTabs.value.length - 1)];
      docSwitchTo(next.id);
    }
    // 只留当前页签，关掉其他所有单据页签
    function closeOtherDocTabs() {
      const keep = docActiveTab();
      docTabMenuOpen.value = false;
      if (!keep) return;
      docTabs.value = [keep];
      if (keep.id !== docActiveId.value) docSwitchTo(keep.id);
    }
    /** 收起工作区（页面切走） */
    function suspendDocTabs() {
      docHideAll();
    }
    // 清空全部单据页签（切菜单时用）
    function clearDocTabs() {
      docTabBusy = true;
      docTabs.value = [];
      docActiveId.value = null;
      docTabMenuOpen.value = false;
      docHideAll();
      nextTick(() => { docTabBusy = false; });
    }
    // 用户在单据里点 × / 关闭 / 点空白：工作区都关了，就顺手关掉它那个标签
    watch(
      () => Object.keys(DOC_TAB_META).map((k) => (DOC_TAB_META[k].modal().value ? '1' : '0')).join(''),
      (v) => {
        if (docTabBusy) return;
        if (v.indexOf('1') >= 0) return;
        if (!docTabs.value.length) return;
        if (!docActiveId.value) return;
        closeDocTab(docActiveId.value);
      },
    );
    // 标签名跟着单据号走（保存成功后立刻显示真实单号）
    watchEffect(() => {
      const tab = docActiveTab();
      if (!tab) return;
      const meta = DOC_TAB_META[tab.type];
      if (!meta) return;
      let t = '';
      try { t = meta.title() || ''; } catch (e) { t = ''; }
      if (t && tab.title !== t) tab.title = t;
    });
    watchEffect(() => {
      if (typeof document === 'undefined') return;
      document.body.classList.toggle('has-doc-tabs', !!loggedIn.value);
    });
    onMounted(() => {
      // 先问后端「这套库要不要初始化」（新装第一次打开就是向导），同时恢复已有登录态；
      // probeSetup 失败不影响 validateToken，最多是多看一眼登录页。
      probeSetup();
      validateToken();
    });

    /** 工作区起点跟随真实侧栏宽度 / 顶栏高度 / 标签栏高度，避免折叠或换字号后被遮挡 */
    let docWsRO = null;
    function syncDocWsInsets() {
      if (typeof document === 'undefined') return;
      const root = document.documentElement;
      const sb = document.querySelector('.sidebar');
      const hd = document.querySelector('.topbar') || document.querySelector('header');
      const tb = document.querySelector('.doc-tabs');
      if (sb) root.style.setProperty('--sb-w', Math.round(sb.getBoundingClientRect().width) + 'px');
      if (hd) root.style.setProperty('--hd-h', Math.round(hd.getBoundingClientRect().height) + 'px');
      if (tb) root.style.setProperty('--tab-h', Math.round(tb.getBoundingClientRect().height) + 'px');
    }
    // 监听工作区尺寸变化，同步单据页签栏占位
    function bindDocWsObservers() {
      if (typeof window === 'undefined') return;
      syncDocWsInsets();
      if (typeof ResizeObserver === 'undefined') return;
      if (docWsRO) docWsRO.disconnect();
      docWsRO = new ResizeObserver(() => syncDocWsInsets());
      const sb = document.querySelector('.sidebar');
      const hd = document.querySelector('.topbar') || document.querySelector('header');
      const tb = document.querySelector('.doc-tabs');
      [sb, hd, tb].forEach((el) => { if (el) docWsRO.observe(el); });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', syncDocWsInsets);
      // 任一工作区（弹窗 / 抽屉 / 单据）打开期间，底层页面强制回到顶部并锁住滚动
      window.addEventListener('scroll', () => {
        if (!(window.scrollY || document.documentElement.scrollTop || document.body.scrollTop)) return;
        if (document.querySelector('.modal-mask.ws-page, .modal-mask.doc-ws, .pc-mask')) window.scrollTo(0, 0);
      });
      // setup 阶段 DOM 还没挂上，必须等挂载后再量一次，否则 --hd-h/--sb-w 是空的
      nextTick(() => { syncDocWsInsets(); bindDocWsObservers(); });
      setTimeout(() => { syncDocWsInsets(); bindDocWsObservers(); }, 400);
      // 登录 / 退出后标签栏与顶栏挂载或卸载，重新绑定监听
      watch(() => !!loggedIn.value, () => {
        nextTick(() => { syncDocWsInsets(); bindDocWsObservers(); });
        setTimeout(() => { syncDocWsInsets(); bindDocWsObservers(); }, 350);
      });
    }

    // 单据工作区弹窗：打开时锁页面滚动并回到顶部，保证右侧工作区与顶栏严丝合缝
    watchEffect(() => {
      const open = receiptModal.value || purchaseDraftModal.value || wlOrderModal.value
        || wlReturnModal.value || receiptViewModal.value || retModal.value || retPickModal.value;
      if (typeof document === 'undefined') return;
      if (open) {
        syncDocWsInsets();
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(syncDocWsInsets);
        window.scrollTo(0, 0);
      }
    });

