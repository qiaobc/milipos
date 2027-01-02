/* ===== 拆分片段：30e-doc-hotkeys.js =====
   本段：单据快捷键（Ctrl+I/S/P/D/G、Ctrl+↑↓、F8）与「未保存守卫」
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。
   关键表：purchase_receipt、purchase_return、stock_check、price_change、promotion、distribution、purchase_order。
   坑一：快捷键只在「对应的单据正开着」时才动，列表页按 Ctrl+S 不能凭空保存，
        否则收银员以为存了、其实什么都没发生。
   坑二：Ctrl+D 是浏览器「加入书签」、Ctrl+P 是「打印」，命中时必须 preventDefault，
        否则动作做完还会弹一层浏览器自己的窗口，把刚录的单据盖住。
   坑三：全站搜索 F8 在输入框里也要生效 —— 这正是它的用法，所以它不判断焦点。 */

    // ==================== 单据快捷键 ====================
    /* 一张表说清「哪张单 + 哪个键 + 干什么」：open 判当前是否开着，其余是动作。
       动作都写成函数包一层，取的是调用时刻最新状态，不会捕获旧值。 */
    /* 坑一：新建还没保存的单据按 Ctrl+P，audit 只会提示「请先保存」——用户本意是「这张单给我审核掉」，
           所以没有 id 时直接走「保存并审核」那条路，别让快捷键变成只会弹提示的按键。 */
    const DOC_KEY_DEFS = [
      {
        type: 'receipt', name: '验收入库单',
        open: function () { return !!receiptModal.value; },
        no: function () { return receiptForm.receiptNo || ''; },
        create: function () { openReceiptModal(); },
        save: function () { submitReceipt(false); },
        audit: function () { if (!receiptForm.id) { submitReceipt(true); return; } auditCurrentReceipt(); },
        del: function () { deleteCurrentReceipt(); },
        nav: function (d) { navigateReceipt(d); },
        close: function () { receiptModal.value = false; },
      },
      {
        type: 'ret', name: '采购退货单',
        open: function () { return !!retModal.value; },
        no: function () { return retForm.returnNo || ''; },
        create: function () { openReturnModal(); },
        save: function () { submitReturn(); },
        audit: function () { if (!retForm.id) { submitReturn(true); return; } auditCurrentReturn(); },
        del: function () { deleteCurrentReturn(); },
        nav: function (d) { navigateReturn(d); },
        close: function () { retModal.value = false; },
      },
      {
        type: 'check', name: '库存盘点单',
        open: function () { return !!checkModal.value; },
        no: function () { return checkForm.checkNo || ''; },
        create: function () { openCheckNew(); },
        save: function () { saveCurrentCheck(); },
        audit: function () { auditCurrentCheck(); },
        del: function () { deleteCurrentCheck(); },
        nav: function (d) { navigateCheck(d); },
        close: function () { checkModal.value = false; },
      },
      {
        type: 'pc', name: '调价单',
        open: function () { return !!pcModal.value; },
        create: function () { showPriceChangeModal(); },
        save: function () { submitPriceChange(); },
        /* 调价单的审核接口是按行 id 走的（列表里选中再审），弹窗里没有那行的上下文，
           所以这里给一句明确提示，不硬调，免得点完什么也没发生。 */
        audit: function () { showToast('调价单请先在列表里选中那一条，再点「审核」', 'error'); },
        del: function () { removePriceChange(); },
        close: function () { closePriceChangeModal(); },
      },
      {
        type: 'promo', name: '促销方案',
        open: function () { return !!promoModal.value; },
        create: function () { openPromotion(); },
        save: function () { savePromotion(); },
        audit: function () { auditPromotion(); },
        del: function () { deletePromotion(); },
        close: function () { promoModal.value = false; },
      },
      {
        type: 'dist', name: '配送单',
        open: function () { return !!distModal.value; },
        create: function () { showDistModal(); },
        save: function () { submitDist(); },
        close: function () { distModal.value = false; },
      },
      {
        type: 'req', name: '要货申请单',
        open: function () { return !!reqModal.value; },
        create: function () { showReqModal(); },
        save: function () { submitReq(); },
        close: function () { reqModal.value = false; },
      },
      {
        type: 'stmt', name: '结算单',
        open: function () { return !!stmtModal.value; },
        create: function () { showStmtModal(); },
        save: function () { submitStatement(); },
        close: function () { stmtModal.value = false; },
      },
      {
        type: 'wlOrder', name: '批发订单',
        open: function () { return !!wlOrderModal.value; },
        create: function () { showWlOrderModal(); },
        save: function () { submitWlOrder(); },
        close: function () { wlOrderModal.value = false; },
      },
    ];
    /* 列表页按 Ctrl+I 也能直接开单：省掉「先点新增」这一下。
       页面 key 与 MENU_GROUPS 里的 page 一致，漏写的页面不响应（宁可不响应，也不猜）。 */
    const PAGE_CREATE_FNS = {
      purchaseReceive: function () { openReceiptModal(); },
      purchaseReturns: function () { openReturnModal(); },
      stockChecks: function () { openCheckNew(); },
      priceChange: function () { showPriceChangeModal(); },
      promotion: function () { openPromotion(); },
      distributions: function () { showDistModal(); },
      distributionRequests: function () { showReqModal(); },
      settlement: function () { showStmtModal(); },
      wholesaleOrders: function () { showWlOrderModal(); },
    };
    /** 当前开着的单据（同时开着多张时取表里靠前的那张，工作区本身就只允许一张） */
    function docHotkeyCtx() {
      for (let i = 0; i < DOC_KEY_DEFS.length; i++) {
        try { if (DOC_KEY_DEFS[i].open()) return DOC_KEY_DEFS[i]; } catch (e) { /* 某张单状态读不到就跳过 */ }
      }
      return null;
    }
    /** 快捷键入口：一个监听器管全部，动作本身各自的权限校验不受影响（后端仍会拦） */
    function onDocHotkey(e) {
      if (!loggedIn.value) return;
      if (typeof confirmState !== 'undefined' && confirmState && confirmState.open) return;   // 确认框开着，让用户先答
      // F8 全站搜索：输入框里也生效
      if (e.key === 'F8') {
        e.preventDefault();
        openQuickSearch();
        return;
      }
      const ctrl = !!(e.ctrlKey || e.metaKey);
      if (!ctrl || e.altKey) return;
      const key = String(e.key || '').toLowerCase();
      const cur = docHotkeyCtx();
      // Ctrl+G 关闭当前单据：任何单据都支持
      if (key === 'g') {
        if (!cur) return;
        e.preventDefault();
        cur.close();
        return;
      }
      // Ctrl+↑ / Ctrl+↓：上一条 / 下一条（只有做过分页浏览的单据有）
      if (key === 'arrowup' || key === 'arrowdown') {
        if (!cur || !cur.nav) return;
        e.preventDefault();
        cur.nav(key === 'arrowdown' ? 1 : -1);
        return;
      }
      if (key === 'i') {
        e.preventDefault();
        if (cur) { cur.create(); return; }
        const fn = PAGE_CREATE_FNS[page.value];
        if (fn) { fn(); return; }
        showToast('当前页面没有「新增」快捷键，请用页面上的新增按钮', 'error');
        return;
      }
      if (!cur) return;                    // 以下三个键必须先有单据开着
      if (key === 's') {
        e.preventDefault();
        if (cur.save) cur.save(); else showToast(cur.name + '没有「保存」动作', 'error');
        return;
      }
      if (key === 'p') {
        e.preventDefault();
        if (cur.audit) cur.audit(); else showToast(cur.name + '没有「审核」动作，请在列表页审核', 'error');
        return;
      }
      if (key === 'd') {
        e.preventDefault();
        if (cur.del) cur.del(); else showToast(cur.name + '没有「删除」动作', 'error');
        return;
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', onDocHotkey);
    }

    // ==================== 顶栏页面标签跟着单据号走 ====================
    /* 页签上只写「采购入库单」时，同时开着两张单就看不出哪张是哪张，只能一个个点进去。
       这里让顶栏页面标签在录单/看单期间显示「采购入库单 RK20261231…」，单据关掉再还原成页面名。
       坑一：原始页面名只在第一次拿到时记一次（tab.baseTitle），否则会把上一次的单号当成页面名，
              越跑越长成「采购入库单 RK1 RK2」。
       坑二：单号拿不到（新增单还没保存、字段名对不上）就保持页面名，绝不显示半截或空白。 */
    const PAGE_DOC_OF = {
      purchaseReceive: 'receipt', purchaseReturns: 'ret', stockChecks: 'check',
      priceChange: 'pc', promotion: 'promo', distributions: 'dist',
      distributionRequests: 'req', settlement: 'stmt', wholesaleOrders: 'wlOrder',
    };
    function syncPageTabDocTitle() {
      const key = page.value;
      const tab = pageTabs.value.find(function (t) { return t.key === key; });
      if (!tab) return;
      if (!tab.baseTitle) tab.baseTitle = tab.title;
      const type = PAGE_DOC_OF[key];
      const def = type ? DOC_KEY_DEFS.find(function (d) { return d.type === type; }) : null;
      let no = '';
      try { if (def && def.open() && def.no) no = def.no() || ''; } catch (e) { no = ''; }
      const want = no ? tab.baseTitle + ' ' + no : tab.baseTitle;
      if (tab.title !== want) tab.title = want;
    }
    if (typeof window !== 'undefined') {
      watchEffect(syncPageTabDocTitle);
    }

    /** 顶栏页面标签被点 × 时调用（03 里 closePageTab 的守卫）：返回 true 表示已经拦下 */
    function docPageConfirmClose(key) {
      const type = PAGE_DOC_OF[key];
      if (!type) return false;
      const def = DOC_KEY_DEFS.find(function (d) { return d.type === type; });
      if (!def) return false;
      let open = false;
      try { open = def.open(); } catch (e) { open = false; }
      if (!open || !docTabDirty(type)) return false;
      uiConfirm('这张' + def.name + '还没保存，关掉之后录的内容就没了。确定关闭吗？', {
        title: '单据未保存', confirmText: '关闭不保存', cancelText: '继续录入',
      }).then(function (ok) {
        if (!ok) return;
        pageTabGuardBusy = true;
        try { def.close(); } catch (e) { /* 关不掉也让下面的关标签继续 */ }
        try { closePageTab(key); } catch (e) { /* 标签已经不在了就算了 */ }
        pageTabGuardBusy = false;
      });
      return true;
    }
    /** 「关闭其他 / 关闭全部」是一次性关一串标签，只要有一张单据没保存就先问一句，
        用户点「关闭不保存」后把单据全收掉，再把原来的关标签动作重放一遍（这时走 pageTabGuardBusy 跳过守卫）。 */
    function docPageConfirmCloseAll(resume) {
      let dirtyDef = null;
      DOC_KEY_DEFS.forEach(function (d) {
        if (dirtyDef) return;
        try { if (d.open() && docTabDirty(d.type)) dirtyDef = d; } catch (e) { /* 状态读不到就不算脏 */ }
      });
      if (!dirtyDef) return false;
      uiConfirm('有' + dirtyDef.name + '还没保存，关掉这些标签之后录的内容就没了。确定关闭吗？', {
        title: '单据未保存', confirmText: '关闭不保存', cancelText: '继续录入',
      }).then(function (ok) {
        if (!ok) return;
        pageTabGuardBusy = true;
        DOC_KEY_DEFS.forEach(function (d) { try { d.close(); } catch (e) { /* 关不掉的跳过 */ } });
        try { resume(); } catch (e) { /* 重放失败保持现状 */ }
        pageTabGuardBusy = false;
      });
      return true;
    }

    // ==================== 未保存守卫 ====================
    /** 这张单据里有没有「还没保存的内容」：看到已录入商品行就当作有，空行不算 */
    function docTabDirty(type) {
      try {
        if (type === 'receipt') return !!receiptEditing.value && (receiptForm.items || []).some(function (it) { return it && it.productId; });
        if (type === 'ret') return !!retEditing.value && (retForm.items || []).some(function (it) { return it && it.productId; });
        if (type === 'purchase') return (purchaseDraft.items || []).length > 0;
        if (type === 'wlOrder') return (wlOrderDraft.items || []).length > 0;
      } catch (e) { return false; }
      return false;
    }
    /** 工作区里任意一张单据有未保存内容（关浏览器 / 刷新的兜底提示用） */
    function docAnyDirty() {
      for (let i = 0; i < DOC_KEY_DEFS.length; i++) {
        try { if (DOC_KEY_DEFS[i].open() && docTabDirty(DOC_KEY_DEFS[i].type)) return true; } catch (e) { /* 读不到状态就不拦 */ }
      }
      return false;
    }
    /** 关页签前的确认：返回 true 表示已拦下（确认框答「关闭」后再真正关） */
    function docTabConfirmClose(tab) {
      if (!tab || !docTabDirty(tab.type)) return false;
      const meta = DOC_TAB_META[tab.type];
      const name = (meta && meta.name) || '单据';
      // 取消后什么也不做：页签和弹窗都还在，用户接着录
      uiConfirm('这张' + name + '还没保存，关掉之后录的内容就没了。确定关闭吗？', {
        title: '单据未保存', confirmText: '关闭不保存', cancelText: '继续录入',
      }).then(function (ok) { if (ok) docCloseTabNow(tab.id); });
      return true;
    }
    if (typeof window !== 'undefined') {
      // 整页刷新 / 关浏览器前拦一下（浏览器只给一句自带文案，改不了）
      window.addEventListener('beforeunload', function (e) {
        if (!loggedIn.value) return undefined;
        if (!docAnyDirty()) return undefined;
        e.preventDefault();
        e.returnValue = '单据还没保存';
        return e.returnValue;
      });
    }
