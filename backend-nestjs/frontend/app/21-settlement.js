/* ===== 拆分片段：21-settlement.js =====
   本段：结算管理：结算单与往来账
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ==================== 结算管理：结算单与往来账 ====================

    const stmtList = ref([]); const stmtTotal = ref(0);
    const stmtKeyword = ref(''); const stmtStatus = ref(''); const stmtPage = ref(1); const stmtSize = ref(20);
    const stmtPartyType = ref(1);
    // 分页取结算单（供应商/门店两种往来对象）
    async function loadStatements(partyType) {
      if (partyType != null) stmtPartyType.value = Number(partyType);
      try {
        const q = new URLSearchParams({
          partyType: stmtPartyType.value, page: stmtPage.value, size: stmtSize.value,
        });
        if (stmtKeyword.value) q.set('keyword', stmtKeyword.value);
        if (stmtStatus.value) q.set('status', stmtStatus.value);
        const d = await request('/settle/statements?' + q);
        stmtList.value = d.records; stmtTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 结算单回到第 1 页重查
    function reloadStatements() { stmtPage.value = 1; loadStatements(); }

    const stmtModal = ref(false);
    const stmtDraft = reactive({
      partyType: 1, storeId: null, partyId: null, periodStart: '', periodEnd: '',
      deductAmount: 0, preview: null, picked: [],
    });
    // 打开新建结算弹窗：先选门店与往来单位
    async function showStmtModal(partyType) {
      try {
        if (!storeOptions.value.length) await loadStoreMeta();
        const d = new Date();
        const first = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-01';
        const defStore = Number(currentStoreId.value) || null;
        // 供应商下拉按门店取：门店专属供应商只有本门店才看得到
        await loadSuppliers(defStore || undefined);
        Object.assign(stmtDraft, {
          partyType: Number(partyType), partyId: null,
          // 门店默认带当前操作门店；总部没选门店时留空，让用户自己挑
          storeId: defStore,
          periodStart: first, periodEnd: todayStr(), deductAmount: 0, preview: null, picked: [],
        });
        stmtModal.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 换门店：供应商列表跟着换，已试算的结果作废 */
    async function stmtOnStoreChange() {
      stmtDraft.preview = null;
      stmtDraft.picked = [];
      stmtDraft.partyId = null;
      await loadSuppliers(Number(stmtDraft.storeId) || undefined);
    }
    // 店里自己的账号只能结本门店：门店下拉只留本店
    function stmtStoreOptions() {
      if (userInfo.isHeadquarters) return storeOptions.value || [];
      const sid = Number(currentStoreId.value) || Number(userInfo.storeId) || 0;
      const all = storeOptions.value || [];
      return sid ? all.filter(s => Number(s.id) === sid) : all;
    }
    // 结算往来单位的候选（供应商或门店）
    function stmtPartyOptions() {
      return stmtDraft.partyType === 1
        ? (suppliers.value || []).map(s => ({ id: s.id, name: s.name }))
        : (storeOptions.value || []).map(s => ({ id: s.id, name: s.name }));
    }
    // 勾单：只结算勾上的流水，没勾的留到下次
    const stmtAllPicked = computed(() => {
      const items = (stmtDraft.preview && stmtDraft.preview.items) || [];
      return items.length > 0 && stmtDraft.picked.length === items.length;
    });
    // 试算结果全选/全不选
    function stmtToggleAll(on) {
      const items = (stmtDraft.preview && stmtDraft.preview.items) || [];
      stmtDraft.picked = on ? items.map(i => i.id) : [];
    }
    const stmtPickInfo = computed(() => {
      const items = (stmtDraft.preview && stmtDraft.preview.items) || [];
      const set = new Set(stmtDraft.picked || []);
      let total = 0; let count = 0;
      for (const i of items) {
        if (!set.has(i.id)) continue;
        count += 1;
        total += Number(i.amount) || 0;
      }
      const deduct = Number(stmtDraft.preview && stmtDraft.preview.deductAmount) || 0;
      return { count, total: Math.round(total * 100) / 100, settle: Math.round((total - deduct) * 100) / 100 };
    });
    // 试算后手改扣款：实结金额立刻跟着变，不用再点一次试算
    function stmtDeductEdited() {
      if (stmtDraft.preview) stmtDraft.preview.deductAmount = Number(stmtDraft.deductAmount) || 0;
    }
    // 结算试算：按门店+往来单位+区间列出可结算流水
    async function previewStatement() {
      if (!stmtDraft.storeId) { showToast('请先选择门店', 'error'); return; }
      if (!stmtDraft.partyId) { showToast('请选择往来单位', 'error'); return; }
      try {
        const d = await request('/settle/statements', { method: 'POST', body: JSON.stringify({
          storeId: Number(stmtDraft.storeId),
          partyType: stmtDraft.partyType, partyId: stmtDraft.partyId,
          periodStart: stmtDraft.periodStart, periodEnd: stmtDraft.periodEnd,
          deductAmount: Number(stmtDraft.deductAmount) || 0, confirm: false,
        }) });
        stmtDraft.preview = d;
        // 默认全选，不结的自己取消勾
        stmtDraft.picked = (d.items || []).map(i => i.id);
      } catch (e) { stmtDraft.preview = null; stmtDraft.picked = []; showToast(e.message, 'error'); }
    }
    // 提交结算单：必须先试算并勾选至少一笔流水
    async function submitStatement() {
      if (!stmtDraft.preview) { showToast('请先试算', 'error'); return; }
      if (!stmtPickInfo.value.count) { showToast('至少勾一笔要结算的流水', 'error'); return; }
      try {
        const d = await request('/settle/statements', { method: 'POST', body: JSON.stringify({
          storeId: Number(stmtDraft.storeId),
          partyType: stmtDraft.partyType, partyId: stmtDraft.partyId,
          periodStart: stmtDraft.periodStart, periodEnd: stmtDraft.periodEnd,
          deductAmount: Number(stmtDraft.deductAmount) || 0,
          ledgerIds: stmtDraft.picked.slice(), confirm: true,
        }) });
        stmtModal.value = false;
        const left = (d.items ? d.items.length : 0);
        showToast('结算单已生成：' + d.statementNo + '，' + left + ' 笔，实结 ¥' + money(d.settleAmount));
        loadStatements(); loadSettleLedger();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 单张结算单直接结清：写付款流水并清往来余额
    async function settleStatementRow(row) {
      if (!await uiConfirm('确认结算「' + row.statementNo + '」？将写入付款流水并结清往来余额。')) return;
      try {
        const d = await request('/settle/statements/' + row.id + '/settle', { method: 'POST' });
        showToast('已结算，余额 ' + d.balanceAfter);
        loadStatements(); loadSettleLedger();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 往来账 ----------
    const ledgerList = ref([]); const ledgerTotal = ref(0);
    const ledgerKeyword = ref(''); const ledgerPartyType = ref(''); const ledgerPage = ref(1); const ledgerSize = ref(20);
    const settleBalances = ref([]);
    // 分页取往来台账
    async function loadSettleLedger() {
      try {
        const q = new URLSearchParams({ page: ledgerPage.value, size: ledgerSize.value });
        if (ledgerKeyword.value) q.set('keyword', ledgerKeyword.value);
        if (ledgerPartyType.value) q.set('partyType', ledgerPartyType.value);
        const [d, b] = await Promise.all([
          request('/settle/ledger?' + q),
          request('/settle/balances' + (ledgerPartyType.value ? '?partyType=' + ledgerPartyType.value : '')),
        ]);
        ledgerList.value = d.records; ledgerTotal.value = d.total;
        settleBalances.value = b || [];
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 往来台账回到第 1 页重查
    function reloadSettleLedger() { ledgerPage.value = 1; loadSettleLedger(); }

